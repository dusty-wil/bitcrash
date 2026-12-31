import { bus } from './events';
import { fnv1a } from '../lib/hash';
import { decodeJson, encodeJson } from '../lib/json';
import { safeLocalStorage, type KeyValueStore } from '../lib/storage';
import type { Memory, MemorySnapshot, RestoreReport } from './memory';
import { PROFILE_KEY } from './profile';

/**
 * PERSISTENCE: two save tiers in localStorage (see docs/plans §2.2).
 *
 *  - machine (`bitcrash.machine`): memory files + metadata + write log + baseline, terminal
 *    history, and incidents. Survives runs. This is what lets the daemon remember you.
 *  - run (`bitcrash.run`): the run in progress, so a reload resumes instead of erasing it.
 *    Cleared on game over.
 *
 * Integrity, not security: anything client-side can be forged by someone determined. The
 * machine tier is checked by replaying its own log (`memory.check`); the run tier carries a
 * checksum. Either way an edited save still loads (this is a hacking game), but the edit is
 * recorded as an incident for the daemon, and later the leaderboard, to judge.
 *
 * Knows nothing about the game: the run tier goes through the `RunSource` interface.
 *
 * Outside changes win. This page remembers what each key held when it last read or wrote
 * it. If a key no longer holds that (the player cleared site data, edited the save in
 * DevTools, or another tab of the game saved), this page stops saving for the rest of its
 * life instead of writing its in-memory state back over the change. Clearing your data
 * must actually clear it: a save that comes back is the evercookie pattern, and we don't.
 */

export const MACHINE_KEY = 'bitcrash.machine';
export const RUN_KEY = 'bitcrash.run';
/** Bump when the save format changes incompatibly; old saves are then ignored, not misread. */
export const SAVE_VERSION = 1;
const INCIDENT_LIMIT = 50;

export interface Incident {
    at: number;
    kind: 'files-tampered' | 'files-rejected' | 'run-tampered' | 'run-rejected';
    detail: string;
}

interface MachineSave {
    v: number;
    memory: MemorySnapshot;
    history: string[];
    incidents: Incident[];
    /** Other machine-tier state, by name (e.g. the daemon's). Persistence doesn't know what's inside. */
    sections?: Record<string, unknown>;
}

/** A piece of machine-tier state persistence saves without knowing what it is. `set` must validate. */
export interface Section {
    get(): unknown;
    set(saved: unknown): void;
}

interface RunSave {
    v: number;
    run: unknown;
    /** Checksum of `run` + the profile id. Catches hand edits to the save, not a determined forger. */
    sum: string;
}

export interface RunSource {
    snapshot(): unknown | null;
    restore(snap: unknown): boolean;
}

export interface PersistenceDeps {
    memory: Memory;
    run: RunSource;
    history: { get(): string[]; set(lines: unknown): void };
    /** Salts the run checksum, so a run save can't be pasted between profiles unnoticed. */
    profileId: () => string;
    store?: KeyValueStore | null;
    /** Extra machine-tier state, by name. Restored before memory, so it sees memory's tamper events. */
    sections?: Record<string, Section>;
}

export interface LoadReport {
    machine: RestoreReport | null;
    /** A run was restored and is waiting for Resume. */
    run: boolean;
}

export type PauseReason = 'external-change' | 'reset';

export class Persistence {
    private store: KeyValueStore | null;
    /** What this page believes each key holds (null = absent), from its last read or write. */
    private expected = new Map<string, string | null>();
    private pausedBy: PauseReason | null = null;
    private incidents: Incident[] = [];
    private machineTimer: ReturnType<typeof setTimeout> | null = null;
    private bound = false;

    constructor(private deps: PersistenceDeps) {
        this.store = deps.store === undefined ? safeLocalStorage() : deps.store;
    }

    /** Why this page stopped saving, or null if it's still saving. */
    get paused(): PauseReason | null {
        return this.pausedBy;
    }

    /** Everything worth reacting to that's happened to the saves. For the daemon. */
    get history(): readonly Incident[] {
        return this.incidents;
    }

    /** Machine tier. Call right after defining memory's defaults, before anything reads them. */
    loadMachine(): RestoreReport | null {
        const save = this.read<MachineSave>(MACHINE_KEY);
        if (!save) return null;
        this.incidents = Array.isArray(save.incidents) ? save.incidents.filter(isIncident).slice(-INCIDENT_LIMIT) : [];
        // Sections first: if memory finds tampering while restoring, whoever is listening (the
        // daemon) must already have its saved state, or the event would land on a blank slate.
        const sections = save.sections && typeof save.sections === 'object' ? save.sections : {};
        for (const [name, section] of Object.entries(this.deps.sections ?? {})) section.set(sections[name]);
        const report = this.deps.memory.restore(save.memory);
        this.deps.history.set(save.history);
        if (report.tampered.length) this.incident('files-tampered', report.tampered.join(', '));
        if (report.rejected.length) this.incident('files-rejected', report.rejected.join(', '));
        return report;
    }

