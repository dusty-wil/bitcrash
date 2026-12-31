import type { ActivePiece, CellOffset, GameStatus, PieceDef, Rules, Stats } from '../types';
import { bus } from '../core/events';
import { memory } from '../core/memory';
import { Grid } from './grid';
import { isRunSnapshot, type RunSnapshot } from './run-snapshot';
import { cellBounds } from '../core/geometry';
import { corruptedCellPosition, createPiece, randomDef, tryRotate } from './piece';
import { gravityMsForLevel, levelForLines, pointsForLines } from './scoring';

/** Gravity can't run faster than this, whatever the rules say. About one frame. */
export const MIN_GRAVITY_MS = 16;
/** Most rows gravity may move in one update, so a tiny interval can't spin the frame loop. */
export const MAX_STEPS_PER_UPDATE = 64;

/**
 * Game lifecycle and rules of play. Owns the runtime state (grid, active piece, stats)
 * and reads hackable state (rules, pieces) live from memory on every use.
 * Has no DOM access: it emits events and the HUD/renderers react.
 */
export class Game {
    grid: Grid;
    active: ActivePiece | null = null;
    next: ActivePiece | null = null;
    stats: Stats = { score: 0, lines: 0, level: 1 };
    status: GameStatus = 'idle';

    private gravityAccumMs = 0;
    private restored = false;

    constructor() {
        const { cols, rows } = this.rules;
        this.grid = new Grid(cols, rows);
    }

    private get rules(): Rules {
        return memory.read('rules.js');
    }

    private get catalog(): PieceDef[] {
        return memory.read('pieces.js');
    }

    // ---- lifecycle -------------------------------------------------------

    start(): void {
        this.restored = false;
        const { cols, rows } = this.rules;
        this.grid = new Grid(cols, rows);
        this.stats = { score: 0, lines: 0, level: 1 };
        this.active = null;
        this.next = null;
        this.gravityAccumMs = 0;
        this.setStatus('running');
        bus.emit('stats:changed', { stats: this.stats });
        this.spawn();
    }

    /** True after `restore`, until the player resumes or starts a new game. */
    get resumable(): boolean {
        return this.status === 'idle' && this.restored;
    }

    /** The run in progress, for saving. Null when there's nothing worth resuming. */
    snapshot(): RunSnapshot | null {
        if (this.status !== 'running' && this.status !== 'paused') return null;
        return structuredClone({
            v: 1,
            cols: this.grid.cols,
            rows: this.grid.rows,
            cells: this.grid.cells,
            active: this.active,
            next: this.next,
            stats: this.stats,
        });
    }

    /**
     * Load a saved run. It comes back idle: nothing falls until `resume()`. Returns false
     * (and changes nothing) if the save doesn't look like a run.
     */
    restore(snap: unknown): boolean {
        if (!isRunSnapshot(snap)) return false;
        this.grid = new Grid(snap.cols, snap.rows, snap.cells);
        this.grid.version++;
        this.active = structuredClone(snap.active);
        this.next = structuredClone(snap.next);
        this.stats = { ...snap.stats };
        this.gravityAccumMs = 0;
        this.status = 'idle';
        this.restored = true;
        bus.emit('stats:changed', { stats: this.stats });
        return true;
    }

    /** Continue a restored run. */
    resume(): void {
        if (!this.resumable) return;
        this.restored = false;
        this.setStatus('running');
        // A run saved between pieces has nothing falling yet.
        if (!this.active) this.spawn();
    }

    togglePause(): void {
        if (this.status === 'running') this.setStatus('paused');
        else if (this.status === 'paused') this.setStatus('running');
    }

    get isRunning(): boolean {
        return this.status === 'running';
    }

    /** Advance gravity. Called every animation frame with elapsed ms. */
    update(dtMs: number): void {
        if (!this.isRunning || !this.active) return;
        this.gravityAccumMs += dtMs;
        let steps = 0;
        // Re-read the interval each step: locking a glitched piece changes it mid-update.
        for (let interval = this.safeGravityMs(); this.gravityAccumMs >= interval && this.isRunning; interval = this.safeGravityMs()) {
            if (++steps > MAX_STEPS_PER_UPDATE) {
                this.gravityAccumMs = 0;
                break;
            }
            this.gravityAccumMs -= interval;
            this.stepDown();
        }
    }

