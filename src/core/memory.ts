import type { PieceDef, Rules } from '../types';
import { bus } from './events';
import { deepEqual, deepFreeze, frozenClone } from '../lib/data';
import { applyOp, PatchError, type Op, type Path } from '../lib/diff';
import { isRecord } from '../lib/guards';
import { fitIssues, isPieces, isRules, piecesIssues, rulesIssues, ValidationError, type Issue } from './schema';

/**
 * MEMORY — the single live source of truth for everything hackable.
 *
 * Rules:
 *  1. Systems read from memory at the moment they need a value. Never cache a copy.
 *  2. Every change goes through `write` / `replace` / `chmod` / `chown`, tagged with who did it.
 *     That keeps file metadata honest, enforces permissions, and feeds the write log
 *     the daemon (and persistence) will read.
 *  3. Changes are validate-then-commit: a write that fails shape validation or a permission
 *     check changes nothing.
 */

// ---- identity ----------------------------------------------------------------

/** Whose intent a change carries. This is telemetry: it's what the daemon watches. */
export type Actor = 'player' | 'daemon' | 'sys';

/** Who a change runs as. This is permissions: it's what mode bits are checked against. */
export interface Credential {
    readonly user: string;
    readonly groups: readonly string[];
}

/** The two are separate on purpose: a player who becomes root is still the *player* to the daemon. */
export interface Writer {
    readonly actor: Actor;
    readonly as: Credential;
}

/** The user the player is logged in as. Their group grants write access to game files. */
export const PLAYER_USER = 'player';

export const ROOT: Credential = { user: 'root', groups: ['root'] };
export const PLAYER: Credential = { user: PLAYER_USER, groups: [PLAYER_USER] };

/** The system itself: boot, between-round permission flips. */
export const SYS: Writer = { actor: 'sys', as: ROOT };
/** The daemon runs as root. That's what makes it the daemon. */
export const DAEMON: Writer = { actor: 'daemon', as: ROOT };

// ---- files -------------------------------------------------------------------

/** The hackable files and their contents. The key is the file name the player sees. */
export interface FileMap {
    'pieces.js': PieceDef[];
    'rules.js': Rules;
}

export type FileName = keyof FileMap;

const SCHEMAS: { [K in FileName]: { is: (v: unknown) => v is FileMap[K]; issues: (v: unknown) => Issue[] } } = {
    'pieces.js': { is: isPieces, issues: piecesIssues },
    'rules.js': { is: isRules, issues: rulesIssues },
};

export interface FileMeta {
    owner: string;
    group: string;
    /** Unix permission bits, e.g. 0o664. */
    mode: number;
    mtime: Date;
    /** Last actor to change the contents. Not shown by `ls`: the daemon's tell is in owner/mode/mtime. */
    lastWriter: Actor;
}

// ---- change records ----------------------------------------------------------

/**
 * `tamper` is not something any code path does: it's recorded when a save is loaded whose
 * contents don't match what its own log says happened (see `verify` / `restore`). Its
 * `before` is what the log explains, its `after` what was actually there.
 */
export type ChangeKind = 'write' | 'insert' | 'delete' | 'replace' | 'chmod' | 'chown' | 'annotate' | 'tamper';

const KIND: Record<Op['op'], ChangeKind> = { set: 'write', insert: 'insert', delete: 'delete' };

/** One change to memory, as the write log keeps it. `before` / `after` are frozen snapshots. */
export interface WriteRecord {
    kind: ChangeKind;
    file: FileName;
    /** Path inside the file for `write`; empty for whole-file and metadata changes. */
    path: (string | number)[];
    actor: Actor;
    user: string;
    at: Date;
    /** Contents: the value at `path` before and after (undefined for an insert's before / a delete's after). chmod: modes. chown: "owner:group". */
    before: unknown;
    after: unknown;
}

/** A change that was attempted and refused. */
export type DeniedRecord = Omit<WriteRecord, 'before' | 'after'> & { reason: 'permission' | 'invalid' };

