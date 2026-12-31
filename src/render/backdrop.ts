import { bus } from '../core/events';
import { seededRandom } from '../lib/random';
import { THEME } from '../theme';

/**
 * The world behind the game: a synthwave horizon. Dark violet sky, a striped sun sinking
 * (placed in the open space beside the game layout, where it can be seen) behind a skyline built from blocks (neon-outlined cells, like the pieces), wireframe
 * ridges, and a perspective grid floor rolling toward the viewer.
 *
 * Kept dim on purpose: the aesthetic is "menace over flash", and the board must stay the
 * brightest thing on screen. CSS sets the overall opacity.
 *
 * Cost: everything above the horizon is painted once per resize onto its own canvas; only
 * the floor (lines, no blur) is redrawn each frame. Clearing lines flares the horizon.
 */

const SEED = 0xb17c5a;
/** Horizon as a fraction of the screen height. */
const HORIZON = 0.6;

export class Backdrop {
    private skyCtx: CanvasRenderingContext2D;
    private floorCtx: CanvasRenderingContext2D;
    private w = 0;
    private h = 0;
    private dpr = 1;
    private flare = 0;
    private last = 0;
    private scroll = 0;
    private readonly still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    private sunX = 0;
    private sunR = 0;

    /**
     * `avoid` returns the element the scene shouldn't hide things behind (the game layout).
     * The sun goes in the open space beside it, so it's actually visible.
     */
    constructor(private sky: HTMLCanvasElement, private floor: HTMLCanvasElement, private avoid: () => HTMLElement | null = () => null) {
        const a = sky.getContext('2d');
        const b = floor.getContext('2d');
        if (!a || !b) throw new Error('2D canvas not supported');
        this.skyCtx = a;
        this.floorCtx = b;
        window.addEventListener('resize', () => this.resize());
        bus.on('lines:cleared', ({ rows }) => (this.flare = Math.min(1, this.flare + 0.25 * rows.length)));
        this.resize();
    }

    /** Called from the frame loop. */
    render(now: number): void {
        const dt = this.last ? Math.min(100, now - this.last) : 16;
        this.last = now;
        if (!this.still) this.scroll = (this.scroll + dt * 0.00012) % 1;
        this.flare = Math.max(0, this.flare - dt * 0.0012);
        this.drawFloor();
    }

    private resize(): void {
        this.w = window.innerWidth;
        this.h = window.innerHeight;
        this.dpr = window.devicePixelRatio || 1;
        const horizon = Math.round(this.h * HORIZON);
        size(this.sky, this.skyCtx, this.w, horizon + 2, this.dpr);
        size(this.floor, this.floorCtx, this.w, this.h - horizon, this.dpr);
        this.floor.style.top = `${horizon}px`;
        this.placeSun();
        this.drawSky(horizon);
    }

    /** Center the sun in the widest open space to the side of the game layout. */
    private placeSun(): void {
        const { w, h } = this;
        const ideal = Math.min(w, h) * 0.17;
        const rect = this.avoid()?.getBoundingClientRect();
        if (!rect || rect.width === 0) {
            this.sunX = w / 2;
            this.sunR = ideal;
            return;
        }
        const left = rect.left;
        const right = w - rect.right;
        const space = Math.max(left, right);
        this.sunX = right >= left ? rect.right + right / 2 : left / 2;
        // Fit the open space with a little margin; never smaller than a token sun.
        this.sunR = Math.max(28, Math.min(ideal, space * 0.38));
    }

    // ---- everything above the horizon: painted once per resize ----------------

    private drawSky(horizon: number): void {
        const { skyCtx: ctx, w } = this;
        const rnd = seededRandom(SEED);

        const sky = ctx.createLinearGradient(0, 0, 0, horizon);
        sky.addColorStop(0, THEME.skyHigh);
        sky.addColorStop(0.55, THEME.voidMid);
        sky.addColorStop(1, THEME.skyLow);
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, w, horizon + 2);

        // A few dim stars in the upper sky.
        for (let i = 0; i < 90; i++) {
            ctx.globalAlpha = 0.15 + rnd() * 0.35;
            ctx.fillStyle = rnd() > 0.85 ? THEME.cyan : '#ffffff';
            ctx.fillRect(Math.floor(rnd() * w), Math.floor(rnd() * horizon * 0.6), 1, 1);
        }
        ctx.globalAlpha = 1;

        this.drawSun(horizon);
        // Far skyline (small, dim violet), then near skyline (bigger, cyan/magenta).
        const block = Math.max(5, Math.round(this.h / 90));
        this.drawSkyline(horizon, Math.round(block * 0.7), 0.42, THEME.violetRgb, rnd, 0.55);
        this.drawSkyline(horizon, block, 0.85, null, rnd, 1);
        this.drawRidges(horizon, rnd);

