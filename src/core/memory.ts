import type { PieceDef, Rules } from '../types';
import { bus } from './events';
import { applyOp, PatchError, type Op, type Path } from './diff';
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

export type ChangeKind = 'write' | 'insert' | 'delete' | 'replace' | 'chmod' | 'chown';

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
}

// ---- memory ------------------------------------------------------------------

export class Memory {
    private files = new Map<FileName, Entry<FileName>>();
    private _log: WriteRecord[] = [];

    /** Create a file. Defaults are validated too: a broken default is a bug, not a hack. */
    define<K extends FileName>(name: K, data: FileMap[K], meta: Partial<FileMeta> = {}): void {
        const copy = structuredClone(data);
        this.validate(name, copy);
        this.files.set(name, {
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
                before: snapshot(before),
                after: op.op === 'delete' ? undefined : snapshot(op.value),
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
        if (this._log.length > LOG_LIMIT) this._log.splice(0, this._log.length - LOG_LIMIT);
        return frozen;
    }

    private entry<K extends FileName>(name: K): Entry<K> {
        const e = this.files.get(name);
        if (!e) throw new Error(`${name}: No such file or directory`);
        return e as Entry<K>;
    }
}

function snapshot(v: unknown): unknown {
    return v === undefined ? undefined : deepFreeze(structuredClone(v));
}

/** Recursively freeze plain data. Files are tiny and change rarely, so this is cheap. */
function deepFreeze<T>(v: T): T {
    if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
        Object.freeze(v);
        for (const child of Object.values(v)) deepFreeze(child);
    }
    return v;
}

export const memory = new Memory();