/** Legal but suspicious: the change went through, and it can never work as intended. */
export interface FlagRecord {
    file: FileName;
    actor: Actor;
    user: string;
    at: Date;
    warnings: Issue[];
}

export interface ApplyResult {
    records: WriteRecord[];
    /**
     * Cross-file warnings this change *introduced* (e.g. a piece that can't fit the board), also emitted as
     * `memory:flagged`. A problem that already existed isn't repeated, so the daemon counts each offense once.
     * `memory.warnings()` has the full current list.
     */
    warnings: Issue[];
}

/** A file's contents and ownership: what the log can replay and `verify` compares. */
export interface FileState {
    data: unknown;
    owner: string;
    group: string;
    mode: number;
    /** Comments in the file (author + text; when they were left is in the log). */
    annotations?: { author: Actor; text: string }[];
}

/**
 * A comment shown at the top of a file, outside its data: the daemon's voice. Editing the
 * file can't remove one (the editor only changes data), which is rather the point.
 */
export interface Annotation {
    author: Actor;
    text: string;
    at: Date;
}

/** Most comments a file keeps; the oldest drops off. */
export const ANNOTATION_LIMIT = 6;
const ANNOTATION_MAX_CHARS = 160;

/** Plain-JSON form of memory, for saving. Dates are epoch ms. */
export interface MemorySnapshot {
    files: Partial<Record<FileName, { data: unknown; meta: Omit<FileMeta, 'mtime'> & { mtime: number }; annotations?: { author: Actor; text: string; at: number }[] }>>;
    /** The state the oldest log record applies to. Baseline + log replayed = current. */
    baseline: Partial<Record<FileName, FileState>>;
    log: (Omit<WriteRecord, 'at'> & { at: number })[];
}

export interface RestoreReport {
    /** Files loaded from the save. */
    restored: FileName[];
    /** Files whose saved contents failed validation; the defaults were kept. */
    rejected: FileName[];
    /** Files whose state doesn't match their log: edited outside the game. Kept, and logged as `tamper`. */
    tampered: FileName[];
}

export interface TamperRecord {
    files: FileName[];
    at: Date;
    /** Where it was found: loading a save, or a live check. */
    when: 'restore' | 'check';
}

export class PermissionError extends Error {
    constructor(readonly file: FileName) {
        super(`${file}: Permission denied`);
    }
}

export { ValidationError } from './schema';

/** How many changes the log keeps. Old ones fall off the front. */
export const LOG_LIMIT = 500;

interface Entry<K extends FileName> {
    data: FileMap[K];
    meta: FileMeta;
    annotations: Annotation[];
}

// ---- memory ------------------------------------------------------------------

export class Memory {
    private files = new Map<FileName, Entry<FileName>>();
    private _log: WriteRecord[] = [];
    /** The state the oldest log record applies to. Rolled forward as old records fall off the log. */
    private baseline = new Map<FileName, FileState>();

    /** Create a file. Defaults are validated too: a broken default is a bug, not a hack. */
    define<K extends FileName>(name: K, data: FileMap[K], meta: Partial<FileMeta> = {}): void {
        const copy = structuredClone(data);
        this.validate(name, copy);
        this.baseline.set(name, { data: deepFreeze(structuredClone(copy)), owner: meta.owner ?? 'sys', group: meta.group ?? PLAYER_USER, mode: meta.mode ?? 0o664, annotations: [] });
        this.files.set(name, {
            annotations: [],
            data: deepFreeze(copy),
            meta: {
                owner: 'sys',
                group: PLAYER_USER,
                mode: 0o664,
                mtime: new Date(),
                lastWriter: 'sys',
                ...meta,
            },
        });
    }

    /** Live contents. Frozen: mutate through `write` / `replace`, or it throws. */
    read<K extends FileName>(name: K): FileMap[K] {
        return this.entry(name).data as FileMap[K];
    }

    stat(name: FileName): Readonly<FileMeta> {
        return this.entry(name).meta;
    }

    list(): FileName[] {
        return [...this.files.keys()].sort();
    }

