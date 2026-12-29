/** Shared shapes. Anything the terminal can edit is described here, so a bad edit fails loudly at the type level instead of as `undefined` three files away. */

/** A cell offset inside a piece's local grid: [x, y]. */
export type CellOffset = [x: number, y: number];

/** A piece type in the catalog (`pieces.js` in the terminal fiction). */
export interface PieceDef {
    name: string;
    /** Fill color, hex. */
    color: string;
    /** Glow color as "r,g,b" so it can be dropped into rgba(). */
    glow: string;
    cells: CellOffset[];
}

/** Tunable game rules (`rules.js` in the terminal fiction). Read live every time they're used. */
export interface Rules {
    cols: number;
    rows: number;
    blockSize: number;

    ghostAlpha: number;

    /** Points per lines-cleared count, indexed by count (0..4). Multiplied by level. */
    linePoints: number[];
    softDropPoints: number;
    hardDropPoints: number;
    linesPerLevel: number;

    /** Gravity: ms per row at level 1, reduced by gravityStepMs per level, floored at minGravityMs. */
    baseGravityMs: number;
    gravityStepMs: number;
    minGravityMs: number;

    /** Chance a spawned piece carries a glitched (clickable) cell. */
    corruptChance: number;
    /** Gravity while a glitched piece is in play — the time budget for the terminal. */
    corruptGravityMs: number;
}

/** The piece currently falling. Color and glow are copied at spawn so the piece survives its type being edited or deleted mid-fall. */
export interface ActivePiece {
    name: string;
    color: string;
    glow: string;
    cells: CellOffset[];
    x: number;
    y: number;
    /** Index into `cells` of the glitched cell, or -1. */
    corrupted: number;
}

/** A settled cell on the board. */
export interface LockedCell {
    name: string;
    color: string;
    glow: string;
    /** Was a glitched cell, now locked: inert, no longer opens the terminal. */
    spent: boolean;
}

/** A row removed by a line clear. `y` is its index before the board collapsed. */
export interface ClearedRow {
    y: number;
    cells: LockedCell[];
}

export interface Stats {
    score: number;
    lines: number;
    level: number;
}

export type GameStatus = 'idle' | 'running' | 'paused' | 'over';
