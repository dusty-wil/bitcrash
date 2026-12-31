/**
 * JSON that keeps non-finite numbers. Plain JSON turns `Infinity`, `-Infinity` and `NaN`
 * into `null`; these come back as themselves. They're encoded as `{ "$num": "Infinity" }`.
 */
export function encodeJson(value: unknown): string {
    return JSON.stringify(value, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? { $num: String(v) } : v));
}

export function decodeJson(text: string): unknown {
    return JSON.parse(text, (_k, v) => {
        if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 1 && typeof v.$num === 'string') {
            return v.$num === 'Infinity' ? Infinity : v.$num === '-Infinity' ? -Infinity : NaN;
        }
        return v;
    });
}
