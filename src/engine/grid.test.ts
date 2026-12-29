import { describe, expect, it } from 'vitest';
import type { ActivePiece } from '../types';
import { Grid } from './grid';

const piece = (cells: ActivePiece['cells'], y = 0): ActivePiece => ({ name: 'T', color: '#fff', glow: '255,255,255', cells, x: 3, y, corrupted: -1 });

describe('Grid safety', () => {
    it('an empty piece never fits, so dropY cannot loop forever', () => {
        const g = new Grid(10, 20);
        expect(g.fits([], 0, 0)).toBe(false);
        expect(g.dropY(piece([]))).toBe(0);
    });

    it('dropY lands a piece on the floor', () => {
        const g = new Grid(10, 20);
        expect(g.dropY(piece([[0, 0], [1, 0]]))).toBe(19);
    });
});
