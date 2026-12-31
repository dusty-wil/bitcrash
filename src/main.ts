import './styles/main.scss';

import { byId } from './lib/dom';
import { bus } from './core/events';
import { memory } from './core/memory';
import { Persistence } from './core/persistence';
import { Daemon } from './daemon/daemon';
import { loadProfile } from './core/profile';
import { DEFAULT_PIECES } from './data/pieces';
import { DEFAULT_RULES } from './data/rules';
import { Game } from './engine/game';
import { bindInput } from './engine/input';
import { BoardRenderer } from './render/board-renderer';
import { Effects } from './render/effects';
import { bindViewport } from './render/viewport';
import { NextRenderer } from './render/next-renderer';
import { bindHud } from './render/hud';
import { Backdrop } from './render/backdrop';
import { bindDaemonReadout } from './render/daemon-readout';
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
const backdrop = new Backdrop(byId<HTMLCanvasElement>('backdrop-sky'), byId<HTMLCanvasElement>('backdrop-floor'), () => document.querySelector('.game-wrapper'));

// Saves load before anything reads memory: the board size comes from rules.js.
const terminal = new Terminal();
let game: Game;
// The daemon exists before the save loads: if loading finds the save was edited, it must hear it.
const daemon = new Daemon({ memory, handle: () => session.user });
const persistence = new Persistence({
    sections: { daemon: { get: () => daemon.snapshot(), set: saved => daemon.restore(saved) } },
    memory,
    run: { snapshot: () => game.snapshot(), restore: s => game.restore(s) },
    history: { get: () => terminal.getHistory(), set: lines => terminal.setHistory(lines) },
    profileId: () => loadProfile()?.id ?? '',
});
const machine = persistence.loadMachine();
if (import.meta.env.DEV && machine && (machine.tampered.length || machine.rejected.length)) {
    console.warn('[bitcrash] save edited outside the game:', machine);
}

game = new Game();
persistence.loadRun();
persistence.bind();
// Page closing or hidden: save both tiers now rather than trust a debounce.
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && persistence.flush());
window.addEventListener('pagehide', () => persistence.flush());
if (import.meta.env.DEV) {
    bus.on('persistence:paused', ({ reason }) => console.warn(`[bitcrash] saving stopped for this page (${reason}): reload to pick up the current save.`));
}
const effects = new Effects(document.querySelector('.board-container') as HTMLElement, document.querySelector('.game-wrapper') as HTMLElement);
const board = new BoardRenderer(byId<HTMLCanvasElement>('game-canvas'), game, effects);
const next = new NextRenderer(byId<HTMLCanvasElement>('next-canvas'), game);

// Start resumes a restored run if there is one; New (and Restart) always begin fresh.
bindHud({ onStart: () => (game.resumable ? game.resume() : game.start()), onNew: () => game.start() });
// A restored run announced its stats before the HUD existed; show them now.
bus.emit('stats:changed', { stats: game.stats });

// The start screen is a login. The handle becomes the player's shell user (dusty@bitcra.sh).
const startOverlay = byId<HTMLElement>('start-overlay');
const startBtn = byId<HTMLButtonElement>('start-btn');
const transmission = new Transmission(byId<HTMLElement>('start-transmission'));
void runIntro(transmission, startBtn, {
    onLogin: handle => session.login(handle),
    resume: game.resumable ? { ...game.stats } : null,
    newBtn: byId<HTMLButtonElement>('new-btn'),
});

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
    backdrop.render(now);
    requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
    // Dev-only handle for poking at state from the browser console.
    Object.assign(window, { bitcrash: { game, memory, terminal, bus, board, transmission, session, persistence, backdrop, daemon } });
    bindDaemonReadout(daemon);
}
