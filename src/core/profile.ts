import { randomId } from '../lib/random';
import { safeLocalStorage, type KeyValueStore } from '../lib/storage';

export type { KeyValueStore } from '../lib/storage';

/**
 * Who is playing, across visits. The seed of the "machine tier" in the persistence plan.
 *
 * Identity is the handle the player types at the `login:` prompt plus a random id made
 * here. It is deliberately NOT derived from device details (fingerprinting): that breaks
 * on every browser update and is the kind of tracking browsers fight. Restoring after
 * cleared site data is the session key's job (see docs/plans).
 */

export interface LoginRecord {
    at: number;
    /** Human-readable host summary, e.g. "chrome/linux". */
    from: string;
}

export interface Profile {
    v: 1;
    /** Random, local, stable. Not a fingerprint. */
    id: string;
    handle: string;
    createdAt: number;
    logins: number;
    /** The previous session's login, shown as "Last login:" (null on the very first). */
    lastLogin: LoginRecord | null;
}

export const PROFILE_KEY = 'bitcrash.profile';

/** Unix-ish usernames, like `useradd` accepts: lowercase, starts with a letter or _, 1-16 chars. */
const HANDLE = /^[a-z_][a-z0-9_-]{0,15}$/;
/** Accounts that already exist on this machine. Trying one at login is noted (later: by the daemon). */
export const RESERVED_HANDLES = new Set(['root', 'daemon', 'sys', 'nobody']);

export type HandleCheck = { ok: true; handle: string } | { ok: false; reason: 'empty' | 'invalid' | 'reserved'; message: string };

/** Normalize (trim, lowercase) and check a typed handle. Messages are what a login prompt would say. */
export function checkHandle(input: string): HandleCheck {
    const handle = input.trim().toLowerCase();
    if (handle === '') return { ok: false, reason: 'empty', message: '' };
    if (RESERVED_HANDLES.has(handle)) return { ok: false, reason: 'reserved', message: 'Login incorrect' };
    if (!HANDLE.test(handle)) {
        return { ok: false, reason: 'invalid', message: 'login: invalid name: use a-z, 0-9, _ or -, start with a letter, 16 max' };
    }
    return { ok: true, handle };
}


export function loadProfile(store: KeyValueStore | null = safeLocalStorage()): Profile | null {
    try {
        const raw = store?.getItem(PROFILE_KEY);
        if (!raw) return null;
        const p = JSON.parse(raw) as Partial<Profile>;
        if (p.v !== 1 || typeof p.id !== 'string' || typeof p.handle !== 'string' || !checkHandle(p.handle).ok) return null;
        return {
            v: 1,
            id: p.id,
            handle: p.handle,
            createdAt: Number(p.createdAt) || Date.now(),
            logins: Number(p.logins) || 0,
            lastLogin: p.lastLogin && typeof p.lastLogin.at === 'number' ? { at: p.lastLogin.at, from: String(p.lastLogin.from ?? '') } : null,
        };
    } catch {
        return null;
    }
}

export function saveProfile(p: Profile, store: KeyValueStore | null = safeLocalStorage()): void {
    try {
        store?.setItem(PROFILE_KEY, JSON.stringify(p));
    } catch {
        // Storage full or blocked: the session still works, it just won't be remembered.
    }
}

export function createProfile(handle: string, now = Date.now()): Profile {
    return { v: 1, id: randomId(), handle, createdAt: now, logins: 0, lastLogin: null };
}

/**
 * Start a session: returns the login to show as "Last login" (the previous one, if any)
 * and the updated profile to save.
 */
export function recordLogin(p: Profile, now: number, from: string): { previous: LoginRecord | null; profile: Profile } {
    return { previous: p.lastLogin, profile: { ...p, logins: p.logins + 1, lastLogin: { at: now, from } } };
}

