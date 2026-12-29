import { bus } from './events';
import type { KeyValueStore } from './profile';
import type { Memory, MemorySnapshot, RestoreReport } from './memory';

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
}

export interface LoadReport {
    machine: RestoreReport | null;
    /** A run was restored and is waiting for Resume. */
    run: boolean;
}

export class Persistence {
    private store: KeyValueStore | null;
    private incidents: Incident[] = [];
    private machineTimer: ReturnType<typeof setTimeout> | null = null;
    private bound = false;

    constructor(private deps: PersistenceDeps) {
        this.store = deps.store === undefined ? defaultStore() : deps.store;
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
        try {
            this.store?.removeItem?.(RUN_KEY);
        } catch {
            /* ignore */
        }
    }

    /** Dev only: forget everything (machine, run). The profile is separate. */
    reset(): void {
        this.clearRun();
        try {
            this.store?.removeItem?.(MACHINE_KEY);
        } catch {
            /* ignore */
        }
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

    private incident(kind: Incident['kind'], detail: string): void {
        this.incidents.push({ at: Date.now(), kind, detail });
        if (this.incidents.length > INCIDENT_LIMIT) this.incidents.splice(0, this.incidents.length - INCIDENT_LIMIT);
    }

    private checksum(run: unknown): string {
        return fnv1a(`${this.deps.profileId()}|${encode(run)}`);
    }

    private read<T extends { v: number }>(key: string): T | null {
        try {
            const raw = this.store?.getItem(key);
            if (!raw) return null;
            const parsed = decode(raw) as T;
            if (!parsed || typeof parsed !== 'object' || parsed.v !== SAVE_VERSION) return null;
            return parsed;
        } catch {
            return null;
        }
    }

    private write(key: string, value: unknown): void {
        try {
            this.store?.setItem(key, encode(value));
        } catch {
            // Quota or blocked storage: keep playing, just unsaved.
        }
    }
}

function isIncident(v: unknown): v is Incident {
    return typeof v === 'object' && v !== null && typeof (v as Incident).at === 'number' && typeof (v as Incident).kind === 'string';
}

function defaultStore(): KeyValueStore | null {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
        return null;
    }
}

/**
 * JSON that keeps the numbers this game cares about. Plain JSON turns Infinity and NaN into
 * null, which would erase exactly the scores players work hardest to reach.
 */
export function encode(value: unknown): string {
    return JSON.stringify(value, (_k, v) => {
        if (typeof v === 'number' && !Number.isFinite(v)) return { $num: String(v) };
        return v;
    });
}

export function decode(text: string): unknown {
    return JSON.parse(text, (_k, v) => {
        if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 1 && typeof v.$num === 'string') {
            return v.$num === 'Infinity' ? Infinity : v.$num === '-Infinity' ? -Infinity : NaN;
        }
        return v;
    });
}

/** 32-bit FNV-1a, hex. A tamper tell, not cryptography. */
export function fnv1a(text: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
}
