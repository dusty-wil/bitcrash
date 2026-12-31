import { bus } from '../core/events';
import type { FileName, Memory, WriteRecord } from '../core/memory';
import { DEFAULT_RULES } from '../data/rules';
import { isRecord } from '../lib/guards';
import { budget, debtFor, editHeat, EVENT_HEAT, pieceSkew, STAGES, stageFor, tick, TUNING, UNFORGIVABLE, type Stage } from './model';
import { playTurn } from './tricks';

/**
 * THE DAEMON. A background process that's always been running. It watches every change to
 * memory, keeps score (heat, suspicion: see model.ts), and every few pieces takes a turn,
 * spending a budget on tricks (tricks.ts) chosen at random from what its stage allows.
 *
 * It only ever acts through memory as the DAEMON writer. It ignores its own changes. Its
 * state lives in the machine save, so it remembers across reloads and runs; only a full
 * wipe forgets.
 */

export interface DaemonState {
    v: 1;
    heat: number;
    suspicion: number;
    /** The response it still owes. Paid off by tricks; when it's paid, it stops. */
    debt: number;
    stage: Stage;
    turns: number;
    /** Pieces locked since the last tick. */
    pieces: number;
    /** Did the player change anything since the last tick? (Heat only cools if not.) */
    playerWrote: boolean;
    /** Heat drawn per file: where its attention goes. */
    attention: Partial<Record<FileName, number>>;
    /** Trick ids from the last few turns, so it doesn't repeat itself. */
    recentTricks: string[];
    /** What it did on its last turn: none of it may be done again on the next. */
    lastTurn: string[];
    /** Lines already used, per moment, so comments don't repeat. */
    spoken: Record<string, string[]>;
    /** Names of recent spawns, to notice a lopsided catalog. */
    recentPieces: string[];
}

const RECENT_TRICKS = 12;
const RECENT_PIECES = 21;

export function freshState(): DaemonState {
    return { v: 1, heat: 0, suspicion: 0, debt: 0, stage: 'asleep', turns: 0, pieces: 0, playerWrote: false, attention: {}, recentTricks: [], lastTurn: [], spoken: {}, recentPieces: [] };
}

export interface DaemonDeps {
    memory: Memory;
    /** The player's handle, for the lines that use it. */
    handle: () => string;
    rng?: () => number;
}

export class Daemon {
    private s: DaemonState = freshState();
    private rng: () => number;
    private offs: (() => void)[] = [];

    constructor(private deps: DaemonDeps) {
        this.rng = deps.rng ?? Math.random;
        this.listen();
    }

    /** Read-only view, for the dev readout. */
    get state(): Readonly<DaemonState> {
        return this.s;
    }

    get budget(): number {
        return budget(this.s, this.s.stage);
    }

    /** For persistence. */
    snapshot(): DaemonState {
        return structuredClone(this.s);
    }

    /** From persistence. Anything that doesn't look like daemon state is ignored (fresh start). */
    restore(saved: unknown): void {
        this.s = isDaemonState(saved) ? { ...freshState(), ...structuredClone(saved) } : freshState();
        // Keep a saved stage if it's legal; never above what suspicion has earned.
        const earned = STAGES.indexOf(stageFor(this.s.suspicion));
        const savedIdx = STAGES.indexOf(this.s.stage);
        this.s.stage = STAGES[savedIdx >= 0 ? Math.min(savedIdx, earned) : earned]!;
    }

    /** Stop listening (tests; a future "kill" command). */
    dispose(): void {
        this.offs.forEach(off => off());
        this.offs = [];
    }

    /** Dev: run a tick now, as if `piecesPerTick` pieces had locked. */
    tickNow(): void {
        this.onTick();
    }

    // ---- watching -------------------------------------------------------

    private listen(): void {
        this.offs.push(bus.on('memory:write', r => r.actor === 'player' && this.onPlayerWrite(r)));
        this.offs.push(bus.on('memory:denied', r => r.actor === 'player' && this.heat(EVENT_HEAT.denied, r.file)));
        this.offs.push(bus.on('memory:flagged', r => r.actor === 'player' && this.heat(EVENT_HEAT.flagged, r.file)));
        this.offs.push(bus.on('memory:tampered', ({ files }) => {
            this.s.suspicion += UNFORGIVABLE.tampered;
            files.forEach(f => this.heat(20 / files.length, f));
            this.owe(UNFORGIVABLE.tampered * TUNING.exchangeRate.hunting);
            this.changed();
        }));
        this.offs.push(bus.on('run:tampered', () => {
            this.s.suspicion += UNFORGIVABLE.runTampered;
            this.owe(UNFORGIVABLE.runTampered * TUNING.exchangeRate.hunting);
            this.changed();
        }));
        this.offs.push(bus.on('terminal:command', ({ name }) => name === 'sudo' && this.heat(EVENT_HEAT.sudo)));
        this.offs.push(bus.on('piece:spawned', ({ name }) => {
            this.s.recentPieces.push(name);
            if (this.s.recentPieces.length > RECENT_PIECES) this.s.recentPieces.shift();
        }));
        this.offs.push(bus.on('piece:locked', () => {
            if (++this.s.pieces >= TUNING.piecesPerTick) this.onTick();
        }));
    }

