import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PIECES } from '../data/pieces';
import { DEFAULT_RULES } from '../data/rules';
import { bus } from './events';
import { DAEMON, LOG_LIMIT, Memory, PermissionError, PLAYER, ROOT, SYS, ValidationError, type Writer } from './memory';

const player: Writer = { actor: 'player', as: PLAYER };
/** A player who has escalated: root permissions, still the player to the daemon. */
const rootPlayer: Writer = { actor: 'player', as: ROOT };

let mem: Memory;
beforeEach(() => {
    mem = new Memory();
    mem.define('rules.js', DEFAULT_RULES);
    mem.define('pieces.js', DEFAULT_PIECES);
});

function capture<E extends 'memory:write' | 'memory:meta' | 'memory:denied'>(event: E) {
    const seen: unknown[] = [];
    const off = bus.on(event, e => seen.push(e));
    return { seen, off };
}

describe('reads', () => {
    it('are frozen, so nothing can bypass the gateway', () => {
        const rules = mem.read('rules.js');
        expect(() => {
            (rules as { cols: number }).cols = 99;
        }).toThrow(TypeError);
        expect(() => (mem.read('pieces.js')[0]!.cells as unknown[]).push([1, 1])).toThrow(TypeError);
        expect(mem.read('rules.js').cols).toBe(10);
    });

    it('define copies its input, so mutating the default does not leak in', () => {
        const defaults = structuredClone(DEFAULT_RULES);
        const m = new Memory();
        m.define('rules.js', defaults);
        defaults.cols = 30;
        expect(m.read('rules.js').cols).toBe(10);
    });

    it('define rejects invalid defaults', () => {
        expect(() => new Memory().define('rules.js', { ...DEFAULT_RULES, cols: 0 })).toThrow(ValidationError);
    });
});

describe('writes', () => {
    it('set a nested value and are visible on the next read', () => {
        mem.write('rules.js', ['corruptChance'], 0.5, player);
        expect(mem.read('rules.js').corruptChance).toBe(0.5);
        mem.write('pieces.js', [0, 'color'], '#123456', player);
        expect(mem.read('pieces.js')[0]!.color).toBe('#123456');
    });

    it('can append to an array by writing at its length', () => {
        const piece = { name: 'X', color: '#ffffff', glow: '255,255,255', cells: [[0, 0]] };
        mem.write('pieces.js', [DEFAULT_PIECES.length], piece, player);
        expect(mem.read('pieces.js')).toHaveLength(DEFAULT_PIECES.length + 1);
    });

    it('are atomic: an invalid write changes nothing', () => {
        const before = mem.read('pieces.js');
        const { seen, off } = capture('memory:denied');
        expect(() => mem.write('pieces.js', [0, 'cells'], [], player)).toThrow(ValidationError);
        off();
        expect(mem.read('pieces.js')).toBe(before);
        expect(mem.log).toHaveLength(0);
        expect(seen).toMatchObject([{ file: 'pieces.js', reason: 'invalid', actor: 'player' }]);
    });

    it('reject paths whose parent does not exist', () => {
        expect(() => mem.write('rules.js', ['nope', 'deeper'], 1, player)).toThrow(ValidationError);
    });

    it('update mtime and lastWriter', () => {
        const old = mem.stat('rules.js').mtime;
        mem.write('rules.js', ['ghostAlpha'], 0.3, player);
        expect(mem.stat('rules.js').lastWriter).toBe('player');
        expect(mem.stat('rules.js').mtime.getTime()).toBeGreaterThanOrEqual(old.getTime());
    });

    it('emit memory:write with before/after', () => {
        const { seen, off } = capture('memory:write');
        mem.write('rules.js', ['corruptGravityMs'], 9000, player);
        off();
        expect(seen).toMatchObject([{ kind: 'write', file: 'rules.js', path: ['corruptGravityMs'], before: 3200, after: 9000, actor: 'player', user: 'player' }]);
    });

    it('replace swaps the whole file and validates it', () => {
        mem.replace('pieces.js', [DEFAULT_PIECES[0]!], player);
        expect(mem.read('pieces.js')).toHaveLength(1);
        expect(() => mem.replace('rules.js', {} as never, player)).toThrow(ValidationError);
    });
});

