import type { ActivePiece, CellOffset, PieceDef } from '../types';
import { cellBounds, fitsBoard, normalizeCells } from '../core/geometry';
import type { Grid } from './grid';

/** Wall-kick offsets tried, in order, when a rotation doesn't fit in place. */
const KICKS = [0, -1, 1, -2, 2];

/** Shapes may have gaps and may be any size up to the schema's limit; cells are normalized to start at (0, 0). */
export function createPiece(def: PieceDef, corruptChance: number, cols: number): ActivePiece {
    const cells = normalizeCells(def.cells);
    const { width } = cellBounds(cells);
    return {
        name: def.name,
        color: def.color,
        glow: def.glow,
        cells,
        x: Math.floor((cols - width) / 2),
        y: 0,
        corrupted: Math.random() < corruptChance ? Math.floor(Math.random() * cells.length) : -1,
    };
}

/**
 * Uniform pick from the pieces that can actually spawn on a cols×rows board.
 * Pieces too big for the board are skipped (memory flags them when they're saved).
 * Returns null when nothing fits, which ends the run.
 */
export function randomDef(catalog: readonly PieceDef[], cols: number, rows: number): PieceDef | null {
    const spawnable = catalog.filter(d => fitsBoard(d.cells, cols, rows));
    if (spawnable.length === 0) return null;
    return spawnable[Math.floor(Math.random() * spawnable.length)] ?? null;
}

/** Rotate 90° clockwise inside the piece's bounding box. Cell order is preserved, so the glitched index follows its cell. */
export function rotateCells(cells: CellOffset[]): CellOffset[] {
    const { minY, height } = cellBounds(cells);
    const maxY = minY + height - 1;
    return cells.map(([x, y]): CellOffset => [maxY - y, x]);
}

/** Rotate in place with simple horizontal kicks. Returns false if no kick fits. */
export function tryRotate(piece: ActivePiece, grid: Grid): boolean {
    const rotated = rotateCells(piece.cells);
    for (const kick of KICKS) {
        if (grid.fits(rotated, piece.x + kick, piece.y)) {
            piece.cells = rotated;
            piece.x += kick;
            return true;
        }
    }
    return false;
}

/** Board coordinates of the glitched cell, or null. */
export function corruptedCellPosition(piece: ActivePiece): [number, number] | null {
    const cell = piece.cells[piece.corrupted];
    if (!cell) return null;
    return [cell[0] + piece.x, cell[1] + piece.y];
}
