import { describe, expect, it } from 'vitest';
import { DEFAULT_PIECES } from '../data/pieces';
import { DEFAULT_RULES } from '../data/rules';
import { bus } from './events';
import { DAEMON, Memory, PLAYER, type Writer } from './memory';
import { decodeJson as decode, encodeJson as encode } from '../lib/json';
import type { KeyValueStore } from '../lib/storage';
import { MACHINE_KEY, Persistence, RUN_KEY, type RunSource } from './persistence';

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

describe('outside changes win', () => {
    function booted(s = store()) {
        let flagged: string | null = null;
        const off = bus.on('persistence:paused', ({ reason }) => (flagged = reason));
        const run = fakeRun({ ok: true, score: 1 });
        const a = setup(s, run);
        a.p.loadMachine();
        a.p.loadRun();
        return { ...a, run, reason: () => flagged, off };
    }

    it('clearing site data while the game is open is respected: nothing is written back', () => {
        const a = booted();
        a.mem.write('rules.js', ['corruptGravityMs'], 9999, player);
        a.p.flush();
        expect(a.s.data.has(MACHINE_KEY)).toBe(true);

        a.s.data.clear(); // the player clears site data
        a.mem.write('rules.js', ['ghostAlpha'], 0.3, player);
        a.p.flush(); // e.g. pagehide on reload
        expect([...a.s.data.keys()]).toEqual([]);
        expect(a.p.paused).toBe('external-change');
        expect(a.reason()).toBe('external-change');
        a.off();
    });

    it('editing the save in DevTools while the game is open is not overwritten (the next load sees the edit)', () => {
        const a = booted();
        a.p.flush();
        const edited = a.s.data.get(MACHINE_KEY)!.replace('"corruptGravityMs":3200', '"corruptGravityMs":3600000');
        a.s.data.set(MACHINE_KEY, edited);
        a.p.flush();
        expect(a.s.data.get(MACHINE_KEY)).toBe(edited);

        const b = setup(a.s);
        expect(b.p.loadMachine()?.tampered).toEqual(['rules.js']); // and it's caught on load
        a.off();
    });

    it('two tabs never clobber each other: the first to save keeps saving, the other stands down', () => {
        const s = store();
        const tab1 = booted(s);
        const tab2 = booted(s);
        tab1.p.flush(); // tab 1 saves first
        const saved = s.data.get(MACHINE_KEY);
        tab2.mem.write('rules.js', ['ghostAlpha'], 0.9, player);
        tab2.p.flush(); // tab 2 finds the save changed under it: stands down, writes nothing
        expect(tab2.p.paused).toBe('external-change');
        expect(s.data.get(MACHINE_KEY)).toBe(saved);
        tab1.p.flush(); // tab 1 is still in charge
        expect(tab1.p.paused).toBeNull();
        tab1.off();
        tab2.off();
    });

    it('its own changes are not mistaken for outside ones', () => {
        const a = booted();
        for (let i = 0; i < 5; i++) {
            a.mem.write('rules.js', ['ghostAlpha'], i / 10, player);
            a.p.flush();
        }
        a.p.clearRun(); // game over
        a.p.saveRun(); // new run
        expect(a.p.paused).toBeNull();
        expect(a.s.data.has(RUN_KEY)).toBe(true);
        a.off();
    });

    it('reset() wipes machine, run and profile, and nothing is saved after it', () => {
        const a = booted();
        a.s.data.set('bitcrash.profile', '{"v":1}');
        a.p.flush();
        a.p.reset();
        a.mem.write('rules.js', ['ghostAlpha'], 0.5, player);
        a.p.flush();
        expect([...a.s.data.keys()]).toEqual([]);
        expect(a.p.paused).toBe('reset');
        a.off();
    });
});
