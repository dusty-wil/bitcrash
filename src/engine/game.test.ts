import { beforeAll, describe, expect, it } from 'vitest';
import { memory, SYS } from '../core/memory';
import { DEFAULT_PIECES } from '../data/pieces';
import { DEFAULT_RULES } from '../data/rules';
import { Game, MAX_STEPS_PER_UPDATE } from './game';

beforeAll(() => {
    memory.define('rules.js', { ...DEFAULT_RULES, corruptChance: 0 });
    memory.define('pieces.js', DEFAULT_PIECES);
});

describe('Game gravity safety', () => {
    it('a huge frame delta moves at most MAX_STEPS_PER_UPDATE rows', () => {
        memory.write('rules.js', ['rows'], 60, SYS);
        const game = new Game();
        game.start();
        game.update(1e9);
        expect(game.status).toBe('running');
        // Each step either moves the piece down a row or locks it; either way the update returned.
        expect(game.active?.y ?? 0).toBeLessThanOrEqual(MAX_STEPS_PER_UPDATE);
    });

    it('an empty catalog ends the game instead of crashing', () => {
        memory.replace('pieces.js', [], SYS);
        const game = new Game();
        game.start();
        expect(game.status).toBe('over');
        memory.replace('pieces.js', DEFAULT_PIECES, SYS);
    });
});

describe('weird shapes', () => {
    const wide = { name: 'WIDE', color: '#ffffff', glow: '255,255,255', cells: Array.from({ length: 12 }, (_, x) => [x, 0] as [number, number]) };
    const gapped = { name: 'GAP', color: '#ffffff', glow: '255,255,255', cells: [[0, 0], [1, 0], [3, 0], [4, 0], [5, 0], [8, 0], [9, 0]] as [number, number][] };

    it('a gapped 10-wide piece spawns on a 10-wide board and keeps its gaps', () => {
        memory.write('rules.js', ['rows'], 20, SYS);
        memory.replace('pieces.js', [gapped], SYS);
        const game = new Game();
        game.start();
        expect(game.status).toBe('running');
        expect(game.active?.x).toBe(0);
        expect(game.active?.cells).toEqual(gapped.cells);
    });

    it('a piece too big for the board is never chosen', () => {
        memory.replace('pieces.js', [wide, DEFAULT_PIECES[1]!], SYS);
        const game = new Game();
        game.start();
        for (let i = 0; i < 30 && game.status === 'running'; i++) {
            expect(game.active?.name).toBe('O');
            game.hardDrop();
        }
    });

    it('if nothing fits, the run ends instead of crashing', () => {
        memory.replace('pieces.js', [wide], SYS);
        const game = new Game();
        game.start();
        expect(game.status).toBe('over');
        memory.replace('pieces.js', DEFAULT_PIECES, SYS);
    });
});
