import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bus } from '../core/events';
import { DAEMON, Memory, PermissionError, type Writer } from '../core/memory';
import { DEFAULT_PIECES } from '../data/pieces';
import { DEFAULT_RULES } from '../data/rules';
import { seededRandom } from '../lib/random';
import { Daemon, freshState } from './daemon';
import { TUNING } from './model';
import { CURSED_PIECES, playTurn, TRICKS, type TrickContext } from './tricks';
import { lineCount, speak } from './voice';

const player: Writer = { actor: 'player', as: { user: 'dusty', groups: ['player'] } };

let mem: Memory;
let daemon: Daemon;
beforeEach(() => {
    mem = new Memory();
    mem.define('rules.js', DEFAULT_RULES);
    mem.define('pieces.js', DEFAULT_PIECES);
    daemon = new Daemon({ memory: mem, handle: () => 'dusty', rng: seededRandom(7) });
});
afterEach(() => daemon.dispose());

const lockPieces = (n: number) => {
    for (let i = 0; i < n; i++) bus.emit('piece:locked', { wasCorrupted: false, linesCleared: 0, cells: [] } as never);
};

describe('voice', () => {
    it('never repeats a line until it has used them all, and fills in the player\'s own edit', () => {
        const spoken: string[] = [];
        const rng = seededRandom(1);
        const vars = { file: 'rules.js', key: 'corruptGravityMs', from: '3200', to: '9000', handle: 'dusty' };
        const lines = Array.from({ length: lineCount('remark') }, () => speak('remark', vars, spoken, rng));
        expect(new Set(lines).size).toBe(lines.length);
        expect(lines.some(l => l.includes('corruptGravityMs') || l.includes('9000') || l.includes('dusty'))).toBe(true);
        expect(lines.every(l => !l.includes('{'))).toBe(true);
    });
    it('skips lines it cannot fill', () => {
        const rng = seededRandom(2);
        for (let i = 0; i < 20; i++) expect(speak('remark', {}, [], rng)).not.toMatch(/\{|undefined/);
    });
});

describe('a curious player stays below its notice', () => {
    it('one cosmetic edit, then playing on: it never wakes', () => {
        mem.write('rules.js', ['ghostAlpha'], 0.3, player);
        lockPieces(TUNING.piecesPerTick * 10);
        expect(daemon.state.stage).toBe('asleep');
        expect(mem.log.filter(r => r.actor === 'daemon')).toHaveLength(0);
    });
});

describe('an absurd edit wakes it, and it acts through memory', () => {
    it('hardDropPoints = 1e36: it climbs to hunting, and everything it does is in the log as daemon', () => {
        const stages: string[] = [];
        const off = bus.on('daemon:stage', ({ to }) => stages.push(to));
        mem.write('rules.js', ['hardDropPoints'], 1e36, player);
        lockPieces(TUNING.piecesPerTick * 8);
        off();
        expect(stages).toEqual(['stirring', 'watching', 'hunting']); // one stage per turn: none skipped
        const acts = mem.log.filter(r => r.actor === 'daemon');
        expect(acts.length).toBeGreaterThan(0);
        expect(daemon.state.suspicion).toBeGreaterThan(TUNING.thresholds.hunting);
    });

    it('a player who keeps meddling gets locked out: Permission denied, and a comment', () => {
        daemon.restore({ ...freshState(), suspicion: 50, attention: { 'rules.js': 30 } });
        // Keep editing between turns, as a player pushing their luck would.
        let speed = 3200;
        for (let turn = 0; turn < 30 && mem.canWrite('rules.js', player.as); turn++) {
            mem.write('rules.js', ['corruptGravityMs'], (speed *= 1.5), player);
            daemon.tickNow();
        }
        expect(mem.stat('rules.js').owner).toBe('daemon');
        expect(() => mem.write('rules.js', ['ghostAlpha'], 0.5, player)).toThrow(PermissionError);
        expect(mem.annotations('rules.js').length).toBeGreaterThan(0);
        expect(mem.annotations('rules.js').every(a => a.author === 'daemon')).toBe(true);
    });

    it('a player who goes quiet owes nothing new, so it does nothing new', () => {
        daemon.restore({ ...freshState(), suspicion: 50, heat: 30, attention: { 'rules.js': 30 } });
        for (let i = 0; i < 20; i++) daemon.tickNow();
        expect(daemon.budget).toBe(0);
        expect(mem.log.filter(r => r.actor === 'daemon')).toHaveLength(0);
    });

    it('laying low cools heat but never lowers suspicion', () => {
        mem.write('rules.js', ['corruptGravityMs'], 3_600_000, player);
        lockPieces(TUNING.piecesPerTick);
        const sus = daemon.state.suspicion;
        lockPieces(TUNING.piecesPerTick * 15);
        expect(daemon.state.heat).toBeLessThan(1);
        expect(daemon.state.suspicion).toBeGreaterThanOrEqual(sus);
    });

    it('notices a catalog of nothing but I pieces from what spawns, not just from the edit', () => {
        daemon.restore({ ...freshState() });
        for (let i = 0; i < 20; i++) bus.emit('piece:spawned', { name: 'I', corrupted: false });
        const before = daemon.state.heat;
        daemon.tickNow();
        expect(daemon.state.attention['pieces.js']).toBeGreaterThan(0);
        expect(daemon.state.heat + 1e-9).toBeGreaterThanOrEqual(before * TUNING.decay);
    });

    it('editing the save outside the game is unforgivable', () => {
        bus.emit('memory:tampered', { files: ['rules.js'], at: new Date(), when: 'restore' });
        expect(daemon.state.suspicion).toBeGreaterThanOrEqual(40);
    });

    it('ignores its own changes', () => {
        mem.write('rules.js', ['ghostAlpha'], 0.9, DAEMON);
        expect(daemon.state.heat).toBe(0);
    });
});

describe('variety', () => {
    it('never repeats a trick on the next turn, and goes quiet rather than loop', () => {
        daemon.restore({ ...freshState(), suspicion: 200, stage: 'hunting', attention: { 'rules.js': 1 } });
        const ticks: string[][] = [];
        const off = bus.on('daemon:acted', a => (ticks[ticks.length - 1] = a.tricks.map(t => t.id)));
        let speed = 3200;
        for (let i = 0; i < 40; i++) {
            if (mem.canWrite('rules.js', player.as)) mem.write('rules.js', ['corruptGravityMs'], (speed = speed * 1.3 + 1), player);
            ticks.push([]); // silent unless it acts
            daemon.tickNow();
        }
        off();
        // Nothing it did on one turn is done on the very next one...
        for (let i = 1; i < ticks.length; i++) expect(ticks[i]!.filter(id => ticks[i - 1]!.includes(id))).toEqual([]);
        // ...some turns are silent rather than muttering...
        expect(ticks.filter(t => t.length === 0).length).toBeGreaterThan(3);
        // ...and over the run it uses most of its bag.
        expect(new Set(ticks.flat()).size).toBeGreaterThanOrEqual(6);
    });
});

describe('proportional: it answers, then stops (the useless box)', () => {
    it('pays what an incursion is worth, then does nothing more until the next one', () => {
        daemon.restore({ ...freshState(), suspicion: 200, stage: 'hunting' });
        mem.write('rules.js', ['hardDropPoints'], 1e36, player); // one incursion
        const owed = daemon.state.debt;
        expect(owed).toBeGreaterThan(0);
        for (let i = 0; i < 30 && daemon.state.debt >= 1; i++) daemon.tickNow();
        expect(daemon.state.debt).toBeLessThan(1); // paid
        const acts = mem.log.filter(r => r.actor === 'daemon').length;
        expect(acts).toBeGreaterThan(0);
        for (let i = 0; i < 30; i++) daemon.tickNow();
        expect(mem.log.filter(r => r.actor === 'daemon').length).toBe(acts); // and then it stops
    });

    it('a bigger incursion gets a bigger answer', () => {
        const answer = (value: number) => {
            const m = new Memory();
            m.define('rules.js', DEFAULT_RULES);
            m.define('pieces.js', DEFAULT_PIECES);
            const d = new Daemon({ memory: m, handle: () => 'dusty', rng: seededRandom(11) });
            d.restore({ ...freshState(), suspicion: 50, stage: 'watching' });
            m.write('rules.js', ['hardDropPoints'], value, player);
            for (let i = 0; i < 40; i++) d.tickNow();
            d.dispose();
            return m.log.filter(r => r.actor === 'daemon').length;
        };
        expect(answer(1e36)).toBeGreaterThan(answer(100));
    });

    it('a small poke is not worth answering at all', () => {
        daemon.restore({ ...freshState(), suspicion: 50, stage: 'watching' });
        mem.write('rules.js', ['ghostAlpha'], 0.3, player);
        for (let i = 0; i < 10; i++) daemon.tickNow();
        expect(mem.log.filter(r => r.actor === 'daemon')).toHaveLength(0);
    });
});

describe('the bag of tricks', () => {
    const ctx = (rng = seededRandom(3)): TrickContext => ({ memory: mem, rng, focus: 'rules.js', lastEdit: null, handle: 'dusty', playerActive: true, spoken: {} });

    it('asleep plays nothing; hunting can use everything', () => {
        expect(playTurn(ctx(), 'asleep', 8, [])).toEqual([]);
        const ids = new Set<string>();
        for (let seed = 0; seed < 60; seed++) {
            const m = new Memory();
            m.define('rules.js', DEFAULT_RULES);
            m.define('pieces.js', DEFAULT_PIECES);
            m.write('rules.js', ['corruptGravityMs'], 9000, player);
            const edit = m.log.at(-1)!;
            playTurn({ memory: m, rng: seededRandom(seed), focus: 'rules.js', lastEdit: edit, handle: 'dusty', playerActive: true, spoken: {} }, 'hunting', 8, []).forEach(p => ids.add(p.id));
        }
        expect([...ids].sort()).toEqual(TRICKS.map(t => t.id).sort());
    });

    it('does not choose the same way every time', () => {
        const firsts = new Set<string>();
        for (let seed = 0; seed < 30; seed++) {
            const m = new Memory();
            m.define('rules.js', DEFAULT_RULES);
            m.define('pieces.js', DEFAULT_PIECES);
            const played = playTurn({ memory: m, rng: seededRandom(seed), focus: 'rules.js', lastEdit: null, handle: 'dusty', playerActive: true, spoken: {} }, 'watching', 3, []);
            if (played[0]) firsts.add(played[0].id);
        }
        expect(firsts.size).toBeGreaterThan(1);
    });

    it('the cursed catalog is legal: it saves, fits the board, and is miserable', () => {
        expect(() => mem.replace('pieces.js', CURSED_PIECES, DAEMON)).not.toThrow();
        expect(mem.warnings()).toEqual([]);
    });
});

describe('comments it leaves', () => {
    it('show at the top of the file in its hand, survive the player editing the file, and replay', () => {
        mem.annotate('rules.js', 'better.', DAEMON);
        mem.write('rules.js', ['ghostAlpha'], 0.2, player); // the player edits the file
        expect(mem.annotations('rules.js').map(a => a.text)).toEqual(['better.']);
        expect(mem.verify()).toEqual([]);

        const copy = new Memory();
        copy.define('rules.js', DEFAULT_RULES);
        copy.define('pieces.js', DEFAULT_PIECES);
        const report = copy.restore(JSON.parse(JSON.stringify(mem.snapshot())));
        expect(report.tampered).toEqual([]);
        expect(copy.annotations('rules.js').map(a => [a.author, a.text])).toEqual([['daemon', 'better.']]);
    });

    it('deleting its comment from the save is tampering', () => {
        mem.annotate('rules.js', 'no.', DAEMON);
        const snap = JSON.parse(JSON.stringify(mem.snapshot()));
        snap.files['rules.js'].annotations = [];
        const copy = new Memory();
        copy.define('rules.js', DEFAULT_RULES);
        copy.define('pieces.js', DEFAULT_PIECES);
        expect(copy.restore(snap).tampered).toEqual(['rules.js']);
    });

    it('cannot break out of its comment', () => {
        mem.annotate('rules.js', 'a */ export default {}; /* b\nnext line', DAEMON);
        const text = mem.annotations('rules.js')[0]!.text;
        expect(text).not.toContain('*/');
        expect(text).not.toContain('\n');
    });

    it('need write permission', () => {
        mem.chmod('rules.js', 0o644, DAEMON);
        expect(() => mem.annotate('rules.js', 'hi', player)).toThrow(PermissionError);
    });
});

describe('state survives a save', () => {
    it('round-trips, and garbage starts fresh', () => {
        mem.write('rules.js', ['hardDropPoints'], 1e20, player);
        lockPieces(TUNING.piecesPerTick * 3);
        const saved = JSON.parse(JSON.stringify(daemon.snapshot()));
        const d2 = new Daemon({ memory: mem, handle: () => 'dusty' });
        d2.restore(saved);
        expect(d2.state.suspicion).toBe(daemon.state.suspicion);
        expect(d2.state.stage).toBe(daemon.state.stage);
        d2.restore({ v: 1, heat: -5 });
        expect(d2.state).toEqual(freshState());
        d2.dispose();
    });
});