    has(name: string): name is FileName {
        return this.files.has(name as FileName);
    }

    /** Every change, oldest first, capped at LOG_LIMIT. */
    get log(): readonly WriteRecord[] {
        return this._log;
    }

    /**
     * Set one value deep inside a file, e.g. write('rules.js', ['corruptChance'], 0.5, writer).
     * The path's parent must exist. Setting index === length appends to an array.
     */
    write<K extends FileName>(name: K, path: Path, value: unknown, by: Writer): ApplyResult {
        return this.apply(name, [{ op: 'set', path, value }], by);
    }

    /** Replace a file's whole contents. */
    replace<K extends FileName>(name: K, data: FileMap[K], by: Writer): ApplyResult {
        return this.apply(name, [{ op: 'set', path: [], value: data }], by);
    }

    /**
     * Apply a batch of edits atomically. Only the final result is validated, so a batch may pass
     * through invalid intermediate states (e.g. adding a piece one field at a time). Every op is
     * logged and emitted as its own `memory:write`, so the daemon sees exactly what changed.
     */
    apply<K extends FileName>(name: K, ops: Op[], by: Writer): ApplyResult {
        if (ops.length === 0) return { records: [], warnings: [] };
        this.authorizeWrite(name, ops[0]!.path, by);
        const flaggedBefore = new Set(this.warnings().map(w => w.message));

        let next: unknown = structuredClone(this.read(name));
        const changes: { op: Op; before: unknown }[] = [];
        for (const op of ops) {
            try {
                const r = applyOp(next, op);
                next = r.root;
                changes.push({ op, before: r.before });
            } catch (err) {
                if (err instanceof PatchError) this.reject(name, op.path, by, err.message);
                throw err;
            }
        }
        this.validateOrDeny(name, next, by, ops[0]!.path);

        const entry = this.entry(name);
        entry.data = deepFreeze(next) as FileMap[K];
        entry.meta.mtime = new Date();
        entry.meta.lastWriter = by.actor;

        const records = changes.map(({ op, before }) =>
            this.record({
                kind: op.path.length === 0 ? 'replace' : KIND[op.op],
                file: name,
                path: op.path,
                actor: by.actor,
                user: by.as.user,
                at: entry.meta.mtime,
                before: frozenClone(before),
                after: op.op === 'delete' ? undefined : frozenClone(op.value),
            }),
        );
        records.forEach(r => bus.emit('memory:write', r));

        const warnings = this.warnings().filter(w => !flaggedBefore.has(w.message));
        if (warnings.length > 0) {
            bus.emit('memory:flagged', { file: name, actor: by.actor, user: by.as.user, at: entry.meta.mtime, warnings });
        }
        return { records, warnings };
    }

    /** Cross-file problems that are legal but can't work, e.g. pieces too big for the board. */
    warnings(): Issue[] {
        if (!this.has('pieces.js') || !this.has('rules.js')) return [];
        return fitIssues(this.read('pieces.js'), this.read('rules.js'));
    }

    /** The file's comments, oldest first. */
    annotations(name: FileName): readonly Annotation[] {
        return this.entry(name).annotations;
    }

    /**
     * Leave a comment at the top of a file. Needs write permission (the daemon runs as root).
     * One line, no comment terminators, capped in length.
     */
    annotate(name: FileName, text: string, by: Writer): WriteRecord {
        this.authorizeWrite(name, [], by);
        const clean = cleanAnnotation(text);
        const entry = this.entry(name);
        const at = new Date();
        entry.annotations = trimAnnotations([...entry.annotations, { author: by.actor, text: clean, at }]);
        entry.meta.mtime = at;
        entry.meta.lastWriter = by.actor;
        const record = this.record({ kind: 'annotate', file: name, path: [], actor: by.actor, user: by.as.user, at, before: undefined, after: clean });
        bus.emit('memory:meta', record);
        return record;
    }

