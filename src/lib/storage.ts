/** The subset of Web Storage we use, so tests can pass an in-memory store. */
export interface KeyValueStore {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem?(key: string): void;
}

/**
 * `localStorage`, or null where it doesn't exist or throws on access (privacy modes,
 * disabled storage, some sandboxed iframes). Callers must treat null as "don't persist".
 */
export function safeLocalStorage(): KeyValueStore | null {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
        return null;
    }
}
