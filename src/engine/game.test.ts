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