describe('permissions', () => {
    it('player writes through the group bit by default', () => {
        expect(mem.canWrite('rules.js', PLAYER)).toBe(true);
    });

    it('removing group write locks the player out, and says so', () => {
        mem.chmod('rules.js', 0o644, DAEMON);
        const { seen, off } = capture('memory:denied');
        expect(() => mem.write('rules.js', ['ghostAlpha'], 0.5, player)).toThrow(PermissionError);
        off();
        expect(mem.read('rules.js').ghostAlpha).toBe(DEFAULT_RULES.ghostAlpha);
        expect(seen).toMatchObject([{ reason: 'permission', actor: 'player' }]);
    });

    it('chown to daemon + group daemon locks the player out of reading too, given no other-read bit', () => {
        mem.chown('rules.js', 'daemon', 'daemon', DAEMON);
        mem.chmod('rules.js', 0o600, DAEMON);
        expect(mem.canRead('rules.js', PLAYER)).toBe(false);
        expect(mem.canRead('rules.js', ROOT)).toBe(true);
    });

    it('only root may chown', () => {
        expect(() => mem.chown('rules.js', 'player', undefined, player)).toThrow(PermissionError);
        mem.chown('rules.js', 'player', undefined, SYS);
        expect(mem.stat('rules.js').owner).toBe('player');
    });

    it('only the owner or root may chmod', () => {
        expect(() => mem.chmod('rules.js', 0o666, player)).toThrow(PermissionError);
        mem.chown('rules.js', 'player', undefined, SYS);
        mem.chmod('rules.js', 0o600, player);
        expect(mem.stat('rules.js').mode).toBe(0o600);
    });

    it('a player who became root writes anywhere but is still logged as the player', () => {
        mem.chmod('rules.js', 0o600, DAEMON);
        mem.chown('rules.js', 'daemon', 'daemon', DAEMON);
        mem.write('rules.js', ['ghostAlpha'], 0.4, rootPlayer);
        expect(mem.log.at(-1)).toMatchObject({ actor: 'player', user: 'root' });
    });

    it('chmod and chown emit memory:meta and are logged', () => {
        const { seen, off } = capture('memory:meta');
        mem.chmod('rules.js', 0o644, DAEMON);
        mem.chown('rules.js', 'daemon', undefined, DAEMON);
        off();
        expect(seen).toMatchObject([
            { kind: 'chmod', before: 0o664, after: 0o644, actor: 'daemon' },
            { kind: 'chown', before: 'sys:player', after: 'daemon:player', actor: 'daemon' },
        ]);
        expect(mem.log.map(r => r.kind)).toEqual(['chmod', 'chown']);
    });
});

describe('write log', () => {
    it('records snapshots that later writes cannot change', () => {
        mem.write('pieces.js', [0, 'cells'], [[0, 0], [1, 0]], player);
        mem.write('pieces.js', [0, 'cells'], [[0, 0]], player);
        expect(mem.log[0]!.after).toEqual([[0, 0], [1, 0]]);
        expect(Object.isFrozen(mem.log[0])).toBe(true);
    });

    it(`keeps the newest ${LOG_LIMIT}`, () => {
        for (let i = 0; i < LOG_LIMIT + 10; i++) mem.write('rules.js', ['ghostAlpha'], (i % 10) / 10, player);
        expect(mem.log).toHaveLength(LOG_LIMIT);
        expect(mem.log.at(-1)!.after).toBe(((LOG_LIMIT + 9) % 10) / 10);
    });
});

