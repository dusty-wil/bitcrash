import { describe, expect, it } from 'vitest';
import { DEFAULT_PIECES } from '../data/pieces';
import { DEFAULT_RULES } from '../data/rules';
import { applyOp, diff, PatchError, type Op } from './diff';

const patch = (root: unknown, ops: Op[]) => ops.reduce((r, op) => applyOp(r, op).root, structuredClone(root));

describe('diff', () => {
    it('no change, no ops', () => {
        expect(diff(DEFAULT_RULES, structuredClone(DEFAULT_RULES))).toEqual([]);
    });

    it('one rule changed is one set at its path', () => {
        expect(diff(DEFAULT_RULES, { ...DEFAULT_RULES, corruptGravityMs: 9000 })).toEqual([{ op: 'set', path: ['corruptGravityMs'], value: 9000 }]);
    });

    it('recoloring a piece is one set on its color', () => {
        const after = structuredClone(DEFAULT_PIECES);
        after[2]!.color = '#123456';
        expect(diff(DEFAULT_PIECES, after)).toEqual([{ op: 'set', path: [2, 'color'], value: '#123456' }]);
    });

    it('removing a piece from the middle is one delete, not a cascade', () => {
        const after = DEFAULT_PIECES.filter((_, i) => i !== 3);
        expect(diff(DEFAULT_PIECES, after)).toEqual([{ op: 'delete', path: [3] }]);
    });

    it('adding a piece in the middle is one insert', () => {
        const x = { name: 'X', color: '#ffffff', glow: '255,255,255', cells: [[0, 0]] };
        const after = [...DEFAULT_PIECES.slice(0, 2), x, ...DEFAULT_PIECES.slice(2)];
        expect(diff(DEFAULT_PIECES, after)).toEqual([{ op: 'insert', path: [2], value: x }]);
    });

    it('a removed key is a delete, an added key a set', () => {
        expect(diff({ a: 1, b: 2 }, { a: 1, c: 3 })).toEqual([
            { op: 'set', path: ['c'], value: 3 },
            { op: 'delete', path: ['b'] },
        ]);
    });

    it.each([
        ['shrink and change', [1, 2, 3, 4, 5], [1, 9, 5]],
        ['grow and change', [1, 2, 3], [7, 8, 9, 10, 11]],
        ['to empty', [1, 2, 3], []],
        ['from empty', [], [4, 5]],
        ['nested', [{ a: [1, 2] }, { a: [3] }], [{ a: [1] }, { a: [3, 4] }, { b: 1 }]],
        ['type change', { a: [1] }, { a: { b: 1 } }],
    ])('round-trips: %s', (_label, before, after) => {
        expect(patch(before, diff(before, after))).toEqual(after);
    });

    it('round-trips every default file through a messy edit', () => {
        const pieces = structuredClone(DEFAULT_PIECES);
        pieces.splice(1, 2);
        pieces[0]!.cells.push([3, 1]);
        pieces.push({ name: 'Q', color: '#000000', glow: '0,0,0', cells: [[0, 0], [5, 5]] });
        expect(patch(DEFAULT_PIECES, diff(DEFAULT_PIECES, pieces))).toEqual(pieces);
    });
});

describe('applyOp', () => {
    it('refuses out-of-range array indices', () => {
        expect(() => applyOp([1, 2], { op: 'delete', path: [5] })).toThrow(PatchError);
        expect(() => applyOp([1, 2], { op: 'insert', path: [3], value: 0 })).toThrow(PatchError);
    });

    it('refuses paths through missing parents', () => {
        expect(() => applyOp({ a: 1 }, { op: 'set', path: ['x', 'y'], value: 1 })).toThrow(PatchError);
    });

    it('returns the replaced value', () => {
        expect(applyOp({ a: 1 }, { op: 'set', path: ['a'], value: 2 }).before).toBe(1);
        expect(applyOp([1, 2, 3], { op: 'delete', path: [1] }).before).toBe(2);
    });
});
