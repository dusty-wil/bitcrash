import { describe, expect, it } from 'vitest';
import { DEFAULT_PIECES } from '../data/pieces';
import { DEFAULT_RULES } from '../data/rules';
import { bus } from './events';
import { DAEMON, Memory, PLAYER, type Writer } from './memory';
import { decode, encode, MACHINE_KEY, Persistence, RUN_KEY, type RunSource } from './persistence';
import type { KeyValueStore } from './profile';

const player: Writer = { actor: 'player', as: PLAYER };

function store(): KeyValueStore & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: k => void data.delete(k) };
}

function memory(): Memory {
    const m = new Memory();
    m.define('rules.js', DEFAULT_RULES);
    m.define('pieces.js', DEFAULT_PIECES);
    return m;
}

function fakeRun(initial: unknown = null): RunSource & { state: unknown } {
    return {
        state: initial,
        snapshot() {
            return this.state;
        },
        restore(s) {
            if (typeof s !== 'object' || s === null || (s as { ok?: boolean }).ok !== true) return false;
            this.state = s;
            return true;
        },
    };
}

function setup(s = store(), run = fakeRun(), mem = memory()) {
    let history: string[] = [];
    const p = new Persistence({ memory: mem, run, history: { get: () => history, set: h => (history = h as string[]) }, profileId: () => 'id-1', store: s });
    return { p, s, run, mem, history: () => history };
}

describe('encode/decode', () => {
    it('keeps Infinity and NaN (plain JSON would turn the best scores into null)', () => {
        const v = decode(encode({ score: Infinity, low: -Infinity, broke: NaN, ok: 1e300 })) as Record<string, number>;
        expect(v.score).toBe(Infinity);
        expect(v.low).toBe(-Infinity);
        expect(v.broke).toBeNaN();
        expect(v.ok).toBe(1e300);
    });
});

describe('machine tier', () => {
    it('round-trips files, permissions, log and terminal history', () => {
        const a = setup();
        a.mem.write('rules.js', ['corruptGravityMs'], 9000, player);
        a.mem.chmod('rules.js', 0o644, DAEMON);
        let history = ['ls -al', 'edit rules.js'];
        const p = new Persistence({ memory: a.mem, run: fakeRun(), history: { get: () => history, set: h => (history = h as string[]) }, profileId: () => 'id-1', store: a.s });
        p.saveMachine();

        const b = setup(a.s);
        const report = b.p.loadMachine();
        expect(report?.tampered).toEqual([]);
        expect(b.mem.read('rules.js').corruptGravityMs).toBe(9000);
        expect(b.mem.stat('rules.js').mode).toBe(0o644);
        expect(b.mem.log.map(r => r.kind)).toEqual(['write', 'chmod']);
        expect(b.history()).toEqual(['ls -al', 'edit rules.js']);
        expect(b.p.history).toEqual([]);
    });

    it('an edited save loads, is caught, and becomes an incident that survives the next save', () => {
        const a = setup();
        a.mem.write('rules.js', ['ghostAlpha'], 0.3, player);
        a.p.saveMachine();
        const raw = decode(a.s.data.get(MACHINE_KEY)!) as { memory: { files: Record<string, { data: { linePoints: number[] } }> } };
        raw.memory.files['rules.js']!.data.linePoints = [0, 1e300, 1e300, 1e300, 1e300];
        a.s.data.set(MACHINE_KEY, encode(raw));

        const b = setup(a.s);
        expect(b.p.loadMachine()?.tampered).toEqual(['rules.js']);
        expect(b.mem.read('rules.js').linePoints[1]).toBe(1e300);
        expect(b.p.history).toMatchObject([{ kind: 'files-tampered', detail: 'rules.js' }]);

        b.p.saveMachine();
        const c = setup(b.s);
        expect(c.p.loadMachine()?.tampered).toEqual([]); // explained by the tamper record now
        expect(c.p.history).toMatchObject([{ kind: 'files-tampered' }]); // and the incident is remembered
    });

    it('ignores saves from another version or garbage', () => {
        const s = store();
        s.setItem(MACHINE_KEY, '{"v":99}');
        expect(setup(s).p.loadMachine()).toBeNull();
        s.setItem(MACHINE_KEY, 'not json');
        expect(setup(s).p.loadMachine()).toBeNull();
    });

    it('coalesces a burst of writes into one save', async () => {
        const a = setup();
        let saves = 0;
        const orig = a.s.setItem;
        a.s.setItem = (k, v) => {
            saves++;
            orig(k, v);
        };
        a.p.bind();
        a.mem.write('rules.js', ['ghostAlpha'], 0.2, player);
        a.mem.write('rules.js', ['ghostAlpha'], 0.3, player);
        a.mem.write('rules.js', ['ghostAlpha'], 0.4, player);
        await new Promise(r => setTimeout(r, 300));
        expect(saves).toBe(1);
    });
});

describe('run tier', () => {
    it('round-trips a run, keeping an overflowed score', () => {
        const a = setup(store(), fakeRun({ ok: true, score: Infinity }));
        a.p.saveRun();
        const run = fakeRun();
        const b = setup(a.s, run);
        expect(b.p.loadRun()).toBe(true);
        expect(run.state).toEqual({ ok: true, score: Infinity });
        expect(b.p.history).toEqual([]);
    });

    it('a hand-edited run still loads, but the checksum catches it', () => {
        const a = setup(store(), fakeRun({ ok: true, score: 100 }));
        a.p.saveRun();
        const raw = decode(a.s.data.get(RUN_KEY)!) as { run: { score: number } };
        raw.run.score = 1e30;
        a.s.data.set(RUN_KEY, encode(raw));

        let fired = 0;
        const off = bus.on('run:tampered', () => fired++);
        const run = fakeRun();
        const b = setup(a.s, run);
        expect(b.p.loadRun()).toBe(true);
        off();
        expect((run.state as { score: number }).score).toBe(1e30);
        expect(fired).toBe(1);
        expect(b.p.history).toMatchObject([{ kind: 'run-tampered' }]);
    });

    it('a run save from another profile counts as tampered', () => {
        const a = setup(store(), fakeRun({ ok: true }));
        a.p.saveRun();
        const p = new Persistence({ memory: memory(), run: fakeRun(), history: { get: () => [], set: () => {} }, profileId: () => 'someone-else', store: a.s });
        expect(p.loadRun()).toBe(true);
        expect(p.history).toMatchObject([{ kind: 'run-tampered' }]);
    });

    it('a run that is not a run is discarded, and noted', () => {
        const s = store();
        s.setItem(RUN_KEY, encode({ v: 1, run: { ok: false }, sum: 'x' }));
        const b = setup(s);
        expect(b.p.loadRun()).toBe(false);
        expect(s.data.has(RUN_KEY)).toBe(false);
        expect(b.p.history).toMatchObject([{ kind: 'run-rejected' }]);
    });

    it('nothing to save when no run is in progress', () => {
        const a = setup();
        a.p.saveRun();
        expect(a.s.data.has(RUN_KEY)).toBe(false);
    });
});

describe('storage that throws', () => {
    it('never breaks the game', () => {
        const broken: KeyValueStore = {
            getItem: () => {
                throw new Error('blocked');
            },
            setItem: () => {
                throw new Error('quota');
            },
            removeItem: () => {
                throw new Error('blocked');
            },
        };
        const { p } = setup(broken as never, fakeRun({ ok: true }));
        expect(() => {
            p.loadMachine();
            p.loadRun();
            p.flush();
            p.reset();
        }).not.toThrow();
    });
});