    /** Current ms-per-row. A glitched piece falls slowly: that slowness is the player's terminal time budget. */
    gravityMs(): number {
        const rules = this.rules;
        if (this.active && this.active.corrupted >= 0) return rules.corruptGravityMs;
        return gravityMsForLevel(rules, this.stats.level);
    }

    /** gravityMs() with a floor and a NaN guard. Validation should make this redundant; it's the backstop. */
    private safeGravityMs(): number {
        const ms = this.gravityMs();
        return Number.isFinite(ms) ? Math.max(MIN_GRAVITY_MS, ms) : MIN_GRAVITY_MS;
    }

    // ---- player actions --------------------------------------------------

    move(dx: number): void {
        const p = this.active;
        if (!this.isRunning || !p) return;
        if (this.grid.fits(p.cells, p.x + dx, p.y)) p.x += dx;
    }

    rotate(): void {
        if (!this.isRunning || !this.active) return;
        tryRotate(this.active, this.grid);
    }

    softDrop(): void {
        const p = this.active;
        if (!this.isRunning || !p) return;
        if (this.grid.fits(p.cells, p.x, p.y + 1)) {
            p.y++;
            this.addScore(this.rules.softDropPoints);
            this.gravityAccumMs = 0;
        }
    }

    hardDrop(): void {
        const p = this.active;
        if (!this.isRunning || !p) return;
        const distance = this.grid.dropY(p) - p.y;
        this.addScore(distance * this.rules.hardDropPoints);
        p.y += distance;
        this.lockActive(distance);
    }

    // ---- queries ---------------------------------------------------------

    /** Is (x, y) the live glitched cell of the falling piece? Locked (spent) glitches don't count. */
    isLiveGlitchAt(x: number, y: number): boolean {
        if (!this.isRunning || !this.active) return false;
        const pos = corruptedCellPosition(this.active);
        return pos !== null && pos[0] === x && pos[1] === y;
    }

    ghostY(): number | null {
        return this.active ? this.grid.dropY(this.active) : null;
    }

    // ---- internals -------------------------------------------------------

    private stepDown(): void {
        const p = this.active;
        if (!p) return;
        if (this.grid.fits(p.cells, p.x, p.y + 1)) p.y++;
        else this.lockActive();
    }

    private lockActive(dropDistance = 0): void {
        const p = this.active;
        if (!p) return;
        const wasCorrupted = p.corrupted >= 0;
        const cells = p.cells.map(([cx, cy]): CellOffset => [cx + p.x, cy + p.y]);
        this.grid.lock(p);
        this.active = null;

        const cleared = this.grid.clearFullRows();
        if (cleared.length > 0) {
            this.applyClear(cleared.length);
            bus.emit('lines:cleared', { rows: cleared });
        }

        bus.emit('piece:locked', { wasCorrupted, linesCleared: cleared.length, cells, color: p.color, glow: p.glow, dropDistance });
        this.spawn();
    }

    private applyClear(cleared: number): void {
        const rules = this.rules;
        const prevLevel = this.stats.level;
        this.stats.lines += cleared;
        this.stats.score += pointsForLines(rules, cleared, this.stats.level);
        this.stats.level = levelForLines(rules, this.stats.lines);
        bus.emit('stats:changed', { stats: this.stats });
        if (this.stats.level !== prevLevel) bus.emit('level:changed', { level: this.stats.level });
    }

    private spawn(): void {
        const piece = this.next ?? this.roll();
        this.next = this.roll();
        this.gravityAccumMs = 0;

        if (piece) {
            // Center on the board actually in play (rules.cols may have changed since the game started).
            piece.x = Math.floor((this.grid.cols - cellBounds(piece.cells).width) / 2);
            piece.y = 0;
        }
        if (!piece || !this.grid.fits(piece.cells, piece.x, piece.y)) {
            this.gameOver();
            return;
        }
        this.active = piece;
        bus.emit('piece:spawned', { name: piece.name, corrupted: piece.corrupted >= 0 });
    }

    private roll(): ActivePiece | null {
        const { cols, rows } = this.grid;
        const def = randomDef(this.catalog, cols, rows);
        return def ? createPiece(def, this.rules.corruptChance, cols) : null;
    }

    private addScore(points: number): void {
        if (points === 0) return;
        this.stats.score += points;
        bus.emit('stats:changed', { stats: this.stats });
    }

    private gameOver(): void {
        this.active = null;
        this.setStatus('over');
        bus.emit('game:over', { stats: { ...this.stats } });
    }

    private setStatus(status: GameStatus): void {
        this.status = status;
        bus.emit('game:status', { status });
    }
}
