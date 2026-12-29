import type { Game } from '../engine/game';
import { memory } from '../core/memory';
import { THEME } from '../theme';
import { drawBlock, drawGhostBlock, drawGlitchBlock, drawSpentBlock } from './blocks';
import type { Effects } from './effects';
import { fitCanvas } from './viewport';

/** Draws the playfield: background, grid lines, settled cells, ghost, active piece, effects. Read-only view of Game. */
export class BoardRenderer {
    private ctx: CanvasRenderingContext2D;

    constructor(readonly canvas: HTMLCanvasElement, private game: Game, private effects: Effects) {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('2D canvas not supported');
        this.ctx = ctx;
        this.fit();
    }

    get blockSize(): number {
        return memory.read('rules.js').blockSize;
    }

    /** Convert a mouse event to grid coordinates. Uses the on-screen size, so it holds at any UI scale. */
    cellAt(e: MouseEvent): [number, number] {
        const rect = this.canvas.getBoundingClientRect();
        const { cols, rows } = this.game.grid;
        return [
            Math.floor(((e.clientX - rect.left) / rect.width) * cols),
            Math.floor(((e.clientY - rect.top) / rect.height) * rows),
        ];
    }

    render(now: number): void {
        this.fit();
        this.drawBackground();
        this.drawSettled();
        this.drawGhost();
        this.drawActive();
        this.effects.draw(this.ctx, this.blockSize, this.game.grid.cols, now);
    }

    /** Size the canvas to the current grid and UI scale. Cheap no-op unless something changed. */
    private fit(): void {
        const size = this.blockSize;
        fitCanvas(this.canvas, this.ctx, this.game.grid.cols * size, this.game.grid.rows * size);
    }

    private drawBackground(): void {
        const { ctx } = this;
        const size = this.blockSize;
        const { cols, rows } = this.game.grid;
        const w = cols * size;
        const h = rows * size;

        const bg = ctx.createLinearGradient(0, 0, 0, h);
        bg.addColorStop(0, THEME.voidDeep);
        bg.addColorStop(0.5, THEME.voidMid);
        bg.addColorStop(1, THEME.void);
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        ctx.strokeStyle = THEME.gridLine;
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        for (let y = 0; y <= rows; y++) {
            ctx.moveTo(0, y * size);
            ctx.lineTo(w, y * size);
        }
        for (let x = 0; x <= cols; x++) {
            ctx.moveTo(x * size, 0);
            ctx.lineTo(x * size, h);
        }
        ctx.stroke();
    }

    private drawSettled(): void {
        const size = this.blockSize;
        const { grid } = this.game;
        for (let y = 0; y < grid.rows; y++) {
            for (let x = 0; x < grid.cols; x++) {
                const cell = grid.at(x, y);
                if (!cell) continue;
                if (cell.spent) drawSpentBlock(this.ctx, x, y, size, cell.color);
                else drawBlock(this.ctx, x, y, size, { color: cell.color, glow: cell.glow });
            }
        }
    }

    private drawGhost(): void {
        const p = this.game.active;
        const ghostY = this.game.ghostY();
        if (!p || ghostY === null || ghostY === p.y) return;
        const size = this.blockSize;
        const alpha = memory.read('rules.js').ghostAlpha;
        for (const [cx, cy] of p.cells) {
            const y = cy + ghostY;
            if (y >= 0) drawGhostBlock(this.ctx, cx + p.x, y, size, p.color, alpha);
        }
    }

    private drawActive(): void {
        const p = this.game.active;
        if (!p) return;
        const size = this.blockSize;
        p.cells.forEach(([cx, cy], i) => {
            const x = cx + p.x;
            const y = cy + p.y;
            if (y < 0) return;
            if (i === p.corrupted) drawGlitchBlock(this.ctx, x, y, size);
            else drawBlock(this.ctx, x, y, size, { color: p.color, glow: p.glow });
        });
    }
}
