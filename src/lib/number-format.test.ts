import { describe, expect, it } from 'vitest';
import { formatExact, formatNumber } from './number-format';

describe('formatNumber', () => {
    it.each([
        [0, '0'],
        [214, '214'],
        [999_999, '999,999'],
        [12.9, '12'],
        [1_000_000, '1.00e6'],
        [1.5500000000000005e32, '1.55e32'],
        [9_996_000, '1.00e7'],
        [1.7976931348623157e308, '1.80e308'],
        [-2.5e9, '-2.50e9'],
        [Infinity, '∞'],
        [NaN, 'NaN'],
    ])('%s → %s', (n, expected) => {
        expect(formatNumber(n)).toBe(expected);
    });

    it('never gets longer than 8 characters for any positive finite value', () => {
        for (let e = 0; e <= 308; e++) expect(formatNumber(9.99 * 10 ** e).length).toBeLessThanOrEqual(8);
    });
});

describe('formatExact', () => {
    it('shows every digit', () => {
        expect(formatExact(1e21)).toBe('1,000,000,000,000,000,000,000');
        expect(formatExact(214)).toBe('214');
        expect(formatExact(Infinity)).toBe('∞');
    });

    it('shows meaningful digits then zeros, not floating-point noise', () => {
        expect(formatExact(1.5500000000000005e32)).toBe('155,000,000,000,000,050,000,000,000,000,000');
        expect(formatExact(1e300).replace(/,/g, '')).toBe('1' + '0'.repeat(300));
        expect(formatExact(-2.5e22)).toBe('-25,000,000,000,000,000,000,000');
    });
});
