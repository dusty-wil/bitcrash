import type { ActivePiece, LockedCell, Stats } from '../types';
import { MAX_PIECE_SPAN } from '../core/schema';

/**
 * A run in progress, as plain JSON, for the run save tier. Restored runs come back
 * idle-but-resumable; nothing moves until the player chooses Resume.
 */
export interface RunSnapshot {
    v: 1;
    cols: number;
    rows: number;
    cells: (LockedCell | null)[][];
    active: ActivePiece | null;
    next: ActivePiece | null;
    stats: Stats;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const isStr = (v: unknown) => typeof v === 'string' && v.length <= 64;

function isLockedCell(v: unknown): v is LockedCell | null {
    return v === null || (isObj(v) && isStr(v.name) && isStr(v.color) && isStr(v.glow) && typeof v.spent === 'boolean');
}

function isPiece(v: unknown, cols: number): v is ActivePiece {
    if (!isObj(v) || !isStr(v.name) || !isStr(v.color) || !isStr(v.glow)) return false;
    if (!Array.isArray(v.cells) || v.cells.length === 0 || v.cells.length > 32) return false;
    const cellsOk = v.cells.every(c => Array.isArray(c) && c.length === 2 && c.every(n => isInt(n, 0, MAX_PIECE_SPAN - 1)));
    return cellsOk && isInt(v.x, -MAX_PIECE_SPAN, cols) && isInt(v.y, -MAX_PIECE_SPAN, 100) && isInt(v.corrupted, -1, v.cells.length - 1);
}

/**
 * Shape-check a saved run before the engine touches it. A save that fails is discarded
 * (the run is lost, the game still boots): it's either corrupt or edited badly.
 * Edited *well* (a plausible bigger score) passes here; that's what the checksum is for.
 */
export function isRunSnapshot(v: unknown): v is RunSnapshot {
    if (!isObj(v) || v.v !== 1 || !isInt(v.cols, 4, 40) || !isInt(v.rows, 4, 60)) return false;
    const { cols, rows } = v as { cols: number; rows: number };
    if (!Array.isArray(v.cells) || v.cells.length !== rows) return false;
    if (!v.cells.every(row => Array.isArray(row) && row.length === cols && row.every(isLockedCell))) return false;
    if (v.active !== null && !isPiece(v.active, cols)) return false;
    if (v.next !== null && !isPiece(v.next, cols)) return false;
    const s = v.stats;
    return isObj(s) && [s.score, s.lines, s.level].every(n => typeof n === 'number' && !Number.isNaN(n) && n >= 0);
}
