import type { CellOffset } from '../types';

export interface Bounds {
    minX: number;
    minY: number;
    width: number;
    height: number;
}

/** Bounding box of a set of cells. Empty input gives a 0×0 box at the origin. */
export function cellBounds(cells: readonly (readonly [number, number])[]): Bounds {
    if (cells.length === 0) return { minX: 0, minY: 0, width: 0, height: 0 };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of cells) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
    }
    return { minX, minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** Shift cells so the bounding box starts at (0, 0). Shapes with gaps keep their gaps. */
export function normalizeCells(cells: readonly (readonly [number, number])[]): CellOffset[] {
    const { minX, minY } = cellBounds(cells);
    return cells.map(([x, y]): CellOffset => [x - minX, y - minY]);
}

/** Can a piece with these cells ever spawn on a cols×rows board? */
export function fitsBoard(cells: readonly (readonly [number, number])[], cols: number, rows: number): boolean {
    const { width, height } = cellBounds(cells);
    return cells.length > 0 && width <= cols && height <= rows;
}