    /** Change ownership. Root only, as in Unix. */
    chown(name: FileName, owner: string, group: string | undefined, by: Writer): void {
        const meta = this.entry(name).meta;
        if (by.as.user !== 'root') this.deny(name, [], by, 'chown');
        const before = `${meta.owner}:${meta.group}`;
        meta.owner = owner;
        if (group) meta.group = group;
        this.touchMeta(name, by, 'chown', before, `${meta.owner}:${meta.group}`);
    }

    /** Change permission bits. The file's owner or root. */
    chmod(name: FileName, mode: number, by: Writer): void {
        const meta = this.entry(name).meta;
        if (by.as.user !== 'root' && by.as.user !== meta.owner) this.deny(name, [], by, 'chmod');
        const before = meta.mode;
        meta.mode = mode & 0o777;
        this.touchMeta(name, by, 'chmod', before, meta.mode);
    }

    canRead(name: FileName, as: Credential): boolean {
        return this.hasBit(name, as, 0o4);
    }

    canWrite(name: FileName, as: Credential): boolean {
        return this.hasBit(name, as, 0o2);
    }

    // ---- integrity & saving -----------------------------------------------------

    /**
     * Replay the baseline + log and compare with what memory actually holds. Every legitimate
     * change goes through the log, so a mismatch means something went around the gateway:
     * an edited save file, or a debugger. Returns the files that don't match.
     */
    verify(): FileName[] {
        const replayed = this.replayed();
        return this.list().filter(name => {
            const want = replayed.get(name);
            const have = this.state(name);
            return !want || !sameState(want, have);
        });
    }

    /**
     * Run `verify` and, if anything was edited outside the game, keep the edited state but
     * record it: one `tamper` record per file (before = what the log explains, after = what's
     * there), and a `memory:tampered` event. In a hacking game the hack stands; it just isn't hidden.
     */
    check(when: TamperRecord['when'] = 'check'): FileName[] {
        const tampered = this.verify();
        if (tampered.length === 0) return [];
        const replayed = this.replayed();
        const at = new Date();
        for (const name of tampered) {
            this.record({ kind: 'tamper', file: name, path: [], actor: 'player', user: 'unknown', at, before: frozenClone(replayed.get(name)), after: frozenClone(this.state(name)) });
        }
        bus.emit('memory:tampered', { files: tampered, at, when });
        return tampered;
    }

    snapshot(): MemorySnapshot {
        const files: MemorySnapshot['files'] = {};
        const baseline: MemorySnapshot['baseline'] = {};
        for (const name of this.list()) {
            const { data, meta } = this.entry(name);
            const annotations = this.entry(name).annotations.map(a => ({ ...a, at: a.at.getTime() }));
            files[name] = { data, meta: { ...meta, mtime: meta.mtime.getTime() }, annotations };
            baseline[name] = this.baseline.get(name);
        }
        return structuredClone({ files, baseline, log: this._log.map(r => ({ ...r, at: r.at.getTime() })) });
    }

    /**
     * Load a saved snapshot over the defined defaults. Garbage is never fatal: a file that fails
     * validation keeps its default, malformed log records are dropped. Then `check('restore')`
     * looks for edits made to the save outside the game.
     */
    restore(snap: unknown): RestoreReport {
        const report: RestoreReport = { restored: [], rejected: [], tampered: [] };
        if (!isRecord(snap)) return report;
        const files = isRecord(snap.files) ? snap.files : {};
        const baseline = isRecord(snap.baseline) ? snap.baseline : {};

        for (const name of this.list()) {
            const saved = files[name];
            if (!isRecord(saved)) continue;
            if (SCHEMAS[name].issues(saved.data).length > 0) {
                report.rejected.push(name);
                continue;
            }
            const entry = this.entry(name);
            entry.data = deepFreeze(structuredClone(saved.data)) as FileMap[FileName];
            entry.meta = restoreMeta(saved.meta, entry.meta);
            entry.annotations = restoreAnnotations(saved.annotations);
            report.restored.push(name);

            const base = baseline[name];
            if (isFileState(base) && SCHEMAS[name].issues(base.data).length === 0) {
                this.baseline.set(name, { ...base, data: deepFreeze(structuredClone(base.data)), annotations: (base.annotations ?? []).filter(isAnnotationState) });
            }
        }

        const log = Array.isArray(snap.log) ? snap.log : [];
        this._log = log
            .filter(isRecordLike)
            .filter(r => this.has(r.file))
            .slice(-LOG_LIMIT)
            .map(r => Object.freeze({ ...r, at: new Date(r.at), path: [...r.path], before: frozenClone(r.before), after: frozenClone(r.after) }) as WriteRecord);

        report.tampered = this.check('restore');
        return report;
    }

