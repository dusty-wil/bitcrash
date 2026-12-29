import { THEME } from '../theme';

/** Low-level block painters shared by the board and the next-piece preview. Coordinates are in grid cells. */

export interface BlockStyle {
    color: string;
    /** "r,g,b" for the neon glow. Omit for no glow. */
    glow?: string;
    alpha?: number;
}

/** Room around a sprite for the glow to bleed into, in design pixels (≥ shadowBlur). */
const SPRITE_PAD = 14;
const MAX_SPRITES = 256;
const sprites = new Map<string, HTMLCanvasElement>();

/**
 * Neon block. shadowBlur is expensive at high pixel density, so each distinct block
 * (color, glow, size, device scale) is painted once into a sprite and blitted after that.
 */
export function drawBlock(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, style: BlockStyle): void {
    const alpha = style.alpha ?? 1;
    const k = ctx.getTransform().a;
    const key = `${style.color}|${style.glow ?? ''}|${alpha > 0.5}|${size}|${k}`;
    let sprite = sprites.get(key);
    if (!sprite) {
        if (sprites.size >= MAX_SPRITES) sprites.clear();
        sprite = document.createElement('canvas');
        sprite.width = sprite.height = Math.ceil((size + SPRITE_PAD * 2) * k);
        const sctx = sprite.getContext('2d');
        if (!sctx) return;
        sctx.setTransform(k, 0, 0, k, SPRITE_PAD * k, SPRITE_PAD * k);
        paintBlock(sctx, 0, 0, size, { ...style, alpha: 1 }, alpha > 0.5);
        sprites.set(key, sprite);
    }
    const dim = sprite.width / k;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(sprite, x * size - SPRITE_PAD, y * size - SPRITE_PAD, dim, dim);
    ctx.restore();
}

function paintBlock(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, style: BlockStyle, solid: boolean): void {
    const px = x * size;
    const py = y * size;

    ctx.save();

    if (solid && style.glow) {
        ctx.shadowColor = `rgba(${style.glow}, 0.6)`;
        ctx.shadowBlur = 12;
    }
    ctx.fillStyle = style.color;
    ctx.fillRect(px + 1, py + 1, size - 2, size - 2);
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;

    // bevel highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.fillRect(px + 1, py + 1, size - 2, 2);
    ctx.fillRect(px + size - 3, py + 1, 2, size - 2);

    if (solid) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.fillRect(px + 4, py + 4, size - 8, size - 8);
    }
    ctx.restore();
}

/** Ghost: a faint outline + wash in the piece's color showing where a hard drop lands. */
export function drawGhostBlock(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, alpha: number): void {
    const px = x * size;
    const py = y * size;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(px + 1, py + 1, size - 2, size - 2);
    ctx.globalAlpha = Math.min(1, alpha * 3);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 1.5, py + 1.5, size - 3, size - 3);
    ctx.restore();
}

/** Live glitched cell: chromatic split, flicker, scanlines, random slice. Re-randomized every frame. */
export function drawGlitchBlock(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
    const px = x * size;
    const py = y * size;
    const jx = (Math.random() - 0.5) * 4;
    const jy = (Math.random() - 0.5) * 2;
    const flicker = Math.random() > 0.1 ? 1 : 0.3;

    ctx.save();
    ctx.globalAlpha = flicker;

    ctx.fillStyle = `rgba(${THEME.magentaRgb},0.4)`;
    ctx.fillRect(px - 2 + jx, py + 1 + jy, size - 2, size - 2);
    ctx.fillStyle = `rgba(${THEME.cyanRgb},0.4)`;
    ctx.fillRect(px + 3 + jx, py + 1 + jy, size - 2, size - 2);

    ctx.fillStyle = '#fff';
    ctx.globalAlpha = flicker * 0.8;
    ctx.fillRect(px + 1, py + 1, size - 2, size - 2);

    ctx.shadowColor = `rgba(${THEME.magentaRgb},0.8)`;
    ctx.shadowBlur = 14;
    ctx.fillStyle = `rgba(${THEME.magentaRgb},0.01)`;
    ctx.fillRect(px + 1, py + 1, size - 2, size - 2);
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;

    ctx.globalAlpha = 0.3;
    ctx.fillStyle = '#000';
    for (let sy = py; sy < py + size; sy += 3) ctx.fillRect(px, sy, size, 1);

    if (Math.random() > 0.6) {
        const sliceY = py + Math.floor(Math.random() * (size - 4));
        const sliceH = 2 + Math.floor(Math.random() * 3);
        ctx.globalAlpha = 0.7;
        ctx.fillStyle = Math.random() > 0.5 ? THEME.magenta : THEME.cyan;
        ctx.fillRect(px + (Math.random() - 0.5) * 8, sliceY, size, sliceH);
    }
    ctx.restore();
}

/** Spent glitch: a locked glitched cell. Inert — dim, static, scarred. Reads as "something was here". */
export function drawSpentBlock(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string): void {
    const px = x * size;
    const py = y * size;
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = color;
    ctx.fillRect(px + 1, py + 1, size - 2, size - 2);
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = '#000';
    for (let sy = py + 1; sy < py + size - 1; sy += 3) ctx.fillRect(px + 1, sy, size - 2, 1);
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = THEME.magenta;
    ctx.fillRect(px + 1, py + Math.floor(size / 2), size - 2, 1);
    ctx.restore();
}
