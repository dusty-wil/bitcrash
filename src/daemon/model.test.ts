import { describe, expect, it } from 'vitest';
import { budget, debtFor, editHeat, magnitude, pieceSkew, stageFor, tick, TUNING } from './model';

describe('magnitude: orders of magnitude from the default', () => {
    it('weighs your example: 2 → 100 is mild, 2 → 1e36 is enormous', () => {
        expect(magnitude(2, 100)).toBeCloseTo(1.53, 1);
        expect(magnitude(2, 1e36)).toBeCloseTo(35.5, 1);
        expect(magnitude(2, 2)).toBe(0);
    });
    it('measures from the original default when given, so creeping up in small steps still adds up', () => {
        expect(magnitude(1e10, 1e11, 2)).toBeCloseTo(10.5, 1);
    });
    it('works downward too, and treats Infinity as the loudest thing there is', () => {
        expect(magnitude(3200, 16)).toBeCloseTo(2.28, 1);
        expect(magnitude(2, Infinity)).toBe(300);
    });
});

describe('editHeat', () => {
    it('a cosmetic nudge is a whisper; an absurd score a shout', () => {
        const nudge = editHeat('rules.js', ['ghostAlpha'], 0.15, 0.3);
        const shout = editHeat('rules.js', ['hardDropPoints'], 2, 1e36);
        expect(nudge).toBeLessThan(TUNING.floor); // below the floor: free to poke
        expect(shout).toBeGreaterThan(100);
    });
    it('100 is less suspicious than 999999999999999999999999999999999999', () => {
        expect(editHeat('rules.js', ['hardDropPoints'], 2, 100)).toBeLessThan(editHeat('rules.js', ['hardDropPoints'], 2, 999999999999999999999999999999999999) / 10);
    });
    it('catalog edits weigh as catalog', () => {
        expect(editHeat('pieces.js', [0, 'color'], '#fff', '#000')).toBe(10);
    });
});

describe('heat and suspicion', () => {
    it('suspicion is the running sum of heat above the floor, and never goes down', () => {
        let a = { heat: 20, suspicion: 0 };
        const seen: number[] = [];
        for (let i = 0; i < 12; i++) {
            a = tick(a, false);
            seen.push(a.suspicion);
        }
        expect(seen.every((v, i) => i === 0 || v >= seen[i - 1]!)).toBe(true);
        expect(a.heat).toBeLessThan(1); // laying low cooled it...
        expect(a.suspicion).toBeGreaterThan(8); // ...but it remembers
    });
    it('heat holds while the player keeps writing', () => {
        expect(tick({ heat: 10, suspicion: 0 }, true).heat).toBe(10);
    });
    it('stages from suspicion', () => {
        expect(stageFor(0)).toBe('asleep');
        expect(stageFor(10)).toBe('stirring');
        expect(stageFor(35)).toBe('watching');
        expect(stageFor(1e9)).toBe('hunting');
    });
});

describe('budget: pay what is owed, then stop', () => {
    it('asleep does nothing, whatever it is owed', () => {
        expect(budget({ heat: 1000, suspicion: 0, debt: 50 })).toBe(0);
    });
    it('once the debt is paid it stops, even while hunting', () => {
        expect(budget({ heat: 0, suspicion: 1000, debt: 0 })).toBe(0);
    });
    it('a turn pays at most what the stage can do', () => {
        expect(budget({ heat: 0, suspicion: 40, debt: 50 })).toBe(TUNING.perTurn.watching);
        expect(budget({ heat: 0, suspicion: 40, debt: 2 })).toBe(2);
    });
    it('the same incursion costs more the better it knows you', () => {
        expect(debtFor(20, 'hunting')).toBeGreaterThan(debtFor(20, 'stirring'));
    });
});

describe('pieceSkew', () => {
    it('is 0 for a normal mix and for too few pieces', () => {
        expect(pieceSkew('IOTSZJLIOTSZJL'.split(''))).toBe(0);
        expect(pieceSkew(['I', 'I', 'I'])).toBe(0);
    });
    it('is 1 when one piece is all there is', () => {
        expect(pieceSkew(Array(20).fill('I'))).toBe(1);
    });
});
