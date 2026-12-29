import './styles/main.scss';

import { bus } from './core/events';
import { memory } from './core/memory';
import { DEFAULT_PIECES } from './data/pieces';
import { DEFAULT_RULES } from './data/rules';
import { Game } from './engine/game';
import { bindInput } from './engine/input';
import { BoardRenderer } from './render/board-renderer';
import { Effects } from './render/effects';
import { bindViewport } from './render/viewport';
import { NextRenderer } from './render/next-renderer';
import { bindHud } from './render/hud';
import { runIntro } from './render/intro';
import { Transmission } from './render/transmission';
import { session } from './terminal/session';
import { Terminal } from './terminal/terminal';

/**
 * Composition root. The only file that knows every module exists.
 * Seeds memory, builds the pieces, wires them together, runs the frame loop.
 */

memory.define('pieces.js', DEFAULT_PIECES);
memory.define('rules.js', DEFAULT_RULES);

bindViewport();

const game = new Game();
const terminal = new Terminal();
const effects = new Effects(document.querySelector('.board-container') as HTMLElement, document.querySelector('.game-wrapper') as HTMLElement);
const board = new BoardRenderer(document.getElementById('game-canvas') as HTMLCanvasElement, game, effects);
const next = new NextRenderer(document.getElementById('next-canvas') as HTMLCanvasElement, game);

bindHud({ onStart: () => game.start() });

// The start screen is a login. The handle becomes the player's shell user (dusty@bitcra.sh).
const startOverlay = document.getElementById('start-overlay') as HTMLElement;
const startBtn = document.getElementById('start-btn') as HTMLButtonElement;
const transmission = new Transmission(document.getElementById('start-transmission') as HTMLElement);
void runIntro(transmission, startBtn, { onLogin: handle => session.login(handle) });

// While the start screen is up: any key or click hurries the typing; Enter starts once it's ready.
const onStartScreen = () => !startOverlay.classList.contains('hidden');
document.addEventListener('keydown', e => {
    if (!onStartScreen()) return;
    if (e.key === 'Enter' && startBtn.classList.contains('ready')) {
        e.preventDefault();
        startBtn.click();
    } else {
        transmission.skip();
    }
});
startOverlay.addEventListener('mousedown', () => transmission.skip());
bus.on('game:status', ({ status }) => status === 'running' && transmission.cancel());
bindInput(game, { isCaptured: () => terminal.isOpen });

// Clicking the live glitched cell jacks into the terminal.
board.canvas.addEventListener('click', e => {
    if (terminal.isOpen) return;
    const [x, y] = board.cellAt(e);
    if (game.isLiveGlitchAt(x, y)) terminal.open();
});

// The connection only lasts as long as the glitched piece is falling.
bus.on('piece:locked', ({ wasCorrupted }) => {
    if (wasCorrupted) terminal.sever('piece-locked');
});
bus.on('game:over', () => terminal.sever('game-over'));

// One frame loop drives gravity and drawing.
let last = performance.now();
function frame(now: number): void {
    const dt = Math.min(now - last, 250); // clamp so a backgrounded tab doesn't drop a piece 50 rows
    last = now;
    game.update(dt);
    board.render(now);
    next.render();
    requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
    // Dev-only handle for poking at state from the browser console.
    Object.assign(window, { bitcrash: { game, memory, terminal, bus, board, transmission, session } });
}
