import type { ActivePiece, CellOffset, LockedCell } from '../types';

/** The board: settled cells, collision, and line clearing. Knows nothing about timing, score, or rendering. */
export class Grid {
    readonly cells: (LockedCell | null)[][];

    constructor(readonly cols: number, readonly rows: number) {
        this.cells = Array.from({ length: rows }, () => Array<LockedCell | null>(cols).fill(null));
    }

    at(x: number, y: number): LockedCell | null {
        return this.cells[y]?.[x] ?? null;
    }

    /** True if `cells` placed at (offX, offY) is inside the walls/floor and overlaps nothing. Rows above the top are allowed. */
    fits(cells: CellOffset[], offX: number, offY: number): boolean {
        return cells.every(([cx, cy]) => {
            const x = cx + offX;
            const y = cy + offY;
            if (x < 0 || x >= this.cols || y >= this.rows) return false;
            return y < 0 || this.at(x, y) === null;
        });
    }

    /** Lowest y the piece can fall to from where it is. */
    dropY(piece: ActivePiece): number {
        let y = piece.y;
        while (this.fits(piece.cells, piece.x, y + 1)) y++;
        return y;
    }

    /** Write a piece into the board. A glitched cell becomes spent (inert). */
    lock(piece: ActivePiece): void {
        piece.cells.forEach(([cx, cy], i) => {
            const x = cx + piece.x;
            const y = cy + piece.y;
            const row = this.cells[y];
            if (y < 0 || !row || x < 0 || x >= this.cols) return;
            row[x] = {
                name: piece.name,
                color: piece.color,
                glow: piece.glow,
                spent: i === piece.corrupted,
            };
        });
    }

    /** Remove full rows, shift the rest down, and return how many were removed. */
    clearFullRows(): number {
        let cleared = 0;
        for (let y = this.rows - 1; y >= 0; y--) {
            if (this.cells[y]!.every(c => c !== null)) {
                this.cells.splice(y, 1);
                this.cells.unshift(Array<LockedCell | null>(this.cols).fill(null));
                cleared++;
                y++; // re-check the row that just moved into this slot
            }
        }
        return cleared;
    }
}
