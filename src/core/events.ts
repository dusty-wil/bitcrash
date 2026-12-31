import type { CellOffset, ClearedRow, Stats, GameStatus } from '../types';
import type { DeniedRecord, FlagRecord, TamperRecord, WriteRecord } from './memory';

/** Every cross-module event, with its payload. Add new events here first. */
export interface EventMap {
    'game:status': { status: GameStatus };
    'game:over': { stats: Stats };
    'stats:changed': { stats: Stats };
    'level:changed': { level: number };
    'piece:spawned': { name: string; corrupted: boolean };
    /** `cells` are board coordinates where the piece landed; `dropDistance` is rows fallen by hard drop (0 otherwise). */
    'piece:locked': { wasCorrupted: boolean; linesCleared: number; cells: CellOffset[]; color: string; glow: string; dropDistance: number };
    'lines:cleared': { rows: ClearedRow[] };
    'terminal:opened': void;
    'terminal:closed': { reason: 'user' | 'piece-locked' | 'game-over' };
    /** Contents changed (write / replace). */
    'memory:write': WriteRecord;
    /** Metadata changed (chmod / chown). */
    'memory:meta': WriteRecord;
    /** A change was refused: no permission, or it failed validation. Nothing was changed. */
    'memory:denied': DeniedRecord;
    /** A change went through but is suspicious: it can never work as intended (e.g. a piece too big to spawn). The daemon counts these. */
    'memory:flagged': FlagRecord;
    /** Memory doesn't match its own log: something changed it outside the game (an edited save, a debugger). The loudest thing a player can do. */
    'memory:tampered': TamperRecord;
    /** A terminal command was run (for history persistence now, daemon telemetry later). */
    'terminal:command': { name: string; raw: string };
    /** A saved run's checksum didn't match: the save was edited outside the game. The run still loads. */
    'run:tampered': { at: Date };
    /** This page stopped saving: the save was changed from outside (cleared, edited, another tab) or reset. */
    'persistence:paused': { reason: 'external-change' | 'reset' };
    /** The daemon's state changed (a tick, a turn): save it. */
    'daemon:changed': void;
    /** The daemon took a turn and did these things. Empty turns aren't announced. */
    'daemon:acted': { turn: number; stage: string; tricks: { id: string; detail: string }[] };
    /** The daemon moved to a new stage. One-way: suspicion never decays. */
    'daemon:stage': { from: string; to: string };
}

type Handler<T> = (payload: T) => void;

/** Tiny typed pub/sub. Modules talk through this instead of reaching into each other. */
export class EventBus<M extends object> {
    private handlers = new Map<keyof M, Set<Handler<never>>>();

    on<K extends keyof M>(event: K, handler: Handler<M[K]>): () => void {
        let set = this.handlers.get(event);
        if (!set) {
            set = new Set();
            this.handlers.set(event, set);
        }
        set.add(handler as Handler<never>);
        return () => set.delete(handler as Handler<never>);
    }

    emit<K extends keyof M>(event: K, ...payload: M[K] extends void ? [] : [M[K]]): void {
        this.handlers.get(event)?.forEach(h => (h as Handler<M[K] | undefined>)(payload[0]));
    }
}

export const bus = new EventBus<EventMap>();
