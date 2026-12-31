/**
 * Number formatting for the HUD. The goal is absurd scores, so this has to stay
 * readable from 0 to ~1.8e308 (and say something sensible past that).
 *
 *   999,999       plain, with separators, below a million
 *   1.55e32       3 significant digits + exponent from a million up
 *   ∞ / NaN       overflow is content, not a crash: the score broke the number type
 */

/** At or above this, switch to scientific notation. */
export const SCI_THRESHOLD = 1e6;
/** Digits after the point in scientific notation (so 3 significant digits). */
const SCI_DECIMALS = 2;

export function formatNumber(n: number): string {
    if (Number.isNaN(n)) return 'NaN';
    if (!Number.isFinite(n)) return n > 0 ? '∞' : '-∞';
    const sign = n < 0 ? '-' : '';
    const a = Math.abs(n);
    if (a < SCI_THRESHOLD) return sign + Math.floor(a).toLocaleString('en-US');
    // toExponential rounds and carries into the exponent correctly (9.996e6 -> "1.00e+7").
    const [mantissa, exp] = a.toExponential(SCI_DECIMALS).split('e');
    return `${sign}${mantissa}e${Number(exp)}`;
}

/**
 * Every digit, with separators: how many zeros a number really has. For hover text now,
 * and a high-score board later.
 *
 * Built from the shortest decimal that round-trips (what JS prints), then padded with
 * zeros, so 1.5500000000000005e32 shows its 17 significant digits and then zeros, not
 * the binary noise the double happens to hold past them.
 */
export function formatExact(n: number): string {
    if (!Number.isFinite(n)) return formatNumber(n);
    const sign = n < 0 ? '-' : '';
    const a = Math.trunc(Math.abs(n));
    if (a < 1e21) return sign + BigInt(a).toLocaleString('en-US');
    const [mantissa, exp] = a.toExponential().split('e');
    const digits = mantissa!.replace('.', '');
    const whole = digits + '0'.repeat(Number(exp) + 1 - digits.length);
    return sign + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
