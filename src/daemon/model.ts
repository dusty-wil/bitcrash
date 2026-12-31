/**
 * The daemon's attention, as numbers. Pure functions: no bus, no memory, no randomness.
 *
 *   heat       how loud the player is right now. Signals add to it; it decays each tick
 *              the player makes no writes. Decides HOW MUCH the daemon does on its turn.
 *   suspicion  the total noise the player has ever made: the running sum of heat above a
 *              floor. Never decays. Decides WHICH STAGE the daemon is in.
 *
 *   debt       the response it owes. Each incursion adds to it (its heat, at the exchange
 *              rate for the current stage); each trick it plays pays some off. When the debt
 *              is paid it STOPS: like the box whose arm comes out, flips the switch back off,
 *              and goes back inside. It answers in proportion, then waits.
 *
 * The floor keeps Act 1 free: a curious player who changes one cosmetic value never gets
 * above it, so poking around costs nothing. Unforgivable acts (editing the save outside the
 * game) add to suspicion directly.
 */

export type Stage = 'asleep' | 'stirring' | 'watching' | 'hunting';
export const STAGES: readonly Stage[] = ['asleep', 'stirring', 'watching', 'hunting'];

export const TUNING = {
    /** Pieces locked per tick: the daemon's clock runs on play, so pausing doesn't cool you off. */
    piecesPerTick: 8,
    /** Heat below this doesn't build suspicion. */
    floor: 4,
    /** Fraction of heat above the floor added to suspicion each tick. */
    accrual: 0.5,
    /** Heat multiplier per tick with no player writes. */
    decay: 0.6,
    /** Suspicion needed to enter each stage. */
    thresholds: { stirring: 10, watching: 35, hunting: 90 } as Record<Exclude<Stage, 'asleep'>, number>,
    /** Debt owed per point of heat, by stage: the more it knows you, the harsher the same incursion is answered. */
    exchangeRate: { asleep: 0.1, stirring: 0.15, watching: 0.22, hunting: 0.3 } as Record<Stage, number>,
    /** Most debt it can pay off in one turn, by stage. Asleep: it can't act at all (Act 1 stays Act 1). */
    perTurn: { asleep: 0, stirring: 1, watching: 3, hunting: 5 } as Record<Stage, number>,
    /** Debt can't pile up past this: a proportional response, not a vendetta. */
    maxDebt: 30,
};

export interface Attention {
    heat: number;
    suspicion: number;
}

export interface Ledger extends Attention {
    debt: number;
}

export function stageFor(suspicion: number): Stage {
    const t = TUNING.thresholds;
    if (suspicion >= t.hunting) return 'hunting';
    if (suspicion >= t.watching) return 'watching';
    if (suspicion >= t.stirring) return 'stirring';
    return 'asleep';
}

/** Advance one tick. `playerWrote`: did the player change anything since the last tick? */
export function tick(a: Attention, playerWrote: boolean): Attention {
    const suspicion = a.suspicion + Math.max(0, a.heat - TUNING.floor) * TUNING.accrual;
    const heat = playerWrote ? a.heat : a.heat * TUNING.decay;
    return { heat: heat < 0.01 ? 0 : heat, suspicion };
}

/** Debt for an incursion of `heat`, at the exchange rate of `stage`. */
export function debtFor(heat: number, stage: Stage): number {
    return heat * TUNING.exchangeRate[stage];
}

/**
 * What it may spend this turn: what it's owed, up to what its stage can do in one turn.
 * Zero once the debt is paid, however suspicious it is. Deterministic: only the choice of
 * trick is random.
 */
export function budget(l: Ledger, stage: Stage = stageFor(l.suspicion)): number {
    return Math.min(l.debt, TUNING.perTurn[stage]);
}

// ---- signals ----------------------------------------------------------------

/** What kind of thing an edit touched. The weight is how much the daemon cares. */
export const CATEGORY_WEIGHT = {
    cosmetic: 1, // looks: ghostAlpha, blockSize
    scoring: 3, // cheating: points
    board: 4, // the shape of the game: cols, rows, linesPerLevel
    time: 5, // taking back the time budget: gravity
    catalog: 5, // rewriting the game: pieces.js
    glitch: 8, // widening your own access: corruptChance
} as const;
export type Category = keyof typeof CATEGORY_WEIGHT;

const RULE_CATEGORY: Record<string, Category> = {
    ghostAlpha: 'cosmetic',
    blockSize: 'cosmetic',
    linePoints: 'scoring',
    softDropPoints: 'scoring',
    hardDropPoints: 'scoring',
    cols: 'board',
    rows: 'board',
    linesPerLevel: 'board',
    baseGravityMs: 'time',
    gravityStepMs: 'time',
    minGravityMs: 'time',
    corruptGravityMs: 'time',
    corruptChance: 'glitch',
};

export function categoryOf(file: string, path: readonly (string | number)[]): Category {
    if (file === 'pieces.js') return 'catalog';
    return RULE_CATEGORY[String(path[0])] ?? 'board';
}

/** Weights for things that aren't edits. */
export const EVENT_HEAT = {
    denied: 4, // tried the locked door
    flagged: 6, // a change that can never work (piece too big)
    sudo: 10, // tried to take its place
    daemonFile: 15, // wrote to a file it owns
};

/** Straight to suspicion: nothing about these is curiosity. */
export const UNFORGIVABLE = {
    tampered: 40, // memory didn't match its log: the save was edited outside the game
    runTampered: 25, // the saved run's checksum failed (score edited)
};

/**
 * How far a value moved, in orders of magnitude from its default: 2 → 100 is ~1.5,
 * 2 → 1e36 is ~35.5. Edits are weighed on this scale, so a nudge whispers and an absurd
 * value shouts. Non-numbers count as one order.
 */
export function magnitude(before: unknown, after: unknown, original?: unknown): number {
    const from = typeof original === 'number' ? original : before;
    if (typeof from !== 'number' || typeof after !== 'number') return 1;
    if (!Number.isFinite(after)) return 300; // Infinity / NaN: as loud as a number gets
    const ratio = (Math.abs(after) + 1) / (Math.abs(from) + 1);
    return Math.abs(Math.log10(ratio));
}

/** Heat for one player edit: its category's weight, scaled by how far it moved (at least ×1). */
export function editHeat(file: string, path: readonly (string | number)[], before: unknown, after: unknown, original?: unknown): number {
    return CATEGORY_WEIGHT[categoryOf(file, path)] * (1 + magnitude(before, after, original));
}

/**
 * How lopsided the recent pieces are. 0 for a normal mix; rises toward 1 as one piece
 * dominates (e.g. a catalog edited to nothing but I pieces). Needs a few spawns to judge.
 */
export function pieceSkew(recent: readonly string[], normalKinds = 7): number {
    if (recent.length < 12) return 0;
    const counts = new Map<string, number>();
    for (const n of recent) counts.set(n, (counts.get(n) ?? 0) + 1);
    const top = Math.max(...counts.values()) / recent.length;
    const expected = 1 / normalKinds;
    // A fair bag lands near 1/7; anything up to twice that is just luck.
    return Math.max(0, Math.min(1, (top - expected * 2) / (1 - expected * 2)));
}