    private onPlayerWrite(r: WriteRecord): void {
        this.s.playerWrote = true;
        let h = editHeat(r.file, r.path, r.before, r.after, defaultAt(r.file, r.path));
        // Writing to a file it already owns is open war.
        if (this.deps.memory.stat(r.file).owner === 'daemon') h += EVENT_HEAT.daemonFile;
        this.heat(h, r.file);
    }

    private heat(amount: number, file?: FileName): void {
        if (!Number.isFinite(amount) || amount <= 0) return;
        this.s.playerWrote = true; // anything that heats it up is something to respond to
        this.s.heat += amount;
        if (file) this.s.attention[file] = (this.s.attention[file] ?? 0) + amount;
        this.owe(debtFor(amount, this.s.stage));
        this.changed();
    }

    private owe(amount: number): void {
        this.s.debt = Math.min(TUNING.maxDebt, this.s.debt + amount);
    }

    // ---- its turn -------------------------------------------------------

    private onTick(): void {
        const s = this.s;
        s.pieces = 0;

        // What it sees in play, not just in the log: a catalog that only deals one piece.
        const skew = pieceSkew(s.recentPieces);
        if (skew > 0) this.heat(8 * skew, 'pieces.js');

        const playerActive = s.playerWrote;
        const next = tick(s, s.playerWrote);
        s.heat = next.heat;
        s.suspicion = next.suspicion;
        s.playerWrote = false;

        // At most one stage per turn, however loud the player was: every stage gets felt
        // (an absurd edit still can't skip the quiet, could-be-a-bug moments of stirring).
        const earned = STAGES.indexOf(stageFor(s.suspicion));
        const stage = STAGES[Math.min(earned, STAGES.indexOf(s.stage) + 1)]!;
        if (stage !== s.stage) {
            bus.emit('daemon:stage', { from: s.stage, to: stage });
            s.stage = stage;
        }

        const spend = budget(s, stage);
        if (spend >= 1) {
            const played = playTurn(
                {
                    memory: this.deps.memory,
                    rng: this.rng,
                    focus: this.focus(),
                    lastEdit: this.lastPlayerEdit(),
                    handle: this.deps.handle(),
                    playerActive,
                    spoken: s.spoken,
                },
                stage,
                spend,
                s.recentTricks,
                s.lastTurn,
            );
            s.lastTurn = played.map(p => p.id);
            // Pay off what it did. If it owed something but nothing it knows how to do applies
            // any more, it lets the rest go: the box has flipped every switch there was.
            s.debt = played.length ? Math.max(0, s.debt - played.reduce((sum, p) => sum + p.cost, 0)) : 0;
            if (played.length) {
                s.turns++;
                s.recentTricks = [...s.recentTricks, ...played.map(p => p.id)].slice(-RECENT_TRICKS);
                bus.emit('daemon:acted', { turn: s.turns, stage, tricks: played });
            }
        }
        this.changed();
    }

    /** The file the player has drawn the most attention to (rules.js if none yet). */
    private focus(): FileName {
        const entries = Object.entries(this.s.attention) as [FileName, number][];
        const valid = entries.filter(([f]) => this.deps.memory.has(f));
        if (valid.length === 0) return 'rules.js';
        return valid.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    }

    private lastPlayerEdit(): WriteRecord | null {
        const log = this.deps.memory.log;
        for (let i = log.length - 1; i >= 0; i--) {
            const r = log[i]!;
            if (r.actor === 'player' && (r.kind === 'write' || r.kind === 'insert' || r.kind === 'delete' || r.kind === 'replace')) return r;
        }
        return null;
    }

    private changed(): void {
        bus.emit('daemon:changed');
    }
}

/** The default for a rules.js number at `path`, so magnitude measures from the original, not the last edit. */
function defaultAt(file: string, path: readonly (string | number)[]): unknown {
    if (file !== 'rules.js') return undefined;
    let v: unknown = DEFAULT_RULES;
    for (const k of path) v = isRecord(v) || Array.isArray(v) ? (v as Record<string | number, unknown>)[k] : undefined;
    return v;
}

function isDaemonState(v: unknown): v is DaemonState {
    return (
        isRecord(v) &&
        v.v === 1 &&
        typeof v.heat === 'number' &&
        Number.isFinite(v.heat) &&
        v.heat >= 0 &&
        (v.debt === undefined || (typeof v.debt === 'number' && Number.isFinite(v.debt) && v.debt >= 0)) &&
        typeof v.suspicion === 'number' &&
        Number.isFinite(v.suspicion) &&
        v.suspicion >= 0 &&
        isRecord(v.attention) &&
        Array.isArray(v.recentTricks) &&
        isRecord(v.spoken) &&
        Array.isArray(v.recentPieces)
    );
}

