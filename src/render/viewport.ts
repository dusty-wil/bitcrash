/**
 * UI scale. The layout is designed at a fixed size (default board + side panels) and scaled
 * uniformly to fit the window. Sass reads the scale as `--u` (one design pixel); canvases
 * read `viewport.scale` and multiply by devicePixelRatio so they stay crisp.
 */

/** Design-space footprint of the whole layout at scale 1, with breathing room. */
const DESIGN_W = 720;
const DESIGN_H = 680;
const FILL = 0.94;
const MIN_SCALE = 0.6;
const MAX_SCALE = 3;

export const viewport = {
    scale: 1,
};

function update(): void {
    const fit = Math.min((window.innerWidth * FILL) / DESIGN_W, (window.innerHeight * FILL) / DESIGN_H);
    viewport.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, fit));
    document.documentElement.style.setProperty('--u', `${viewport.scale}px`);
}

export function bindViewport(): void {
    window.addEventListener('resize', update);
    update();
}

/**
 * Size a canvas to `w × h` design pixels: CSS size follows the UI scale, the backing store follows
 * devicePixelRatio, and the context is transformed so callers keep drawing in design pixels.
 */
export function fitCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const cssW = w * viewport.scale;
    const cssH = h * viewport.scale;
    const dpr = window.devicePixelRatio || 1;
    const bw = Math.round(cssW * dpr);
    const bh = Math.round(cssH * dpr);
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    const cw = `${cssW}px`;
    const ch = `${cssH}px`;
    if (canvas.style.width !== cw) canvas.style.width = cw;
    if (canvas.style.height !== ch) canvas.style.height = ch;
    ctx.setTransform(bw / w, 0, 0, bh / h, 0, 0);
}
