import type { PieceDef, Rules } from '../types';
import { cellBounds } from './geometry';

/**
 * SHAPE VALIDATION for hackable files.
 *
 * This layer is enforced and never bypassable: it stops values that would crash,
 * hang, or corrupt the game (wrong types, empty pieces, NaN, absurd board sizes).
 *
 * It is deliberately NOT where gameplay balance lives. Whether `corruptGravityMs: 99999`
 * is allowed is a design decision (awareness spike? daemon revert?) and belongs in a
 * separate, tunable layer. Limits here are "would this break the program", not
 * "would this break the game".
 */

export interface Issue {
    /** Path inside the file, e.g. ['3', 'cells', '0']. Empty for the whole file. */
    path: (string | number)[];
    message: string;
}

export type Validator<T> = (value: unknown) => value is T;

export class ValidationError extends Error {
    constructor(readonly file: string, readonly issues: Issue[]) {
        super(issues.map(i => `${file}: ${formatPath(i.path)}${i.message}`).join('\n'));
    }
}

function formatPath(path: (string | number)[]): string {
    if (path.length === 0) return '';
    return path.map((p, i) => (typeof p === 'number' ? `[${p}]` : i === 0 ? p : `.${p}`)).join('') + ': ';
}

function describe(v: unknown): string {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    if (typeof v === 'string') return JSON.stringify(v.length > 24 ? `${v.slice(0, 24)}…` : v);
    if (typeof v === 'number') return Number.isNaN(v) ? 'NaN' : String(v);
    return typeof v;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// ---- rules.js --------------------------------------------------------------

interface NumberSpec {
    min: number;
    max: number;
    integer?: boolean;
}

/**
 * Every rule, with the range outside which the program misbehaves.
 * Adding a field to `Rules` without adding it here is a type error.
 */
const RULE_SPECS: { [K in keyof Rules]: Rules[K] extends number ? NumberSpec : 'linePoints' } = {
    cols: { min: 4, max: 40, integer: true },
    rows: { min: 4, max: 60, integer: true },
    blockSize: { min: 8, max: 80, integer: true },
    ghostAlpha: { min: 0, max: 1 },
    linePoints: 'linePoints',
    softDropPoints: { min: 0, max: Number.MAX_VALUE },
    hardDropPoints: { min: 0, max: Number.MAX_VALUE },
    linesPerLevel: { min: 1, max: 1e6, integer: true },
    // Gravity below a frame (~16ms) just teleports pieces; Game clamps too, this keeps the file honest.
    baseGravityMs: { min: 16, max: 3_600_000 },
    gravityStepMs: { min: 0, max: 3_600_000 },
    minGravityMs: { min: 16, max: 3_600_000 },
    corruptChance: { min: 0, max: 1 },
    corruptGravityMs: { min: 16, max: 3_600_000 },
};

function checkNumber(v: unknown, spec: NumberSpec, path: (string | number)[], issues: Issue[]): void {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
        issues.push({ path, message: `expected a finite number, got ${describe(v)}` });
    } else if (spec.integer && !Number.isInteger(v)) {
        issues.push({ path, message: `expected an integer, got ${v}` });
    } else if (v < spec.min || v > spec.max) {
        issues.push({ path, message: `must be between ${spec.min} and ${spec.max}, got ${v}` });
    }
}

export function rulesIssues(value: unknown): Issue[] {
    const issues: Issue[] = [];
    if (!isRecord(value)) return [{ path: [], message: `expected an object, got ${describe(value)}` }];

    for (const key of Object.keys(value)) {
        if (!(key in RULE_SPECS)) issues.push({ path: [key], message: 'unknown rule' });
    }
    for (const [key, spec] of Object.entries(RULE_SPECS)) {
        const v = value[key];
        if (v === undefined) {
            issues.push({ path: [key], message: 'missing' });
        } else if (spec === 'linePoints') {
            if (!Array.isArray(v) || v.length < 1 || v.length > 64) {
                issues.push({ path: [key], message: `expected an array of 1 to 64 numbers, got ${describe(v)}` });
            } else {
                v.forEach((n, i) => checkNumber(n, { min: 0, max: Number.MAX_VALUE }, [key, i], issues));
            }
        } else {
            checkNumber(v, spec, [key], issues);
        }
    }
    return issues;
}

// ---- pieces.js -------------------------------------------------------------

/**
 * Largest piece footprint: a 16×16 box. Shapes with gaps are fine (`[]  []  []`), as are
 * pieces wider than the board: those pass validation and get flagged by `fitIssues` instead.
 */
