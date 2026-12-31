import { describe, expect, it } from 'vitest';
import type { KeyValueStore } from '../lib/storage';
import { checkHandle, createProfile, loadProfile, recordLogin, saveProfile } from './profile';

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('checkHandle', () => {
    it.each([
        ['dusty', 'dusty'],
        ['  Dusty ', 'dusty'],
        ['_neo', '_neo'],
        ['case-1', 'case-1'],
    ])('accepts %j as %s', (input, handle) => {
        expect(checkHandle(input)).toEqual({ ok: true, handle });
    });

    it.each([
        ['', 'empty'],
        ['root', 'reserved'],
        ['DAEMON', 'reserved'],
        ['1dusty', 'invalid'],
        ['dusty williams', 'invalid'],
        ['a'.repeat(17), 'invalid'],
        ['dü', 'invalid'],
    ])('rejects %j (%s)', (input, reason) => {
        expect(checkHandle(input)).toMatchObject({ ok: false, reason });
    });

    it('answers root like a real login prompt would', () => {
        expect(checkHandle('root')).toMatchObject({ message: 'Login incorrect' });
    });
});

describe('profile storage', () => {
    it('round-trips, and the first login has no "last login"', () => {
        const store = memoryStore();
        const created = createProfile('dusty', 1000);
        const first = recordLogin(created, 2000, 'chrome/linux');
        expect(first.previous).toBeNull();
        saveProfile(first.profile, store);

        const loaded = loadProfile(store)!;
        expect(loaded.handle).toBe('dusty');
        expect(loaded.id).toBe(created.id);
        const second = recordLogin(loaded, 3000, 'firefox/mac');
        expect(second.previous).toEqual({ at: 2000, from: 'chrome/linux' });
        expect(second.profile.logins).toBe(2);
    });

    it('ids are random, not derived from anything', () => {
        expect(createProfile('a').id).not.toBe(createProfile('a').id);
    });

    it('ignores corrupt or tampered data instead of crashing', () => {
        const store = memoryStore();
        store.setItem('bitcrash.profile', '{not json');
        expect(loadProfile(store)).toBeNull();
        store.setItem('bitcrash.profile', JSON.stringify({ v: 1, id: 'x', handle: 'root' }));
        expect(loadProfile(store)).toBeNull();
    });

    it('survives storage that throws', () => {
        const broken: KeyValueStore = {
            getItem: () => {
                throw new Error('blocked');
            },
            setItem: () => {
                throw new Error('blocked');
            },
        };
        expect(loadProfile(broken)).toBeNull();
        expect(() => saveProfile(createProfile('dusty'), broken)).not.toThrow();
    });
});
