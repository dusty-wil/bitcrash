import type { PieceDef, Rules } from '../types';
import { bus } from './events';

/**
 * MEMORY — the single live source of truth for everything hackable.
 *
 * Rules:
 *  1. Systems read from memory at the moment they need a value. Never cache a copy.
 *  2. Every change goes through `write` / `replace`, tagged with an actor.
 *     That's what keeps file metadata honest and what the daemon will watch.
 */

/** Who is acting on memory. `player` is the only actor that is permission-checked. */
export type Actor = 'player' | 'daemon' | 'sys';

/** The hackable files and their contents. The key is the file name the player sees. */
export interface FileMap {
    'pieces.js': PieceDef[];
    'rules.js': Rules;
}

export type FileName = keyof FileMap;

export interface FileMeta {
    owner: string;
    group: string;
    /** Unix permission bits, e.g. 0o664. */
    mode: number;
    mtime: Date;
    /** Last actor to change the contents. Not shown by `ls` — the daemon's tell is in owner/mode/mtime. */
    lastWriter: Actor;
}

export interface WriteRecord {
    file: FileName;
    path: (string | number)[];
    actor: Actor;
    at: Date;
}

export class PermissionError extends Error {
    constructor(public readonly file: FileName) {
        super(`${file}: Permission denied`);
    }
}

interface Entry<K extends FileName> {
    data: FileMap[K];
    meta: FileMeta;
}

/** The user the player is logged in as. Their group grants write access to game files. */
export const PLAYER_USER = 'player';

export class Memory {
    private files = new Map<FileName, Entry<FileName>>();

    define<K extends FileName>(name: K, data: FileMap[K], meta: Partial<FileMeta> = {}): void {
        this.files.set(name, {
            data: structuredClone(data),
            meta: {
                owner: 'sys',
                group: PLAYER_USER,
                mode: 0o664,
                mtime: new Date(),
                lastWriter: 'sys',
                ...meta,
            },
        });
    }

    /** Live contents. Treat as read-only: mutate through `write` / `replace`. */
    read<K extends FileName>(name: K): FileMap[K] {
        return this.entry(name).data as FileMap[K];
    }

    stat(name: FileName): Readonly<FileMeta> {
        return this.entry(name).meta;
    }

    list(): FileName[] {
        return [...this.files.keys()].sort();
    }

    has(name: string): name is FileName {
        return this.files.has(name as FileName);
    }

    /** Set one value deep inside a file, e.g. write('rules.js', ['corruptChance'], 0.5, 'player'). */
    write<K extends FileName>(name: K, path: (string | number)[], value: unknown, actor: Actor): void {
        if (path.length === 0) {
            this.replace(name, value as FileMap[K], actor);
            return;
        }
        this.authorize(name, path, actor);
        let target: Record<string | number, unknown> = this.read(name) as never;
        for (const key of path.slice(0, -1)) {
            target = target[key] as Record<string | number, unknown>;
            if (target == null || typeof target !== 'object') {
                throw new Error(`${name}: no such path ${path.join('.')}`);
            }
        }
        target[path[path.length - 1]!] = value;
        this.touch(name, path, actor);
    }

    /** Replace a file's whole contents. */
    replace<K extends FileName>(name: K, data: FileMap[K], actor: Actor): void {
        this.authorize(name, [], actor);
        this.entry(name).data = data;
        this.touch(name, [], actor);
    }

    /** Change ownership. Reserved for privileged actors (the daemon, later sudo). */
    chown(name: FileName, owner: string, group: string | undefined, actor: Actor): void {
        if (actor === 'player') throw new PermissionError(name);
        const meta = this.entry(name).meta;
        meta.owner = owner;
        if (group) meta.group = group;
        meta.mtime = new Date();
    }

    chmod(name: FileName, mode: number, actor: Actor): void {
        if (actor === 'player' && this.stat(name).owner !== PLAYER_USER) throw new PermissionError(name);
        const meta = this.entry(name).meta;
        meta.mode = mode;
        meta.mtime = new Date();
    }

    /** Can the player write this file right now? (owner or group write bit) */
    playerCanWrite(name: FileName): boolean {
        const { owner, group, mode } = this.stat(name);
        if (owner === PLAYER_USER) return (mode & 0o200) !== 0;
        if (group === PLAYER_USER) return (mode & 0o020) !== 0;
        return (mode & 0o002) !== 0;
    }

    playerCanRead(name: FileName): boolean {
        const { owner, group, mode } = this.stat(name);
        if (owner === PLAYER_USER) return (mode & 0o400) !== 0;
        if (group === PLAYER_USER) return (mode & 0o040) !== 0;
        return (mode & 0o004) !== 0;
    }

    private authorize(name: FileName, path: (string | number)[], actor: Actor): void {
        if (actor === 'player' && !this.playerCanWrite(name)) {
            bus.emit('memory:denied', { file: name, path, actor, at: new Date() });
            throw new PermissionError(name);
        }
    }

    private touch(name: FileName, path: (string | number)[], actor: Actor): void {
        const meta = this.entry(name).meta;
        meta.mtime = new Date();
        meta.lastWriter = actor;
        bus.emit('memory:write', { file: name, path, actor, at: meta.mtime });
    }

    private entry<K extends FileName>(name: K): Entry<K> {
        const e = this.files.get(name);
        if (!e) throw new Error(`${name}: No such file or directory`);
        return e as Entry<K>;
    }
}

export const memory = new Memory();