    private state(name: FileName): FileState {
        const { data, meta, annotations } = this.entry(name);
        return { data, owner: meta.owner, group: meta.group, mode: meta.mode, annotations: annotations.map(a => ({ author: a.author, text: a.text })) };
    }

    private replayed(): Map<FileName, FileState> {
        const states = new Map<FileName, FileState>();
        for (const [name, st] of this.baseline) states.set(name, { ...st, data: structuredClone(st.data), annotations: [...(st.annotations ?? [])] });
        for (const r of this._log) replay(states, r);
        return states;
    }

    // ---- internals -----------------------------------------------------------

    /** Unix check: root passes; else owner bits, else group bits, else other bits. */
    private hasBit(name: FileName, as: Credential, bit: number): boolean {
        if (as.user === 'root') return true;
        const { owner, group, mode } = this.stat(name);
        if (as.user === owner) return ((mode >> 6) & bit) !== 0;
        if (as.groups.includes(group)) return ((mode >> 3) & bit) !== 0;
        return (mode & bit) !== 0;
    }

    private authorizeWrite(name: FileName, path: Path, by: Writer): void {
        if (!this.canWrite(name, by.as)) this.deny(name, path, by, 'write');
    }

    private deny(name: FileName, path: (string | number)[], by: Writer, kind: ChangeKind): never {
        bus.emit('memory:denied', { kind, file: name, path, actor: by.actor, user: by.as.user, at: new Date(), reason: 'permission' });
        throw new PermissionError(name);
    }

    private reject(name: FileName, path: (string | number)[], by: Writer, message: string): never {
        bus.emit('memory:denied', { kind: 'write', file: name, path, actor: by.actor, user: by.as.user, at: new Date(), reason: 'invalid' });
        throw new ValidationError(name, [{ path: [], message }]);
    }

    private validate(name: FileName, data: unknown): void {
        const issues = SCHEMAS[name].issues(data);
        if (issues.length > 0) throw new ValidationError(name, issues);
    }

    private validateOrDeny(name: FileName, next: unknown, by: Writer, path: Path): void {
        try {
            this.validate(name, next);
        } catch (err) {
            const kind: ChangeKind = path.length === 0 ? 'replace' : 'write';
            bus.emit('memory:denied', { kind, file: name, path, actor: by.actor, user: by.as.user, at: new Date(), reason: 'invalid' });
            throw err;
        }
    }

    private touchMeta(name: FileName, by: Writer, kind: 'chmod' | 'chown', before: unknown, after: unknown): void {
        const meta = this.entry(name).meta;
        meta.mtime = new Date();
        const record = this.record({ kind, file: name, path: [], actor: by.actor, user: by.as.user, at: meta.mtime, before, after });
        bus.emit('memory:meta', record);
    }

    private record(r: WriteRecord): WriteRecord {
        const frozen = Object.freeze(r);
        this._log.push(frozen);
        if (this._log.length > LOG_LIMIT) {
            // Records about to fall off are folded into the baseline, so replay still works.
            for (const old of this._log.splice(0, this._log.length - LOG_LIMIT)) replay(this.baseline, old);
        }
        return frozen;
    }

    private entry<K extends FileName>(name: K): Entry<K> {
        const e = this.files.get(name);
        if (!e) throw new Error(`${name}: No such file or directory`);
        return e as Entry<K>;
    }
}

const KINDS = new Set<ChangeKind>(['write', 'insert', 'delete', 'replace', 'chmod', 'chown', 'annotate', 'tamper']);
const ACTORS = new Set<Actor>(['player', 'daemon', 'sys']);

