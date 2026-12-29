import type { Game } from '../engine/game';
import { memory } from '../core/memory';
import { THEME } from '../theme';
import { drawBlock, drawGlitchBlock } from './blocks';

const PREVIEW_CELLS = 4;

/** Draws the upcoming piece, centered in a 4×4 box. Shows its glitch too, so the player can plan for it. */
export class NextRenderer {
    private ctx: CanvasRenderingContext2D;

    constructor(private canvas: HTMLCanvasElement, private game: Game) {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('2D canvas not supported');
        this.ctx = ctx;
    }

    render(): void {
        const size = memory.read('rules.js').blockSize;
        const dim = PREVIEW_CELLS * size;
        if (this.canvas.width !== dim) this.canvas.width = dim;
        if (this.canvas.height !== dim) this.canvas.height = dim;

        const { ctx } = this;
        ctx.fillStyle = THEME.voidDeep;
        ctx.fillRect(0, 0, dim, dim);

        const next = this.game.next;
        if (!next || this.game.status === 'idle') return;

        const xs = next.cells.map(([x]) => x);
        const ys = next.cells.map(([, y]) => y);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        const offX = (PREVIEW_CELLS - (Math.max(...xs) - minX + 1)) / 2 - minX;
        const offY = (PREVIEW_CELLS - (Math.max(...ys) - minY + 1)) / 2 - minY;

        next.cells.forEach(([cx, cy], i) => {
            if (i === next.corrupted) drawGlitchBlock(ctx, cx + offX, cy + offY, size);
            else drawBlock(ctx, cx + offX, cy + offY, size, { color: next.color, glow: next.glow });
        });
    }
}
