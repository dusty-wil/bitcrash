/** A float in [min, max). */
export function rand(min: number, max: number): number {
    return min + Math.random() * (max - min);
}

/** An integer in [0, n). */
export function randomInt(n: number): number {
    return Math.floor(Math.random() * n);
}

/** A uniform pick, or undefined for an empty list. */
export function pick<T>(items: readonly T[]): T | undefined {
    return items.length === 0 ? undefined : items[randomInt(items.length)];
}

/** A random UUID, with a fallback for environments without `crypto.randomUUID`. */
export function randomId(): string {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
    return Array.from({ length: 4 }, () => Math.random().toString(16).slice(2, 10)).join('-');
}

/**
 * A seeded generator (mulberry32): the same seed always gives the same sequence. For
 * procedural content that should look the same every visit. Returns floats in [0, 1).
 */
export function seededRandom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
