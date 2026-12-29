import { bus } from '../core/events';
import type { EventMap } from '../core/events';
import type { CellOffset, ClearedRow } from '../types';
import { THEME } from '../theme';
import { viewport } from './viewport';

/**
 * Transient board juice: line-clear bursts, lock flashes, hard-drop trails, sparks, board shake.
 * Purely reactive: built from engine events, drawn over the board each frame, never touches Game.
 * Positions are in grid cells so effects scale with blockSize.
 */

const FLASH_MS = 200;
const TRAIL_MS = 260;
const BURST_MS = 480;
const MAX_SPARKS = 500;
const SPARK_GRAVITY = 0.00004; // cells/ms²

interface Flash { cells: CellOffset[]; glow: string; t0: number }
interface Trail { x: number; top: number; bottom: number; glow: string; t0: number }
interface Burst { y: number; t0: number }
interface Spark { x: number; y: number; vx: number; vy: number; age: number; ttl: number; color: string }
interface Shake { mag: number; t0: number; dur: number; vertical: boolean }

const rand = (min: number, max: number): number => min + Math.random() * (max - min);

export class Effects {
    private flashes: Flash[] = [];
    private trails: Trail[] = [];
    private bursts: Burst[] = [];
    private sparks: Spark[] = [];
    private shake: Shake | null = null;
    private last = performance.now();

    constructor(private shakeTarget: HTMLElement, private glitchTarget: HTMLElement) {
        bus.on('piece:locked', e => this.onLocked(e));
        bus.on('lines:cleared', ({ rows }) => this.onCleared(rows));
    }

    draw(ctx: CanvasRenderingContext2D, size: number, cols: number, now: number): void {
        const dt = Math.min(now - this.last, 50);
        this.last = now;

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        this.drawTrails(ctx, size, now);
        this.drawFlashes(ctx, size, now);
        this.drawBursts(ctx, size, cols, now);
        this.drawSparks(ctx, size, dt);
        ctx.restore();

        this.applyShake(now);
    }

    // ---- event handlers --------------------------------------------------

    private onLocked({ cells, glow, dropDistance, wasCorrupted }: EventMap['piece:locked']): void {
        const t0 = performance.now();
        this.flashes.push({ cells, glow, t0 });

        // Per column: the piece's top and bottom cell, for trails and landing dust.
        const columns = new Map<number, { top: number; bottom: number }>();
        for (const [x, y] of cells) {
            const c = columns.get(x);
            columns.set(x, c ? { top: Math.min(c.top, y), bottom: Math.max(c.bottom, y) } : { top: y, bottom: y });
        }

        const hard = dropDistance > 0;
        for (const [x, { top, bottom }] of columns) {
            if (hard) this.trails.push({ x, top: top - dropDistance, bottom: bottom + 1, glow, t0 });
            for (let i = 0; i < (hard ? 3 : 1); i++) {
                this.spark(x + rand(0, 1), bottom + 1, rand(-0.012, 0.012), rand(-0.012, -0.003), rand(220, 420), `rgb(${glow})`);
            }
        }
        if (hard) this.startShake(1.5 + Math.min(dropDistance, 18) * 0.15, 180, true);

        if (wasCorrupted) {
            for (const [x, y] of cells) {
                for (let i = 0; i < 4; i++) {
                    const color = Math.random() > 0.5 ? THEME.magenta : THEME.cyan;
                    this.spark(x + 0.5, y + 0.5, rand(-0.02, 0.02), rand(-0.02, 0.01), rand(200, 500), color);
                }
            }
        }
    }

    private onCleared(rows: ClearedRow[]): void {
        const t0 = performance.now();
        for (const { y, cells } of rows) {
            this.bursts.push({ y, t0 });
            cells.forEach((cell, x) => {
                for (let i = 0; i < 3; i++) {
                    this.spark(x + rand(0, 1), y + rand(0, 1), rand(-0.025, 0.025), rand(-0.022, 0.004), rand(380, 800), cell.color);
                }
            });
        }
        const n = rows.length;
        if (n >= 4) {
            this.startShake(9, 450, false);
            this.retrigger(this.glitchTarget, 'glitch-burst');
        } else {
            this.startShake(2 + n * 1.5, 260, false);
        }
    }

    // ---- drawing ---------------------------------------------------------

    private drawTrails(ctx: CanvasRenderingContext2D, size: number, now: number): void {
        this.trails = this.trails.filter(t => {
            const p = (now - t.t0) / TRAIL_MS;
            if (p >= 1) return false;
            const w = size * (1 - p * 0.7);
            const x = t.x * size + (size - w) / 2;
            const top = Math.max(0, t.top) * size;
            const bottom = t.bottom * size;
            const g = ctx.createLinearGradient(0, top, 0, bottom);
            g.addColorStop(0, `rgba(${t.glow},0)`);
            g.addColorStop(1, `rgba(${t.glow},${0.4 * (1 - p)})`);
            ctx.fillStyle = g;
            ctx.fillRect(x, top, w, bottom - top);
            return true;
        });
    }

