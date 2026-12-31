import type { Game } from '../engine/game';
import { memory } from '../core/memory';
import { THEME } from '../theme';
import { drawBlock, drawGlitchBlock } from './blocks';
import { fitCanvas } from './viewport';
import { cellBounds } from '../core/geometry';

const PREVIEW_CELLS = 4;

/**
 * Draws the upcoming piece, centered in a 4×4 box. Shows its glitch too, so the player can plan for it.
 * Pieces bigger than 4×4 (hacked-in shapes) are scaled down to fit rather than clipped.
 */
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
        const { ctx } = this;
        fitCanvas(this.canvas, ctx, dim, dim);

        ctx.fillStyle = THEME.voidDeep;
        ctx.fillRect(0, 0, dim, dim);

        const next = this.game.next;
        if (!next || this.game.status === 'idle') return;

        const { minX, minY, width, height } = cellBounds(next.cells);
        // Shrink the cell size so the whole piece fits; span is how many cells the box holds at that size.
        const cell = size * Math.min(1, PREVIEW_CELLS / Math.max(width, height));
        const span = dim / cell;
        const offX = (span - width) / 2 - minX;
        const offY = (span - height) / 2 - minY;

        next.cells.forEach(([cx, cy], i) => {
            if (i === next.corrupted) drawGlitchBlock(ctx, cx + offX, cy + offY, cell, next.color);
            else drawBlock(ctx, cx + offX, cy + offY, cell, { color: next.color, glow: next.glow });
        });
    }
}