function cleanAnnotation(text: string): string {
    const one = text.replace(/\*\//g, '* /').replace(/[\r\n]+/g, ' ').trim();
    return one.length > ANNOTATION_MAX_CHARS ? `${one.slice(0, ANNOTATION_MAX_CHARS - 1)}…` : one;
}

function trimAnnotations<T>(list: T[]): T[] {
    return list.length > ANNOTATION_LIMIT ? list.slice(list.length - ANNOTATION_LIMIT) : list;
}

function isAnnotationState(v: unknown): v is { author: Actor; text: string } {
    return isRecord(v) && ACTORS.has(v.author as Actor) && typeof v.text === 'string' && v.text.length <= ANNOTATION_MAX_CHARS;
}

function restoreAnnotations(v: unknown): Annotation[] {
    if (!Array.isArray(v)) return [];
    return trimAnnotations(
        v.filter(a => isAnnotationState(a) && typeof (a as { at?: unknown }).at === 'number').map(a => ({ author: a.author, text: a.text, at: new Date((a as { at: number }).at) })),
    );
}


function isFileState(v: unknown): v is FileState {
    return isRecord(v) && typeof v.owner === 'string' && typeof v.group === 'string' && typeof v.mode === 'number' && 'data' in v;
}

function isRecordLike(v: unknown): v is Omit<WriteRecord, 'at'> & { at: number } {
    return (
        isRecord(v) &&
        KINDS.has(v.kind as ChangeKind) &&
        typeof v.file === 'string' &&
        Array.isArray(v.path) &&
        typeof v.actor === 'string' &&
        typeof v.user === 'string' &&
        typeof v.at === 'number'
    );
}

function restoreMeta(saved: unknown, fallback: FileMeta): FileMeta {
    if (!isRecord(saved)) return fallback;
    return {
        owner: typeof saved.owner === 'string' ? saved.owner : fallback.owner,
        group: typeof saved.group === 'string' ? saved.group : fallback.group,
        mode: typeof saved.mode === 'number' ? saved.mode & 0o777 : fallback.mode,
        mtime: typeof saved.mtime === 'number' ? new Date(saved.mtime) : fallback.mtime,
        lastWriter: saved.lastWriter === 'player' || saved.lastWriter === 'daemon' || saved.lastWriter === 'sys' ? saved.lastWriter : fallback.lastWriter,
    };
}

function sameState(a: FileState, b: FileState): boolean {
    return a.owner === b.owner && a.group === b.group && a.mode === b.mode && deepEqual(a.data, b.data) && deepEqual(a.annotations ?? [], b.annotations ?? []);
}

/** Apply one logged change to a set of file states. A record that can't apply leaves the state alone (verify then flags it). */
function replay(states: Map<FileName, FileState>, r: WriteRecord): void {
    const st = states.get(r.file);
    if (!st) return;
    try {
        switch (r.kind) {
            case 'write':
                st.data = applyOp(st.data, { op: 'set', path: r.path, value: r.after }).root;
                break;
            case 'insert':
                st.data = applyOp(st.data, { op: 'insert', path: r.path, value: r.after }).root;
                break;
            case 'delete':
                st.data = applyOp(st.data, { op: 'delete', path: r.path }).root;
                break;
            case 'replace':
                st.data = structuredClone(r.after);
                break;
            case 'chmod':
                st.mode = Number(r.after);
                break;
            case 'chown': {
                const [owner, group] = String(r.after).split(':');
                if (owner) st.owner = owner;
                if (group) st.group = group;
                break;
            }
            case 'annotate':
                st.annotations = trimAnnotations([...(st.annotations ?? []), { author: r.actor, text: String(r.after) }]);
                break;
            case 'tamper':
                if (isFileState(r.after)) Object.assign(st, structuredClone(r.after));
                break;
        }
    } catch {
        // Unreplayable record: leave the state; verify will report the file.
    }
}



export const memory = new Memory();
