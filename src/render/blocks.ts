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

/**
 * Live glitched cell. Quiet most of the time, then it stutters.
 *
 * At rest: the piece's own color, dimmed and scanlined, with thin magenta/cyan edges
 * pulling apart by a pixel. Not a beacon: it reads as part of the piece until you look.
 * In a burst (a few times a second, for a few frames, on a jittery clock): the cell tears
 * into horizontal bands shifted sideways, dead pixels appear, and now and then it drops
 * out for a frame. Re-randomized every frame. No shadowBlur: this is drawn every frame.
 */
export function drawGlitchBlock(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, now = performance.now()): void {
    const px = x * size;
    const py = y * size;
    const burst = glitchBurst(now, x, y);
    const inner = size - 2;

    ctx.save();

    // Dropout: the cell just isn't there for a frame.
    if (burst > 0.6 && Math.random() < 0.18) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
        ctx.fillRect(px + 1, py + 1, inner, inner);
        ctx.restore();
        return;
    }

    // Body: torn into bands. At rest there's one band and no shift.
    const bands = burst > 0 ? 2 + Math.floor(Math.random() * 4) : 1;
    let top = py + 1;
    for (let b = 0; b < bands; b++) {
        const bottom = b === bands - 1 ? py + 1 + inner : top + Math.max(2, Math.round((inner / bands) * (0.5 + Math.random())));
        const h = Math.min(bottom, py + 1 + inner) - top;
        if (h <= 0) break;
        const shift = burst > 0 ? Math.round((Math.random() - 0.5) * size * 0.35 * burst) : 0;
        ctx.globalAlpha = 0.55 + Math.random() * 0.15;
        ctx.fillStyle = color;
        ctx.fillRect(px + 1 + shift, top, inner, h);
        // Chromatic edges: thin, and wider when it's bursting.
        const split = 1 + Math.round(burst * 2 * Math.random());
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = THEME.magenta;
        ctx.fillRect(px + 1 + shift - split, top, split, h);
        ctx.fillStyle = THEME.cyan;
        ctx.fillRect(px + 1 + shift + inner, top, split, h);
        top += h;
    }

    // Scanlines, always: it's a bad signal even at rest.
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#000';
    for (let sy = py + 1; sy < py + size - 1; sy += 3) ctx.fillRect(px + 1, sy, inner, 1);

    // Dead pixels: a couple at rest, a scatter in a burst.
    const specks = (Math.random() < 0.3 ? 1 : 0) + Math.round(burst * 7 * Math.random());
    const unit = Math.max(1, Math.round(size / 12));
    for (let i = 0; i < specks; i++) {
        ctx.globalAlpha = 0.6 + Math.random() * 0.4;
        ctx.fillStyle = SPECK_COLORS[Math.floor(Math.random() * SPECK_COLORS.length)]!;
        ctx.fillRect(px + 1 + Math.floor(Math.random() * (inner - unit)), py + 1 + Math.floor(Math.random() * (inner - unit)), unit * (1 + Math.floor(Math.random() * 2)), unit);
    }

    // A rare bright slice across, the old effect, kept for bursts.
    if (burst > 0.5 && Math.random() < 0.35) {
        ctx.globalAlpha = 0.75;
        ctx.fillStyle = Math.random() > 0.5 ? THEME.magenta : THEME.cyan;
        ctx.fillRect(px + (Math.random() - 0.5) * size * 0.4, py + 1 + Math.floor(Math.random() * (inner - 2)), size, 1 + Math.floor(Math.random() * 2));
    }
    ctx.restore();
}

const SPECK_COLORS = ['#ffffff', THEME.magenta, THEME.cyan, '#000000'];

/**
 * Burst intensity 0..1 for a cell at time `now`. Time is cut into windows of uneven length
 * (hashed from the window index and the cell, so two glitched cells don't stutter in sync);
 * each window has a short burst at a random offset. Most of the time this is 0.
 */
function glitchBurst(now: number, x: number, y: number): number {
    const WINDOW = 420;
    const i = Math.floor(now / WINDOW);
    const h = hash3(i, x, y);
    if (h % 100 < 35) return 0; // about a third of windows are calm all the way through
    const start = (h >>> 8) % (WINDOW - 90);
    const length = 40 + ((h >>> 16) % 90);
    const t = now - i * WINDOW - start;
    if (t < 0 || t > length) return 0;
    return 0.5 + 0.5 * Math.sin((t / length) * Math.PI);
}

function hash3(a: number, b: number, c: number): number {
    let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35) ^ Math.imul(c + 0x27d4eb2f, 0x165667b1);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    return h >>> 0;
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
