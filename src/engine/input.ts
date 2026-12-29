import type { Game } from './game';

export interface InputOptions {
    /** While true, gameplay keys are ignored (the terminal has the keyboard). */
    isCaptured: () => boolean;
}

/** Keyboard → game actions. The only place key bindings live. */
export function bindInput(game: Game, { isCaptured }: InputOptions): () => void {
    const onKey = (e: KeyboardEvent): void => {
        if (isCaptured()) return;
        if (game.status !== 'running' && game.status !== 'paused') return;

        if (e.key === 'p' || e.key === 'P') {
            game.togglePause();
            return;
        }
        if (game.status !== 'running') return;

        switch (e.key) {
            case 'ArrowLeft':
                game.move(-1);
                break;
            case 'ArrowRight':
                game.move(1);
                break;
            case 'ArrowDown':
                e.preventDefault();
                game.softDrop();
                break;
            case 'ArrowUp':
                e.preventDefault();
                game.rotate();
                break;
            case ' ':
                e.preventDefault();
                game.hardDrop();
                break;
        }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
}