describe('apply (batched edits)', () => {
    it('validates only the final state, so a batch may pass through invalid steps', () => {
        // Deleting every cell then adding new ones: invalid halfway, valid at the end.
        const ops = [
            { op: 'set' as const, path: [0, 'cells'], value: [] },
            { op: 'insert' as const, path: [0, 'cells', 0], value: [0, 0] },
        ];
        mem.apply('pieces.js', ops, player);
        expect(mem.read('pieces.js')[0]!.cells).toEqual([[0, 0]]);
    });

    it('logs and emits one record per op, with the right kind', () => {
        const { seen, off } = capture('memory:write');
        mem.apply('pieces.js', [
            { op: 'delete', path: [6] },
            { op: 'set', path: [0, 'color'], value: '#000000' },
        ], player);
        off();
        expect(seen).toMatchObject([
            { kind: 'delete', path: [6], before: { name: 'L' }, after: undefined },
            { kind: 'write', path: [0, 'color'], before: '#00ffff', after: '#000000' },
        ]);
    });

    it('is all-or-nothing when one op cannot apply', () => {
        expect(() => mem.apply('pieces.js', [
            { op: 'set', path: [0, 'color'], value: '#000000' },
            { op: 'delete', path: [99] },
        ], player)).toThrow(ValidationError);
        expect(mem.read('pieces.js')[0]!.color).toBe('#00ffff');
        expect(mem.log).toHaveLength(0);
    });

    it('a piece too big for the board saves, but returns a warning and emits memory:flagged', () => {
        const wide = { name: 'WIDE', color: '#ffffff', glow: '255,255,255', cells: Array.from({ length: 12 }, (_, x) => [x, 0]) };
        const { seen, off } = capture('memory:flagged' as 'memory:write');
        const result = mem.write('pieces.js', [DEFAULT_PIECES.length], wide, player);
        off();
        expect(mem.read('pieces.js')).toHaveLength(DEFAULT_PIECES.length + 1);
        expect(result.warnings.map(w => w.message)).toEqual(['"WIDE" is 12 wide, board is 10: it will never spawn']);
        expect(seen).toMatchObject([{ file: 'pieces.js', actor: 'player' }]);
    });

    it('an empty batch changes nothing and logs nothing', () => {
        const before = mem.stat('rules.js').mtime;
        mem.apply('rules.js', [], player);
        expect(mem.stat('rules.js').mtime).toBe(before);
        expect(mem.log).toHaveLength(0);
    });
});

describe('red flags', () => {
    const wide = { name: 'WIDE', color: '#ffffff', glow: '255,255,255', cells: Array.from({ length: 12 }, (_, x) => [x, 0]) };

    it('are reported once, when introduced, not again on every later save', () => {
        let flags = 0;
        const off = bus.on('memory:flagged', () => flags++);
        expect(mem.write('pieces.js', [DEFAULT_PIECES.length], wide, player).warnings).toHaveLength(1);
        expect(mem.write('rules.js', ['ghostAlpha'], 0.3, player).warnings).toEqual([]);
        off();
        expect(flags).toBe(1);
        expect(mem.warnings()).toHaveLength(1);
    });

    it('shrinking the board flags pieces from the rules side too', () => {
        const five = { name: 'FIVE', color: '#ffffff', glow: '255,255,255', cells: Array.from({ length: 5 }, (_, x) => [x, 0]) };
        expect(mem.write('pieces.js', [DEFAULT_PIECES.length], five, player).warnings).toEqual([]);
        const result = mem.write('rules.js', ['cols'], 4, player);
        expect(result.warnings.map(w => w.message)).toEqual(['"FIVE" is 5 wide, board is 4: it will never spawn']);
    });
});