    /** Run tier. Returns true if a run was restored (resumable). */
    loadRun(): boolean {
        const save = this.read<RunSave>(RUN_KEY);
        if (!save) return false;
        const sumOk = typeof save.sum === 'string' && save.sum === this.checksum(save.run);
        const ok = this.deps.run.restore(save.run);
        if (!ok) {
            this.incident('run-rejected', 'saved run was not a valid run');
            this.clearRun();
            return false;
        }
        if (!sumOk) {
            this.incident('run-tampered', 'run checksum mismatch');
            bus.emit('run:tampered', { at: new Date() });
        }
        return true;
    }

    saveMachine(): void {
        if (this.machineTimer) clearTimeout(this.machineTimer);
        this.machineTimer = null;
        const save: MachineSave = {
            v: SAVE_VERSION,
            memory: this.deps.memory.snapshot(),
            history: this.deps.history.get(),
            incidents: this.incidents,
            sections: Object.fromEntries(Object.entries(this.deps.sections ?? {}).map(([name, s]) => [name, s.get()])),
        };
        this.write(MACHINE_KEY, save);
    }

    /** Coalesce bursts (an editor save is several writes) into one save. */
    saveMachineSoon(delayMs = 250): void {
        if (this.machineTimer) return;
        this.machineTimer = setTimeout(() => this.saveMachine(), delayMs);
    }

    saveRun(): void {
        const run = this.deps.run.snapshot();
        if (run === null) return;
        this.write(RUN_KEY, { v: SAVE_VERSION, run, sum: this.checksum(run) } satisfies RunSave);
    }

    clearRun(): void {
        if (this.pausedBy || !this.unchanged(RUN_KEY)) return;
        this.remove(RUN_KEY);
    }

    /**
     * Forget everything: machine, run and profile (so the next load is a first visit), and stop
     * this page from saving again. Reload afterwards: `persistence.reset(); location.reload()`.
     */
    reset(): void {
        this.pause('reset');
        for (const key of [RUN_KEY, MACHINE_KEY, PROFILE_KEY]) this.remove(key);
    }

    /** Subscribe to the events that should trigger saves. Page-lifecycle hooks are wired by the caller. */
    bind(): void {
        if (this.bound) return;
        this.bound = true;
        const soon = () => this.saveMachineSoon();
        bus.on('memory:write', soon);
        bus.on('memory:meta', soon);
        bus.on('memory:tampered', soon);
        bus.on('terminal:command', soon);
        bus.on('daemon:changed', soon);
        // A run is saved at piece boundaries (consistent, cheap) and when paused.
        bus.on('piece:spawned', () => this.saveRun());
        bus.on('game:status', ({ status }) => status === 'paused' && this.saveRun());
        bus.on('game:over', () => this.clearRun());
    }

    /** Save both tiers right now (page hidden or closing). */
    flush(): void {
        this.saveMachine();
        this.saveRun();
    }

    private pause(reason: PauseReason): void {
        if (this.pausedBy) return;
        this.pausedBy = reason;
        if (this.machineTimer) clearTimeout(this.machineTimer);
        this.machineTimer = null;
        bus.emit('persistence:paused', { reason });
    }

    /** Does `key` still hold what this page last saw there? Keys it never touched count as unchanged. */
    private unchanged(key: string): boolean {
        if (!this.expected.has(key)) return true;
        try {
            return (this.store?.getItem(key) ?? null) === this.expected.get(key);
        } catch {
            return true;
        }
    }

    private remove(key: string): void {
        try {
            this.store?.removeItem?.(key);
            this.expected.set(key, null);
        } catch {
            /* ignore */
        }
    }

    private incident(kind: Incident['kind'], detail: string): void {
        this.incidents.push({ at: Date.now(), kind, detail });
        if (this.incidents.length > INCIDENT_LIMIT) this.incidents.splice(0, this.incidents.length - INCIDENT_LIMIT);
    }

    private checksum(run: unknown): string {
        return fnv1a(`${this.deps.profileId()}|${encodeJson(run)}`);
    }

    private read<T extends { v: number }>(key: string): T | null {
        try {
            const raw = this.store?.getItem(key) ?? null;
            this.expected.set(key, raw);
            if (!raw) return null;
            const parsed = decodeJson(raw) as T;
            if (!parsed || typeof parsed !== 'object' || parsed.v !== SAVE_VERSION) return null;
            return parsed;
        } catch {
            return null;
        }
    }

    private write(key: string, value: unknown): void {
        if (this.pausedBy) return;
        if (!this.unchanged(key)) {
            this.pause('external-change');
            return;
        }
        try {
            const text = encodeJson(value);
            this.store?.setItem(key, text);
            this.expected.set(key, text);
        } catch {
            // Quota or blocked storage: keep playing, just unsaved.
        }
    }
}

function isIncident(v: unknown): v is Incident {
    return typeof v === 'object' && v !== null && typeof (v as Incident).at === 'number' && typeof (v as Incident).kind === 'string';
}
