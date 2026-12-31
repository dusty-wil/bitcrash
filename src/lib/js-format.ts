import { isPrimitive } from './guards';

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
/** Arrays short enough to read on one line: primitives, or arrays of primitives (e.g. coordinates). */
const isFlat = (v: unknown[]) => v.every(x => isPrimitive(x) || (Array.isArray(x) && x.every(isPrimitive)));

/**
 * Pretty-print plain data as JavaScript: unquoted keys where legal, flat arrays on one
 * line, 4-space indent. The output is valid JSON5.
 */
export function formatJs(v: unknown, indent = ''): string {
    const inner = `${indent}    `;
    if (Array.isArray(v)) {
        if (v.length === 0) return '[]';
        if (isFlat(v)) return `[${v.map(x => formatJs(x)).join(', ')}]`;
        return `[\n${v.map(x => inner + formatJs(x, inner)).join(',\n')}\n${indent}]`;
    }
    if (v !== null && typeof v === 'object') {
        const entries = Object.entries(v);
        if (entries.length === 0) return '{}';
        const lines = entries.map(([k, x]) => `${inner}${IDENT.test(k) ? k : JSON.stringify(k)}: ${formatJs(x, inner)}`);
        return `{\n${lines.join(',\n')}\n${indent}}`;
    }
    return JSON.stringify(v) ?? 'null';
}
