import { memory, type FileName } from '../core/memory';

/**
 * The file fiction. Memory owns the real data and metadata; this turns it into
 * what a Unix user expects to see. Not a real filesystem — just its vocabulary.
 */

export function modeString(mode: number, isDir = false): string {
    const bits = ['r', 'w', 'x'];
    let s = isDir ? 'd' : '-';
    for (let shift = 6; shift >= 0; shift -= 3) {
        for (let b = 0; b < 3; b++) s += mode & (1 << (shift + 2 - b)) ? bits[b] : '-';
    }
    return s;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `ls -l` style timestamp: "Dec 28 19:22". Uses the real clock — so the player can catch changes they didn't make. */
export function lsTime(d: Date): string {
    const day = String(d.getDate()).padStart(2, ' ');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${MONTHS[d.getMonth()]} ${day} ${hh}:${mm}`;
}

export interface LongEntry {
    mode: string;
    links: number;
    owner: string;
    group: string;
    size: number;
    time: string;
    name: string;
}

export function longEntry(name: FileName): LongEntry {
    const meta = memory.stat(name);
    return {
        mode: modeString(meta.mode),
        links: 1,
        owner: meta.owner,
        group: meta.group,
        size: fileText(name).length,
        time: lsTime(meta.mtime),
        name,
    };
}

/** The pseudo-directories `ls -a` shows. They carry the newest mtime of anything in them. */
export function dotEntries(): LongEntry[] {
    const newest = memory.list().reduce((t, n) => Math.max(t, memory.stat(n).mtime.getTime()), 0);
    const time = lsTime(new Date(newest || Date.now()));
    return ['.', '..'].map(name => ({
        mode: modeString(0o755, true),
        links: 2,
        owner: 'sys',
        group: 'sys',
        size: 4096,
        time,
        name,
    }));
}

/** Align a set of long entries into columns like real `ls -l`. */
export function formatLong(entries: LongEntry[]): string[] {
    const w = (k: keyof LongEntry) => Math.max(...entries.map(e => String(e[k]).length));
    const [lw, ow, gw, sw] = [w('links'), w('owner'), w('group'), w('size')];
    return entries.map(e =>
        [
            e.mode,
            String(e.links).padStart(lw),
            e.owner.padEnd(ow),
            e.group.padEnd(gw),
            String(e.size).padStart(sw),
            e.time,
            e.name,
        ].join(' '),
    );
}

/** A file's contents as the player reads it. */
export function fileText(name: FileName): string {
    return `export default ${JSON.stringify(memory.read(name), null, 2)};`;
}
