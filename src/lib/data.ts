import { isRecord } from './guards';

/** Structural equality for plain data (JSON-like values). `NaN` equals `NaN`. */
export function deepEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
    if (isRecord(a) && isRecord(b)) {
        const ka = Object.keys(a);
        return ka.length === Object.keys(b).length && ka.every(k => k in b && deepEqual(a[k], b[k]));
    }
    return false;
}

/** Recursively freeze plain data in place, and return it. Already-frozen branches are skipped. */
export function deepFreeze<T>(v: T): T {
    if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
        Object.freeze(v);
        for (const child of Object.values(v)) deepFreeze(child);
    }
    return v;
}

/** A deep-frozen copy. `undefined` stays `undefined`. */
export function frozenClone<T>(v: T): T {
    return v === undefined ? v : deepFreeze(structuredClone(v));
}
