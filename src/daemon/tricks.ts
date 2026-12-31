import { DAEMON, type FileName, type Memory, type WriteRecord } from '../core/memory';
import { fitsBoard } from '../core/geometry';
import { DEFAULT_RULES } from '../data/rules';
import type { PieceDef, Rules } from '../types';
import { STAGES, type Stage } from './model';
import { speak, type Moment, type Vars } from './voice';

/**
 * The daemon's bag of tricks. Each trick is gated by stage, has a cost, and acts ONLY
 * through memory as the DAEMON writer, so everything it does leaves the same kind of
 * evidence the player can find: an mtime, an owner, a mode, a comment, a reverted value.
 *
 * Which tricks run is chosen at random, weighted toward what the player touched and away
 * from what it did recently. How much it does is the budget (model.ts): not random.
 */

export interface TrickContext {
    memory: Memory;
    rng: () => number;
    /** The file the player has drawn the most attention to. */
    focus: FileName;
    /** The player's most recent content edit still in the log, if any. */
    lastEdit: WriteRecord | null;
    handle: string;
    /** Did the player do anything since its last turn? Some tricks only make sense as a response. */
    playerActive: boolean;
    /** What the daemon has already said, per moment (mutated by `say`). */
    spoken: Record<string, string[]>;
}

export interface Trick {
    id: string;
    /** Earliest stage that may use it. */
    stage: Stage;
    cost: number;
    tone: 'cold' | 'spiteful';
    /** Returns a description of what it did (for the dev readout), or null if it couldn't act. */
    run(ctx: TrickContext): string | null;
}

/** Leave a comment in a file, in the daemon's voice. */
export function say(ctx: TrickContext, file: FileName, moment: Moment, vars: Vars = {}): string {
    const spoken = (ctx.spoken[moment] ??= []);
    const line = speak(moment, { handle: ctx.handle, file, ...vars }, spoken, ctx.rng);
    ctx.memory.annotate(file, line, DAEMON);
    return line;
}

function editVars(e: WriteRecord | null): Vars {
    if (!e || e.path.length === 0) return {};
    return { key: e.path.join('.').replace(/\.(\d+)/g, '[$1]'), from: show(e.before), to: show(e.after) };
}

function show(v: unknown): string | undefined {
    if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return String(v);
    return undefined;
}

/** Run a memory change; a refused change (validation, missing path) just means the trick can't act. */
function attempt(fn: () => void): boolean {
    try {
        fn();
        return true;
    } catch {
        return false;
    }
}

const touch: Trick = {
    id: 'touch',
    stage: 'stirring',
    cost: 1,
    tone: 'cold',
    run(ctx) {
        // Write a value back as itself: nothing changes but the mtime. `ls -al` shows a time the player didn't cause.
        // Only as a response: touching files nobody is looking at is just noise.
        if (!ctx.playerActive) return null;
        const data = ctx.memory.read(ctx.focus) as unknown;
        const path: (string | number)[] = Array.isArray(data) ? [0, 'name'] : [Object.keys(data as object)[0]!];
        const value = path.reduce<unknown>((v, k) => (v as Record<string | number, unknown>)[k], data);
        return attempt(() => ctx.memory.write(ctx.focus, path, value, DAEMON)) ? `touched ${ctx.focus}` : null;
    },
};

const nudge: Trick = {
    id: 'nudge',
    stage: 'stirring',
    cost: 2,
    tone: 'cold',
    run(ctx) {
        // Move a rule the player changed partway back toward its default, quietly.
        const e = ctx.lastEdit;
        if (!e || e.file !== 'rules.js' || e.path.length !== 1) return null;
        const key = e.path[0] as keyof Rules;
        const def = DEFAULT_RULES[key];
        const cur = ctx.memory.read('rules.js')[key];
        if (typeof def !== 'number' || typeof cur !== 'number' || cur === def) return null;
        // Halfway in log space when both are positive (so 1e36 → ~1e18), else halfway.
        let next = cur > 0 && def > 0 ? Math.sqrt(cur * def) : (cur + def) / 2;
        if (Number.isInteger(def)) next = Math.round(next);
        if (next === cur) next = def;
        return attempt(() => ctx.memory.write('rules.js', [key], next, DAEMON)) ? `nudged ${key} ${cur} → ${next}` : null;
    },
};

const claim: Trick = {
    id: 'claim',
    stage: 'watching',
    cost: 2,
    tone: 'cold',
    run(ctx) {
        if (ctx.memory.stat(ctx.focus).owner === 'daemon') return null;
        if (!attempt(() => ctx.memory.chown(ctx.focus, 'daemon', undefined, DAEMON))) return null;
        return `claimed ${ctx.focus}: "${say(ctx, ctx.focus, 'claim')}"`;
    },
};

const lock: Trick = {
    id: 'lock',
    stage: 'watching',
    cost: 3,
    tone: 'cold',
    run(ctx) {
        // Take the player's write access away: their next save says Permission denied.
        const { owner, mode } = ctx.memory.stat(ctx.focus);
        if (owner !== 'daemon' || (mode & 0o022) === 0) return null;
        if (!attempt(() => ctx.memory.chmod(ctx.focus, mode & ~0o022, DAEMON))) return null;
        return `locked ${ctx.focus}: "${say(ctx, ctx.focus, 'lock')}"`;
    },
};

