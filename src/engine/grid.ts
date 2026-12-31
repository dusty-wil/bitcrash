import type { ActivePiece, CellOffset, ClearedRow, LockedCell } from '../types';

/** The board: settled cells, collision, and line clearing. Knows nothing about timing, score, or rendering. */
export class Grid {
    readonly cells: (LockedCell | null)[][];
    /** Bumped whenever settled cells change, so views can cache what they draw from them. */
    version = 0;

    constructor(readonly cols: number, readonly rows: number, cells?: (LockedCell | null)[][]) {
        this.cells = cells
            ? cells.map(row => row.map(c => (c ? { ...c } : null)))
            : Array.from({ length: rows }, () => Array<LockedCell | null>(cols).fill(null));
    }

    at(x: number, y: number): LockedCell | null {
        return this.cells[y]?.[x] ?? null;
    }

    /** True if `cells` placed at (offX, offY) is inside the walls/floor and overlaps nothing. Rows above the top are allowed. */
    fits(cells: CellOffset[], offX: number, offY: number): boolean {
        // An empty piece "fits" everywhere, which makes dropY loop forever. Validation rejects
        // empty pieces; this is the backstop so nothing typed in the terminal can hang the tab.
        if (cells.length === 0) return false;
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
        // A piece can never fall further than the board is tall; the cap is a backstop, not a rule.
        const limit = Math.max(0, this.rows - piece.y);
        for (let i = 0; i < limit && this.fits(piece.cells, piece.x, y + 1); i++) y++;
        return y;
    }

    /** Write a piece into the board. A glitched cell becomes spent (inert). */
    lock(piece: ActivePiece): void {
        this.version++;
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

    /** Remove full rows, shift the rest down, and return what was removed (with each row's pre-collapse index). */
    clearFullRows(): ClearedRow[] {
        const cleared: ClearedRow[] = [];
        const kept = this.cells.filter((row, y) => {
            const full = row.every(c => c !== null);
            if (full) cleared.push({ y, cells: row as LockedCell[] });
            return !full;
        });
        const empty = cleared.map(() => Array<LockedCell | null>(this.cols).fill(null));
        if (cleared.length > 0) {
            this.cells.splice(0, this.rows, ...empty, ...kept);
            this.version++;
        }
        return cleared;
    }
}