        // Horizon line.
        const line = ctx.createLinearGradient(0, 0, w, 0);
        line.addColorStop(0, 'rgba(255,0,85,0)');
        line.addColorStop(0.5, 'rgba(255,0,85,0.9)');
        line.addColorStop(1, 'rgba(255,0,85,0)');
        ctx.fillStyle = line;
        ctx.fillRect(0, horizon - 1, w, 2);
    }

    private drawSun(horizon: number): void {
        const { skyCtx: ctx } = this;
        const r = this.sunR;
        const cx = this.sunX;
        const cy = horizon - r * 0.25;

        const sun = document.createElement('canvas');
        const s = sun.getContext('2d')!;
        sun.width = Math.ceil(r * 2 * this.dpr);
        sun.height = Math.ceil(r * 2 * this.dpr);
        s.scale(this.dpr, this.dpr);
        const fill = s.createLinearGradient(0, 0, 0, r * 2);
        fill.addColorStop(0, THEME.sunTop);
        fill.addColorStop(0.55, '#ff6a3d');
        fill.addColorStop(1, THEME.magenta);
        s.fillStyle = fill;
        s.beginPath();
        s.arc(r, r, r, 0, Math.PI * 2);
        s.fill();
        // The stripes: gaps cut across the part above the horizon (the sun's center sits
        // r/4 above it), thin near the top and thicker as they sink.
        s.globalCompositeOperation = 'destination-out';
        const STRIPES = 6;
        for (let i = 0; i < STRIPES; i++) {
            const t = i / (STRIPES - 1);
            const y = r * (0.45 + t * 0.8);
            s.fillRect(0, y, r * 2, Math.max(1.5, r * (0.025 + t * 0.06)));
        }

        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.shadowColor = 'rgba(255,0,85,0.55)';
        ctx.shadowBlur = r * 0.6;
        ctx.drawImage(sun, cx - r, cy - r, r * 2, r * 2);
        ctx.restore();
    }

    /**
     * A row of buildings made of blocks. Each building is a stack of cells, outlined like a
     * piece; some cells are lit windows; some tops step like a tetromino; a few have an antenna.
     * Buildings are shorter near the sun so it shows through.
     */
    private drawSkyline(horizon: number, block: number, heightScale: number, fixedRgb: string | null, rnd: () => number, alpha: number): void {
        const { skyCtx: ctx, w } = this;
        const palette = [THEME.cyanRgb, THEME.magentaRgb, THEME.violetRgb];
        let x = -Math.floor(rnd() * block * 3);

        // Outlines are drawn to their own layer so they can get one blur pass for glow.
        const layer = document.createElement('canvas');
        layer.width = Math.ceil(w * this.dpr);
        layer.height = Math.ceil((horizon + 2) * this.dpr);
        const l = layer.getContext('2d')!;
        l.scale(this.dpr, this.dpr);

        while (x < w) {
            const cols = 2 + Math.floor(rnd() * 5);
            const gap = Math.floor(rnd() * 2);
            // Lower near the sun so it shows through; taller further away.
            const fromSun = Math.min(1, Math.abs(x + (cols * block) / 2 - this.sunX) / (this.sunR * 2.2));
            const maxRows = Math.round((3 + 20 * Math.pow(fromSun, 1.4)) * heightScale * (0.55 + rnd() * 0.6));
            const rows = Math.max(2, maxRows);
            const rgb = fixedRgb ?? palette[Math.floor(rnd() * palette.length)]!;
            // Stepped top: the highest row covers only part of the building.
            const step = rnd() < 0.45 ? 1 + Math.floor(rnd() * Math.max(1, cols - 1)) : cols;
            const stepFrom = rnd() < 0.5 ? 0 : cols - step;
            const top = horizon - rows * block;

            // Solid silhouette first, so the sun and far skyline are hidden behind it.
            ctx.fillStyle = THEME.voidDeep;
            ctx.fillRect(x, top + block, cols * block, rows * block - block);
            ctx.fillRect(x + stepFrom * block, top, step * block, block);

            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    if (r === 0 && (c < stepFrom || c >= stepFrom + step)) continue;
                    const cx = x + c * block;
                    const cy = top + r * block;
                    if (rnd() < 0.12) {
                        // Lit window.
                        l.fillStyle = `rgba(${rgb},${(0.12 + rnd() * 0.25) * alpha})`;
                        l.fillRect(cx + 1, cy + 1, block - 2, block - 2);
                    }
                    l.strokeStyle = `rgba(${rgb},${(0.22 + rnd() * 0.18) * alpha})`;
                    l.lineWidth = 1;
                    l.strokeRect(cx + 0.5, cy + 0.5, block - 1, block - 1);
                }
            }
            // Antenna: a one-block column.
            if (rnd() < 0.18) {
                const ax = x + Math.floor(rnd() * cols) * block;
                const ah = 1 + Math.floor(rnd() * 3);
                for (let i = 1; i <= ah; i++) {
                    l.strokeStyle = `rgba(${rgb},${0.35 * alpha})`;
                    l.strokeRect(ax + 0.5, top - i * block + 0.5, block - 1, block - 1);
                }
            }
            x += (cols + gap) * block;
        }

        // Glow pass, then the crisp outlines on top.
        ctx.save();
        ctx.globalAlpha = 0.9;
        ctx.filter = `blur(${Math.max(2, block * 0.5)}px)`;
        ctx.drawImage(layer, 0, 0, w, horizon + 2);
        ctx.filter = 'none';
        ctx.drawImage(layer, 0, 0, w, horizon + 2);
        ctx.restore();
    }

    /** Low wireframe hills along the horizon, in front of the city's base. */
    private drawRidges(horizon: number, rnd: () => number): void {
        const { skyCtx: ctx, w } = this;
        const peaks: [number, number][] = [];
        for (let x = 0; x <= w + 40; x += 28 + rnd() * 30) {
            const mid = Math.abs(x / w - 0.5) * 2;
            peaks.push([x, horizon - (4 + rnd() * 26) * (0.3 + mid)]);
        }
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(0, horizon);
        for (const [x, y] of peaks) ctx.lineTo(x, y);
        ctx.lineTo(w, horizon);
        ctx.closePath();
        ctx.fillStyle = THEME.void;
        ctx.fill();
        ctx.strokeStyle = `rgba(${THEME.cyanRgb},0.28)`;
        ctx.lineWidth = 1;
        ctx.stroke();
        // Triangulated faces: each peak to the horizon points beside it.
        ctx.strokeStyle = `rgba(${THEME.cyanRgb},0.12)`;
        ctx.beginPath();
        for (let i = 0; i < peaks.length - 1; i++) {
            const [x0, y0] = peaks[i]!;
            const [x1] = peaks[i + 1]!;
            ctx.moveTo(x0, y0);
            ctx.lineTo((x0 + x1) / 2, horizon);
        }
        ctx.stroke();
        ctx.restore();
    }

    // ---- the floor: redrawn every frame --------------------------------------

    private drawFloor(): void {
        const { floorCtx: ctx, w } = this;
        const depth = this.h - Math.round(this.h * HORIZON);

        const ground = ctx.createLinearGradient(0, 0, 0, depth);
        ground.addColorStop(0, THEME.skyLow);
        ground.addColorStop(0.35, THEME.voidDeep);
        ground.addColorStop(1, THEME.void);
        ctx.fillStyle = ground;
        ctx.fillRect(0, 0, w, depth);

        ctx.lineWidth = 1;
        // Rows: perspective spacing, rolling toward the viewer.
        const ROWS = 18;
        for (let i = 0; i < ROWS; i++) {
            const t = (i + this.scroll) / ROWS;
            const y = depth * Math.pow(t, 2.4);
            ctx.strokeStyle = `rgba(${THEME.cyanRgb},${0.08 + 0.5 * t})`;
            ctx.beginPath();
            ctx.moveTo(0, Math.round(y) + 0.5);
            ctx.lineTo(w, Math.round(y) + 0.5);
            ctx.stroke();
        }
        // Columns: converging on the vanishing point at the horizon's center.
        const COLS = 26;
        const spread = w * 2.6;
        for (let i = 0; i <= COLS; i++) {
            const bottomX = w / 2 + (i / COLS - 0.5) * spread;
            const grad = ctx.createLinearGradient(0, 0, 0, depth);
            grad.addColorStop(0, `rgba(${THEME.cyanRgb},0.05)`);
            grad.addColorStop(1, `rgba(${THEME.cyanRgb},0.45)`);
            ctx.strokeStyle = grad;
            ctx.beginPath();
            ctx.moveTo(w / 2, 0);
            ctx.lineTo(bottomX, depth);
            ctx.stroke();
        }
        // Horizon flare from line clears.
        if (this.flare > 0) {
            const g = ctx.createLinearGradient(0, 0, 0, depth * 0.25);
            g.addColorStop(0, `rgba(${THEME.magentaRgb},${0.45 * this.flare})`);
            g.addColorStop(1, 'rgba(255,0,85,0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, depth * 0.25);
        }
    }
}

function size(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, cssW: number, cssH: number, dpr: number): void {
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
