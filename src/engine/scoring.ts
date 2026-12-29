import type { Rules } from '../types';

export function pointsForLines(rules: Rules, cleared: number, level: number): number {
    if (cleared <= 0) return 0;
    const table = rules.linePoints;
    const base = table[Math.min(cleared, table.length - 1)] ?? 0;
    return base * level;
}

export function levelForLines(rules: Rules, lines: number): number {
    return Math.floor(lines / Math.max(1, rules.linesPerLevel)) + 1;
}

export function gravityMsForLevel(rules: Rules, level: number): number {
    return Math.max(rules.minGravityMs, rules.baseGravityMs - (level - 1) * rules.gravityStepMs);
}
