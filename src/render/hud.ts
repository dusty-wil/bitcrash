import { bus } from '../core/events';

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

export interface HudActions {
    onStart: () => void;
}

/** DOM side panels and overlays. Purely reactive: listens to events, never reads game internals. */
export function bindHud({ onStart }: HudActions): void {
    const score = byId('score');
    const level = byId('level');
    const lines = byId('lines');
    const startOverlay = byId('start-overlay');
    const gameoverOverlay = byId('gameover-overlay');
    const pauseOverlay = byId('pause-overlay');
    const finalScore = byId('final-score');

    bus.on('stats:changed', ({ stats }) => {
        // Pulse on line clears only; soft-drop points tick the score too often to flash every time.
        if (stats.lines > Number(lines.textContent)) {
            retrigger(score, 'bump');
            retrigger(lines, 'bump');
        }
        score.textContent = String(stats.score);
        level.textContent = String(stats.level);
        lines.textContent = String(stats.lines);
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
        finalScore.textContent = `Score: ${stats.score}`;
        gameoverOverlay.classList.remove('hidden');
    });

    byId('start-btn').addEventListener('click', onStart);
    byId('restart-btn').addEventListener('click', onStart);
}