describe('integrity: baseline + log replay', () => {
    const fresh = () => {
        const m = new Memory();
        m.define('rules.js', DEFAULT_RULES);
        m.define('pieces.js', DEFAULT_PIECES);
        return m;
    };

    it('a fresh memory verifies', () => {
        expect(mem.verify()).toEqual([]);
    });

    it('every kind of legitimate change still verifies', () => {
        mem.write('rules.js', ['corruptGravityMs'], 9000, player);
        mem.apply('pieces.js', [
            { op: 'delete', path: [2] },
            { op: 'insert', path: [0], value: { name: 'X', color: '#ffffff', glow: '255,255,255', cells: [[0, 0], [3, 3]] } },
            { op: 'set', path: [1, 'color'], value: '#123456' },
        ], player);
        mem.chmod('rules.js', 0o644, DAEMON);
        mem.chown('pieces.js', 'daemon', 'daemon', DAEMON);
        mem.replace('rules.js', { ...DEFAULT_RULES, cols: 12 }, SYS);
        expect(mem.verify()).toEqual([]);
    });

    it('still verifies after old records roll off the log (the baseline rolls forward)', () => {
        for (let i = 0; i < LOG_LIMIT + 50; i++) mem.write('rules.js', ['linePoints', 1], 100 + i, player);
        mem.chmod('rules.js', 0o600, DAEMON);
        expect(mem.log).toHaveLength(LOG_LIMIT);
        expect(mem.verify()).toEqual([]);
    });

    it('a snapshot round-trips into a new memory and verifies', () => {
        mem.write('rules.js', ['ghostAlpha'], 0.4, player);
        mem.chown('rules.js', 'daemon', undefined, DAEMON);
        const snap = JSON.parse(JSON.stringify(mem.snapshot()));

        const m = fresh();
        const report = m.restore(snap);
        expect(report).toEqual({ restored: ['pieces.js', 'rules.js'], rejected: [], tampered: [] });
        expect(m.read('rules.js').ghostAlpha).toBe(0.4);
        expect(m.stat('rules.js').owner).toBe('daemon');
        expect(m.log.map(r => r.kind)).toEqual(['write', 'chown']);
        expect(m.log[0]!.at).toBeInstanceOf(Date);
    });

    it('catches a save edited outside the game, keeps the edit, and logs it as tamper', () => {
        mem.write('rules.js', ['ghostAlpha'], 0.4, player);
        const snap = JSON.parse(JSON.stringify(mem.snapshot()));
        snap.files['rules.js'].data.corruptGravityMs = 3_600_000; // the obvious cheat: edit localStorage

        const m = fresh();
        const { seen, off } = capture('memory:tampered' as 'memory:write');
        const report = m.restore(snap);
        off();
        expect(report.tampered).toEqual(['rules.js']);
        expect(m.read('rules.js').corruptGravityMs).toBe(3_600_000); // the hack stands
        expect(m.log.at(-1)).toMatchObject({ kind: 'tamper', file: 'rules.js', user: 'unknown' });
        expect(seen).toMatchObject([{ files: ['rules.js'], when: 'restore' }]);
        expect(m.verify()).toEqual([]); // ...and is now explained by the log, so it isn't reported twice
    });

    it('catches edited permissions too (e.g. giving yourself write access back)', () => {
        mem.chmod('rules.js', 0o644, DAEMON);
        const snap = JSON.parse(JSON.stringify(mem.snapshot()));
        snap.files['rules.js'].meta.mode = 0o666;
        const m = fresh();
        expect(m.restore(snap).tampered).toEqual(['rules.js']);
        expect(m.stat('rules.js').mode).toBe(0o666);
    });

    it('catches a deleted log entry', () => {
        mem.write('rules.js', ['ghostAlpha'], 0.4, player);
        const snap = JSON.parse(JSON.stringify(mem.snapshot()));
        snap.log = [];
        expect(fresh().restore(snap).tampered).toEqual(['rules.js']);
    });

    it('rejects invalid saved contents, keeps the default, and flags it', () => {
        const snap = JSON.parse(JSON.stringify(mem.snapshot()));
        snap.files['pieces.js'].data[0].cells = [];
        const m = fresh();
        const report = m.restore(snap);
        expect(report.rejected).toEqual(['pieces.js']);
        expect(m.read('pieces.js')).toEqual(DEFAULT_PIECES);
    });

    it('survives garbage without throwing', () => {
        for (const junk of [null, 42, 'x', { files: 5, log: 'nope' }, { files: { 'rules.js': { data: null } }, log: [{ kind: 'nuke' }] }]) {
            const m = fresh();
            expect(() => m.restore(junk)).not.toThrow();
            expect(m.read('rules.js')).toEqual(DEFAULT_RULES);
        }
    });
});
