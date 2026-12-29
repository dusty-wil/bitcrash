import { describe, expect, it } from 'vitest';
import { DEFAULT_PIECES } from '../data/pieces';
import { DEFAULT_RULES } from '../data/rules';
import { fitIssues, piecesIssues, rulesIssues } from './schema';

const messages = (issues: { path: (string | number)[]; message: string }[]) => issues.map(i => `${i.path.join('.')}: ${i.message}`);

describe('rules.js shape', () => {
    it('accepts the defaults', () => {
        expect(rulesIssues(DEFAULT_RULES)).toEqual([]);
    });

    it.each([
        ['NaN gravity', { corruptGravityMs: NaN }, 'corruptGravityMs: expected a finite number, got NaN'],
        ['string cols', { cols: '10' }, 'cols: expected a finite number, got "10"'],
        ['fractional rows', { rows: 20.5 }, 'rows: expected an integer, got 20.5'],
        ['zero blockSize', { blockSize: 0 }, 'blockSize: must be between 8 and 80, got 0'],
        ['sub-frame gravity', { baseGravityMs: 1 }, 'baseGravityMs: must be between 16 and 3600000, got 1'],
        ['chance over 1', { corruptChance: 2 }, 'corruptChance: must be between 0 and 1, got 2'],
        ['empty linePoints', { linePoints: [] }, 'linePoints: expected an array of 1 to 64 numbers, got array'],
        ['negative linePoint', { linePoints: [0, -100] }, 'linePoints.1: must be between 0 and 1.7976931348623157e+308, got -100'],
        ['typo key', { corruptchance: 0.5 }, 'corruptchance: unknown rule'],
    ])('rejects %s', (_label, patch, expected) => {
        expect(messages(rulesIssues({ ...DEFAULT_RULES, ...patch }))).toContain(expected);
    });

    it('allows huge but finite scoring values (the goal is huge numbers)', () => {
        expect(rulesIssues({ ...DEFAULT_RULES, linePoints: [0, 1e300] })).toEqual([]);
    });

    it('reports a missing rule', () => {
        const { ghostAlpha: _omit, ...rest } = DEFAULT_RULES;
        expect(messages(rulesIssues(rest))).toContain('ghostAlpha: missing');
    });
});

describe('pieces.js shape', () => {
    const piece = { name: 'X', color: '#ffffff', glow: '255,255,255', cells: [[0, 0]] };

    it('accepts the defaults', () => {
        expect(piecesIssues(DEFAULT_PIECES)).toEqual([]);
    });

    it('accepts an empty catalog (game ends cleanly; a design hook, not a crash)', () => {
        expect(piecesIssues([])).toEqual([]);
    });

    it('rejects a piece with no cells: the one that froze the tab', () => {
        expect(messages(piecesIssues([{ ...piece, cells: [] }]))).toContain('0.cells: expected 1 to 32 cells, got array of 0');
    });

    it.each([
        ['negative coord', { cells: [[-1, 0]] }, '0.cells.0: expected [x, y] with integers 0-15, got [-1,0]'],
        ['coord too large', { cells: [[0, 16]] }, '0.cells.0: expected [x, y] with integers 0-15, got [0,16]'],
        ['fractional coord', { cells: [[0.5, 0]] }, '0.cells.0: expected [x, y] with integers 0-15, got [0.5,0]'],
        ['duplicate cell', { cells: [[0, 0], [0, 0]] }, '0.cells.1: duplicate cell [0,0]'],
        ['bad color', { color: 'red' }, '0.color: expected a hex color like "#00ffff", got "red"'],
        ['bad glow', { glow: '300,0,0' }, '0.glow: expected "r,g,b" with values 0-255, got "300,0,0"'],
        ['empty name', { name: '' }, '0.name: expected a name of 1 to 8 characters, got ""'],
        ['unknown field', { spin: true }, '0.spin: unknown field'],
    ])('rejects %s', (_label, patch, expected) => {
        expect(messages(piecesIssues([{ ...piece, ...patch }]))).toContain(expected);
    });

    it.each([
        ['spaced line `[]  []  []  []`', [[0, 0], [2, 0], [4, 0], [6, 0]]],
        ['domino `[][]`', [[0, 0], [1, 0]]],
        ['single `[]`', [[0, 0]]],
        ['wide gapped `[][]  [][][]    [][]`', [[0, 0], [1, 0], [3, 0], [4, 0], [5, 0], [8, 0], [9, 0]]],
        ['disconnected diagonal', [[0, 0], [3, 3], [15, 15]]],
    ])('accepts weird shapes: %s', (_label, cells) => {
        expect(piecesIssues([{ ...piece, cells }])).toEqual([]);
    });

    it('rejects duplicate names', () => {
        expect(messages(piecesIssues([piece, { ...piece }]))).toContain('1.name: duplicate name "X" (also [0])');
    });

    it('rejects a non-array', () => {
        expect(piecesIssues({})).toHaveLength(1);
    });
});

describe('fit warnings (legal, but flagged)', () => {
    const wide = { name: 'WIDE', color: '#ffffff', glow: '255,255,255', cells: Array.from({ length: 12 }, (_, x) => [x, 0] as [number, number]) };

    it('the defaults all fit', () => {
        expect(fitIssues(DEFAULT_PIECES, DEFAULT_RULES)).toEqual([]);
    });

    it('flags a piece wider than the board, by name and size', () => {
        expect(messages(fitIssues([...DEFAULT_PIECES, wide], DEFAULT_RULES))).toEqual(['7: "WIDE" is 12 wide, board is 10: it will never spawn']);
    });

    it('a 10-wide gapped piece fits a 10-wide board', () => {
        const gapped = { ...wide, cells: [[0, 0], [1, 0], [3, 0], [4, 0], [5, 0], [8, 0], [9, 0]] as [number, number][] };
        expect(fitIssues([gapped], DEFAULT_RULES)).toEqual([]);
    });

    it('shrinking the board can flag pieces that used to fit', () => {
        expect(fitIssues(DEFAULT_PIECES, { ...DEFAULT_RULES, cols: 4 })).toEqual([]);
        expect(messages(fitIssues(DEFAULT_PIECES, { ...DEFAULT_RULES, cols: 3 }))).toEqual(['0: "I" is 4 wide, board is 3: it will never spawn']);
    });

    it('says so when nothing can spawn', () => {
        expect(messages(fitIssues([wide], DEFAULT_RULES))).toContain(': no piece fits the board: the next spawn ends the run');
    });
});