    private drawFlashes(ctx: CanvasRenderingContext2D, size: number, now: number): void {
        this.flashes = this.flashes.filter(f => {
            const p = (now - f.t0) / FLASH_MS;
            if (p >= 1) return false;
            const a = (1 - p) * (1 - p);
            ctx.shadowColor = `rgba(${f.glow},${a})`;
            ctx.shadowBlur = 18;
            ctx.fillStyle = `rgba(255,255,255,${0.6 * a})`;
            for (const [x, y] of f.cells) ctx.fillRect(x * size + 1, y * size + 1, size - 2, size - 2);
            ctx.shadowBlur = 0;
            return true;
        });
    }

    /** Row flashes white, then collapses to a hairline while magenta/cyan ghosts tear apart sideways. */
    private drawBursts(ctx: CanvasRenderingContext2D, size: number, cols: number, now: number): void {
        const width = cols * size;
        this.bursts = this.bursts.filter(b => {
            const p = (now - b.t0) / BURST_MS;
            if (p >= 1) return false;
            const mid = (b.y + 0.5) * size;
            if (p < 0.18) {
                ctx.shadowColor = '#fff';
                ctx.shadowBlur = 24;
                ctx.fillStyle = 'rgba(255,255,255,0.95)';
                ctx.fillRect(0, b.y * size, width, size);
                ctx.shadowBlur = 0;
                return true;
            }
            const q = (p - 0.18) / 0.82;
            const h = Math.max(1, size * (1 - q) * (1 - q));
            const split = q * size * 1.6;
            const a = 1 - q;
            ctx.fillStyle = `rgba(${THEME.magentaRgb},${0.7 * a})`;
            ctx.fillRect(-split, mid - h / 2, width, h);
            ctx.fillStyle = `rgba(${THEME.cyanRgb},${0.7 * a})`;
            ctx.fillRect(split, mid - h / 2, width, h);
            ctx.fillStyle = `rgba(255,255,255,${a})`;
            ctx.fillRect(0, mid - h / 4, width, Math.max(1, h / 2));
            // a few torn slices along the row
            for (let i = 0; i < 3; i++) {
                if (Math.random() > a) continue;
                ctx.fillStyle = Math.random() > 0.5 ? `rgba(${THEME.magentaRgb},${a})` : `rgba(${THEME.cyanRgb},${a})`;
                ctx.fillRect(rand(-size, width), mid + rand(-size, size) * (1 - q), rand(size, size * 4), rand(1, 3));
            }
            return true;
        });
    }

    private drawSparks(ctx: CanvasRenderingContext2D, size: number, dt: number): void {
        const s = Math.max(1.5, size * 0.1);
        this.sparks = this.sparks.filter(p => {
            p.age += dt;
            if (p.age >= p.ttl) return false;
            p.vy += SPARK_GRAVITY * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            ctx.globalAlpha = 1 - p.age / p.ttl;
            ctx.fillStyle = p.color;
            ctx.fillRect(p.x * size - s / 2, p.y * size - s / 2, s, s);
            return true;
        });
        ctx.globalAlpha = 1;
    }

    // ---- helpers ---------------------------------------------------------

    private spark(x: number, y: number, vx: number, vy: number, ttl: number, color: string): void {
        if (this.sparks.length < MAX_SPARKS) this.sparks.push({ x, y, vx, vy, age: 0, ttl, color });
    }

    /** Bigger hits win; a small shake never cuts a big one short. */
    private startShake(mag: number, dur: number, vertical: boolean): void {
        const now = performance.now();
        const current = this.shake ? this.shake.mag * this.decay(now) : 0;
        if (mag >= current) this.shake = { mag, t0: now, dur, vertical };
    }

    private decay(now: number): number {
        if (!this.shake) return 0;
        const p = Math.min(1, (now - this.shake.t0) / this.shake.dur);
        return (1 - p) * (1 - p);
    }

    private applyShake(now: number): void {
        if (!this.shake) return;
        const k = this.decay(now);
        if (k <= 0) {
            this.shake = null;
            this.shakeTarget.style.translate = '';
            return;
        }
        const m = this.shake.mag * k * viewport.scale;
        const x = this.shake.vertical ? 0 : rand(-m, m);
        const y = this.shake.vertical ? m : rand(-m, m) * 0.6;
        this.shakeTarget.style.translate = `${x.toFixed(2)}px ${y.toFixed(2)}px`;
    }

    /** Restart a one-shot CSS animation class. */
    private retrigger(el: HTMLElement, cls: string): void {
        el.classList.remove(cls);
        void el.offsetWidth;
        el.classList.add(cls);
    }
}