const remark: Trick = {
    id: 'remark',
    stage: 'watching',
    cost: 1,
    tone: 'cold',
    run(ctx) {
        // It speaks when there's something to answer. Once it has won and you've gone quiet, it waits.
        if (!ctx.playerActive) return null;
        const file = ctx.lastEdit?.file ?? ctx.focus;
        return `remarked in ${file}: "${say(ctx, file, 'remark', editVars(ctx.lastEdit))}"`;
    },
};

const revert: Trick = {
    id: 'revert',
    stage: 'hunting',
    cost: 3,
    tone: 'cold',
    run(ctx) {
        // Undo the player's last edit, if it still stands.
        const e = ctx.lastEdit;
        if (!e || e.kind !== 'write' || e.before === undefined) return null;
        let current: unknown = ctx.memory.read(e.file);
        for (const k of e.path) current = (current as Record<string | number, unknown> | undefined)?.[k];
        if (JSON.stringify(current) !== JSON.stringify(e.after)) return null;
        if (!attempt(() => ctx.memory.write(e.file, e.path, e.before, DAEMON))) return null;
        return `reverted ${e.file} ${e.path.join('.')}: "${say(ctx, e.file, 'revert', editVars(e))}"`;
    },
};

const blind: Trick = {
    id: 'blind',
    stage: 'hunting',
    cost: 2,
    tone: 'spiteful',
    run(ctx) {
        // No more ghost piece.
        if (ctx.memory.read('rules.js').ghostAlpha === 0) return null;
        if (!attempt(() => ctx.memory.write('rules.js', ['ghostAlpha'], 0, DAEMON))) return null;
        return `blinded the ghost: "${say(ctx, 'rules.js', 'blind')}"`;
    },
};

/** Legal, fair-sounding, and miserable. */
export const CURSED_PIECES: PieceDef[] = [
    { name: 'S', color: '#5e7a3a', glow: '94,122,58', cells: [[1, 0], [2, 0], [0, 1], [1, 1]] },
    { name: 'Z', color: '#7a3a3a', glow: '122,58,58', cells: [[0, 0], [1, 0], [1, 1], [2, 1]] },
    { name: 'U', color: '#6b5a2e', glow: '107,90,46', cells: [[0, 0], [2, 0], [0, 1], [1, 1], [2, 1]] },
    { name: 'NO', color: '#5a3a6b', glow: '90,58,107', cells: [[0, 0], [2, 0], [4, 0]] },
    { name: 'WHY', color: '#3a5a6b', glow: '58,90,107', cells: [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]] },
    { name: 'SORRY', color: '#6b3a55', glow: '107,58,85', cells: [[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]] },
];

const curse: Trick = {
    id: 'curse',
    stage: 'hunting',
    cost: 5,
    tone: 'spiteful',
    run(ctx) {
        // Replace the player's pieces with ones that fit the board and fit nothing else.
        const { cols, rows } = ctx.memory.read('rules.js');
        const cursed = CURSED_PIECES.filter(p => fitsBoard(p.cells, cols, rows));
        const names = ctx.memory.read('pieces.js').map(p => p.name).sort().join();
        if (cursed.length === 0 || names === cursed.map(p => p.name).sort().join()) return null;
        if (!attempt(() => ctx.memory.replace('pieces.js', cursed, DAEMON))) return null;
        return `cursed the catalog: "${say(ctx, 'pieces.js', 'curse')}"`;
    },
};

export const TRICKS: readonly Trick[] = [touch, nudge, claim, lock, remark, revert, blind, curse];

/** How many tricks it may play in one turn, whatever the budget. */
const MAX_PER_TURN = 3;
/** Each recent use of a trick divides its weight: a trick it keeps reaching for fades out. */
const REPEAT_DAMPING = 3;

/**
 * Spend a budget. Random choice, weighted: tricks for this stage and earlier are allowed,
 * each at most once per turn, recently used ones are unlikely, and anything it did last
 * turn is off the table. If nothing fresh is left, it says nothing: silence is a move too.
 */
export function playTurn(ctx: TrickContext, stage: Stage, budget: number, recent: readonly string[], lastTurn: readonly string[] = []): { id: string; detail: string; cost: number }[] {
    const level = STAGES.indexOf(stage);
    let pool = TRICKS.filter(t => STAGES.indexOf(t.stage) <= level && !lastTurn.includes(t.id));
    const played: { id: string; detail: string; cost: number }[] = [];
    let left = budget;

    while (played.length < MAX_PER_TURN) {
        const affordable = pool.filter(t => t.cost <= left);
        if (affordable.length === 0) break;
        const weights = affordable.map(t => 1 / (1 + REPEAT_DAMPING * recent.filter(id => id === t.id).length));
        let r = ctx.rng() * weights.reduce((a, b) => a + b, 0);
        let pick = affordable[affordable.length - 1]!;
        for (let i = 0; i < affordable.length; i++) {
            r -= weights[i]!;
            if (r <= 0) {
                pick = affordable[i]!;
                break;
            }
        }
        pool = pool.filter(t => t !== pick);
        const detail = pick.run(ctx);
        if (detail === null) continue; // couldn't act: try something else, budget unspent
        played.push({ id: pick.id, detail, cost: pick.cost });
        left -= pick.cost;
    }
    return played;
}