export const MAX_PIECE_SPAN = 16;
const MAX_PIECE_CELLS = 32;
const MAX_PIECES = 64;
const PIECE_KEYS = new Set(['name', 'color', 'glow', 'cells']);

const HEX = /^#[0-9a-f]{6}$/i;
const RGB = /^\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*$/;

function pieceIssues(p: unknown, i: number, issues: Issue[]): void {
    if (!isRecord(p)) {
        issues.push({ path: [i], message: `expected a piece object, got ${describe(p)}` });
        return;
    }
    for (const key of Object.keys(p)) {
        if (!PIECE_KEYS.has(key)) issues.push({ path: [i, key], message: 'unknown field' });
    }

    if (typeof p.name !== 'string' || p.name.trim().length === 0 || p.name.length > 8) {
        issues.push({ path: [i, 'name'], message: `expected a name of 1 to 8 characters, got ${describe(p.name)}` });
    }
    if (typeof p.color !== 'string' || !HEX.test(p.color)) {
        issues.push({ path: [i, 'color'], message: `expected a hex color like "#00ffff", got ${describe(p.color)}` });
    }
    const rgb = typeof p.glow === 'string' ? RGB.exec(p.glow) : null;
    if (!rgb || rgb.slice(1).some(c => Number(c) > 255)) {
        issues.push({ path: [i, 'glow'], message: `expected "r,g,b" with values 0-255, got ${describe(p.glow)}` });
    }

    const cells = p.cells;
    if (!Array.isArray(cells) || cells.length === 0 || cells.length > MAX_PIECE_CELLS) {
        issues.push({ path: [i, 'cells'], message: `expected 1 to ${MAX_PIECE_CELLS} cells, got ${describe(cells)}${Array.isArray(cells) ? ` of ${cells.length}` : ''}` });
        return;
    }
    const seen = new Set<string>();
    cells.forEach((c, j) => {
        const ok =
            Array.isArray(c) &&
            c.length === 2 &&
            c.every(n => Number.isInteger(n) && (n as number) >= 0 && (n as number) < MAX_PIECE_SPAN);
        if (!ok) {
            issues.push({ path: [i, 'cells', j], message: `expected [x, y] with integers 0-${MAX_PIECE_SPAN - 1}, got ${JSON.stringify(c) ?? describe(c)}` });
            return;
        }
        const key = `${c[0]},${c[1]}`;
        if (seen.has(key)) issues.push({ path: [i, 'cells', j], message: `duplicate cell [${key}]` });
        seen.add(key);
    });
}

export function piecesIssues(value: unknown): Issue[] {
    const issues: Issue[] = [];
    // An empty catalog is valid: the game ends cleanly ("nothing left to fall"). It's a design hook, not a crash.
    if (!Array.isArray(value) || value.length > MAX_PIECES) {
        return [{ path: [], message: `expected an array of at most ${MAX_PIECES} pieces, got ${describe(value)}` }];
    }
    value.forEach((p, i) => pieceIssues(p, i, issues));

    const names = new Map<string, number>();
    value.forEach((p, i) => {
        if (!isRecord(p) || typeof p.name !== 'string') return;
        const prev = names.get(p.name);
        if (prev !== undefined) issues.push({ path: [i, 'name'], message: `duplicate name "${p.name}" (also [${prev}])` });
        else names.set(p.name, i);
    });
    return issues;
}

// ---- cross-file -------------------------------------------------------------

/**
 * Legal but unworkable: pieces that can never spawn on the current board.
 * Not validation errors: the save goes through, the piece just never comes up,
 * and the change is flagged so the daemon can notice.
 */
export function fitIssues(pieces: readonly PieceDef[], rules: Rules): Issue[] {
    const issues: Issue[] = [];
    let fitting = 0;
    pieces.forEach((p, i) => {
        const { width, height } = cellBounds(p.cells);
        const problems: string[] = [];
        if (width > rules.cols) problems.push(`${width} wide, board is ${rules.cols}`);
        if (height > rules.rows) problems.push(`${height} tall, board is ${rules.rows}`);
        if (problems.length > 0) issues.push({ path: [i], message: `"${p.name}" is ${problems.join('; ')}: it will never spawn` });
        else fitting++;
    });
    if (pieces.length > 0 && fitting === 0) issues.push({ path: [], message: 'no piece fits the board: the next spawn ends the run' });
    return issues;
}

export const isRules = ((v: unknown) => rulesIssues(v).length === 0) as Validator<Rules>;
export const isPieces = ((v: unknown) => piecesIssues(v).length === 0) as Validator<PieceDef[]>;
