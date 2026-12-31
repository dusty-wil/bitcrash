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
