import { bus } from '../core/events';
import type { Stats } from '../types';
import { formatExact, formatNumber } from './format';

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`#${id} missing from index.html`);
    return el as T;
}

/** Restart a one-shot CSS animation class. */
function retrigger(el: HTMLElement, cls: string): void {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
}

/**
 * Show a number in a fixed-width box: compact text, every digit on hover, and if it still
 * doesn't fit (a narrow window, a long exponent), shrink the font until it does.
 */
function setNumber(el: HTMLElement, n: number): void {
    const text = formatNumber(n);
    if (el.textContent === text) return;
    el.textContent = text;
    el.title = formatExact(n);
    el.style.setProperty('--fit', '1');
    const avail = el.clientWidth;
    if (avail > 0 && el.scrollWidth > avail) el.style.setProperty('--fit', (avail / el.scrollWidth).toFixed(3));
}

export interface HudActions {
    /** Start, or resume a restored run. */
    onStart: () => void;
    /** Always a fresh run (New on the start screen, Restart after game over). */
    onNew: () => void;
}

/** DOM side panels and overlays. Purely reactive: listens to events, never reads game internals. */
export function bindHud({ onStart, onNew }: HudActions): void {
    const score = byId('score');
    const level = byId('level');
    const lines = byId('lines');
    const startOverlay = byId('start-overlay');
    const gameoverOverlay = byId('gameover-overlay');
    const pauseOverlay = byId('pause-overlay');
    const finalScore = byId('final-score');

    let shown: Stats = { score: 0, lines: 0, level: 1 };
    const render = (stats: Stats) => {
        setNumber(score, stats.score);
        setNumber(level, stats.level);
        setNumber(lines, stats.lines);
    };

    bus.on('stats:changed', ({ stats }) => {
        // Pulse on line clears only; soft-drop points tick the score too often to flash every time.
        if (stats.lines > shown.lines) {
            retrigger(score, 'bump');
            retrigger(lines, 'bump');
        }
        shown = { ...stats };
        render(stats);
    });

    // The design scales with the window, so re-fit when it changes.
    window.addEventListener('resize', () => {
        [score, level, lines].forEach(el => (el.textContent = ''));
        render(shown);
    });

    bus.on('level:changed', () => retrigger(level, 'surge'));

    bus.on('game:status', ({ status }) => {
        pauseOverlay.classList.toggle('hidden', status !== 'paused');
        if (status === 'running') {
            startOverlay.classList.add('hidden');
            gameoverOverlay.classList.add('hidden');
        }
    });

    bus.on('game:over', ({ stats }) => {
        finalScore.textContent = `Score: ${formatNumber(stats.score)}`;
        finalScore.title = formatExact(stats.score);
        gameoverOverlay.classList.remove('hidden');
    });

    byId('start-btn').addEventListener('click', onStart);
    byId('restart-btn').addEventListener('click', onNew);
    byId('new-btn').addEventListener('click', onNew);
}
