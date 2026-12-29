import type { ActivePiece, CellOffset, PieceDef } from '../types';
import type { Grid } from './grid';

/** Wall-kick offsets tried, in order, when a rotation doesn't fit in place. */
const KICKS = [0, -1, 1, -2, 2];

export function createPiece(def: PieceDef, corruptChance: number, cols: number): ActivePiece {
    const cells = def.cells.map(([x, y]): CellOffset => [x, y]);
    const width = Math.max(...cells.map(([x]) => x)) + 1;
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

/** Uniform pick from the catalog. Returns null for an empty catalog (reachable once the player can edit pieces.js). */
export function randomDef(catalog: PieceDef[]): PieceDef | null {
    if (catalog.length === 0) return null;
    return catalog[Math.floor(Math.random() * catalog.length)] ?? null;
}

/** Rotate 90° clockwise inside the piece's bounding box. Cell order is preserved, so the glitched index follows its cell. */
export function rotateCells(cells: CellOffset[]): CellOffset[] {
    const maxY = Math.max(...cells.map(([, y]) => y));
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
