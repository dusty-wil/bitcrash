import { describe, expect, it } from 'vitest';
import { deepEqual, deepFreeze, frozenClone } from './data';
import { isInt, isPrimitive, isRecord, isString } from './guards';
import { fnv1a } from './hash';
import { formatJs } from './js-format';
import { decodeJson, encodeJson } from './json';
import { pick, rand, randomId, randomInt, seededRandom } from './random';
import { loginTime, lsTime } from './unix-time';

describe('guards', () => {
    it('isRecord: plain objects only', () => {
        expect([{}, { a: 1 }].every(isRecord)).toBe(true);
        expect([null, [], 'x', 1, undefined].some(isRecord)).toBe(false);
    });
    it('isInt with bounds', () => {
        expect(isInt(3, 0, 5)).toBe(true);
        expect(isInt(3.5)).toBe(false);
        expect(isInt(9, 0, 5)).toBe(false);
        expect(isInt('3')).toBe(false);
    });
    it('isString with a length cap', () => {
        expect(isString('abc', 3)).toBe(true);
        expect(isString('abcd', 3)).toBe(false);
        expect(isString(3)).toBe(false);
    });
    it('isPrimitive', () => {
        expect([null, true, 0, ''].every(isPrimitive)).toBe(true);
        expect([undefined, {}, [], () => 0].some(isPrimitive)).toBe(false);
    });
});

describe('data', () => {
    it('deepEqual', () => {
        expect(deepEqual({ a: [1, { b: NaN }] }, { a: [1, { b: NaN }] })).toBe(true);
        expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
        expect(deepEqual([1, 2], [2, 1])).toBe(false);
    });
    it('deepFreeze freezes every level; frozenClone leaves the original alone', () => {
        const original = { a: { b: [1] } };
        const copy = frozenClone(original);
        expect(Object.isFrozen(copy.a.b)).toBe(true);
        expect(Object.isFrozen(original)).toBe(false);
        expect(Object.isFrozen(deepFreeze(original).a)).toBe(true);
        expect(frozenClone(undefined)).toBeUndefined();
    });
});

describe('json', () => {
    it('keeps Infinity and NaN (plain JSON would turn the best scores into null)', () => {
        const v = decodeJson(encodeJson({ score: Infinity, low: -Infinity, broke: NaN, ok: 1e300, list: [Infinity] })) as Record<string, unknown>;
        expect(v).toEqual({ score: Infinity, low: -Infinity, broke: NaN, ok: 1e300, list: [Infinity] });
    });
    it('is plain JSON otherwise', () => {
        expect(encodeJson({ a: [1, 'x', null] })).toBe('{"a":[1,"x",null]}');
    });
});

describe('hash', () => {
    it('fnv1a is stable, 8 hex digits, and sensitive to one character', () => {
        expect(fnv1a('')).toBe('811c9dc5');
        expect(fnv1a('a')).toBe('e40c292c');
        expect(fnv1a('score:100')).not.toBe(fnv1a('score:101'));
    });
});

describe('random', () => {
    it('stays in range', () => {
        for (let i = 0; i < 200; i++) {
            const r = rand(2, 3);
            expect(r >= 2 && r < 3).toBe(true);
            expect(randomInt(4)).toBeLessThan(4);
        }
    });
    it('pick', () => {
        expect(pick([])).toBeUndefined();
        expect(['a', 'b']).toContain(pick(['a', 'b']));
    });
    it('seededRandom repeats for a seed and differs across seeds', () => {
        const a = seededRandom(42), b = seededRandom(42), c = seededRandom(43);
        const seqA = [a(), a(), a()];
        expect([b(), b(), b()]).toEqual(seqA);
        expect(c()).not.toBe(seqA[0]);
        expect(seqA.every(v => v >= 0 && v < 1)).toBe(true);
    });
    it('randomId is unique', () => {
        expect(randomId()).not.toBe(randomId());
    });
});

describe('unix-time', () => {
    const d = new Date(2026, 11, 9, 7, 5, 3); // Wed Dec 9 07:05:03, local
    it('ls -l style', () => expect(lsTime(d)).toBe('Dec  9 07:05'));
    it('Last login style', () => expect(loginTime(d)).toBe('Wed Dec  9 07:05:03'));
});

describe('js-format', () => {
    it('prints JS: unquoted keys, flat arrays inline, quoted when needed', () => {
        expect(formatJs({ name: 'I', cells: [[0, 0], [1, 0]], 'odd-key': 1 })).toBe(
            '{\n    name: "I",\n    cells: [[0, 0], [1, 0]],\n    "odd-key": 1\n}',
        );
        expect(formatJs([])).toBe('[]');
        expect(formatJs({})).toBe('{}');
    });
});
