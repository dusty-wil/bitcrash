import type { Rules } from '../types';

/** Default rules. Seeds memory at boot; read live from memory afterwards. */
export const DEFAULT_RULES: Rules = {
    cols: 10,
    rows: 20,
    blockSize: 30,

    ghostAlpha: 0.15,

    linePoints: [0, 100, 300, 500, 600],
    softDropPoints: 1,
    hardDropPoints: 2,
    linesPerLevel: 10,

    baseGravityMs: 800,
    gravityStepMs: 70,
    minGravityMs: 100,

    corruptChance: 0.15,
    corruptGravityMs: 3200,
};
