/** Runtime type guards for data from outside the type system: saves, edits, parsed text. */

/** A plain object: not null, not an array. */
export function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** An integer in [min, max]. */
export function isInt(v: unknown, min = -Infinity, max = Infinity): v is number {
    return Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
}

/** A string no longer than `maxLength`. */
export function isString(v: unknown, maxLength = Infinity): v is string {
    return typeof v === 'string' && v.length <= maxLength;
}

/** A JSON primitive: null, boolean, number or string. */
export function isPrimitive(v: unknown): v is null | boolean | number | string {
    return v === null || (typeof v !== 'object' && typeof v !== 'function' && v !== undefined);
}
