/**
 * Structural diff and patch for memory files.
 *
 * `diff(before, after)` turns "the player saved a new version of the file" into the
 * smallest list of edits that explains it: "corruptGravityMs 3200 → 9000",
 * "removed pieces.js[4]", not "replaced rules.js". The daemon, the write log and
 * persistence all read these, so granularity matters more than cleverness.
 *
 * Arrays are matched by common prefix and suffix, so inserting or removing one
 * element in the middle is one op, not a cascade of shifted sets.
 */

export type Path = (string | number)[];

export type Op =
    | { op: 'set'; path: Path; value: unknown }
    /** Insert into an array at `path`'s last index, shifting the rest right. */
    | { op: 'insert'; path: Path; value: unknown }
    /** Remove an array element (shifting the rest left) or an object key. */
    | { op: 'delete'; path: Path };

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

export function deepEqual(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
    if (isRecord(a) && isRecord(b)) {
        const ka = Object.keys(a);
        return ka.length === Object.keys(b).length && ka.every(k => k in b && deepEqual(a[k], b[k]));
    }
    return false;
}

/** Ops that turn `before` into `after`, meant to be applied in order. */
export function diff(before: unknown, after: unknown, path: Path = []): Op[] {
    if (deepEqual(before, after)) return [];

    if (Array.isArray(before) && Array.isArray(after)) return diffArrays(before, after, path);

    if (isRecord(before) && isRecord(after)) {
        const ops: Op[] = [];
        for (const key of Object.keys(after)) {
            if (!(key in before)) ops.push({ op: 'set', path: [...path, key], value: after[key] });
            else ops.push(...diff(before[key], after[key], [...path, key]));
        }
        for (const key of Object.keys(before)) {
            if (!(key in after)) ops.push({ op: 'delete', path: [...path, key] });
        }
        return ops;
    }

    return [{ op: 'set', path, value: after }];
}

function diffArrays(a: unknown[], b: unknown[], path: Path): Op[] {
    let pre = 0;
    while (pre < a.length && pre < b.length && deepEqual(a[pre], b[pre])) pre++;
    let suf = 0;
    while (suf < a.length - pre && suf < b.length - pre && deepEqual(a[a.length - 1 - suf], b[b.length - 1 - suf])) suf++;

    const am = a.length - pre - suf;
    const bm = b.length - pre - suf;
    const common = Math.min(am, bm);
    const ops: Op[] = [];

    // Changed elements that line up: recurse, so a recolored piece is one 'set' on its color.
    for (let i = 0; i < common; i++) ops.push(...diff(a[pre + i], b[pre + i], [...path, pre + i]));
    // Extra old elements: delete at the same index repeatedly (each delete shifts the next one in).
    for (let i = common; i < am; i++) ops.push({ op: 'delete', path: [...path, pre + common] });
    // Extra new elements: insert in order.
    for (let i = common; i < bm; i++) ops.push({ op: 'insert', path: [...path, pre + i], value: b[pre + i] });
    return ops;
}

export class PatchError extends Error {}

/**
 * Apply one op to `root` (mutating it) and return the new root plus the value it replaced.
 * The root itself can only be `set` (a whole-file replace).
 */
export function applyOp(root: unknown, op: Op): { root: unknown; before: unknown } {
    if (op.path.length === 0) {
        if (op.op !== 'set') throw new PatchError(`cannot ${op.op} the whole file`);
        return { root: structuredClone(op.value), before: root };
    }

    let parent: unknown = root;
    for (const key of op.path.slice(0, -1)) {
        parent = parent !== null && typeof parent === 'object' ? (parent as Rec)[key as string] : undefined;
        if (parent === null || typeof parent !== 'object') throw new PatchError(`no such path ${op.path.join('.')}`);
    }
    const key = op.path[op.path.length - 1]!;

    if (Array.isArray(parent) && op.op !== 'set') {
        const i = Number(key);
        const max = op.op === 'insert' ? parent.length : parent.length - 1;
        if (!Number.isInteger(i) || i < 0 || i > max) throw new PatchError(`index ${String(key)} out of range at ${op.path.join('.')}`);
        if (op.op === 'insert') {
            parent.splice(i, 0, structuredClone(op.value));
            return { root, before: undefined };
        }
        return { root, before: parent.splice(i, 1)[0] };
    }

    const obj = parent as Rec;
    const before = obj[key as string];
    if (op.op === 'delete') delete obj[key as string];
    else if (op.op === 'insert') throw new PatchError(`cannot insert into a non-array at ${op.path.join('.')}`);
    else obj[key as string] = structuredClone(op.value);
    return { root, before };
}
