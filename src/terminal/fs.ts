import JSON5 from 'json5';
import { memory, type FileName } from '../core/memory';
import { formatJs } from '../lib/js-format';
import { lsTime } from '../lib/unix-time';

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

/** A file's contents as the player reads (and edits) it. */
export function fileText(name: FileName): string {
    // Comments first, each in its author's hand: the daemon writes /* */, a player would write //.
    const notes = memory.annotations(name).map(a => (a.author === 'player' ? `// ${a.text}` : `/* ${a.text} */`));
    return `${notes.length ? `${notes.join('\n')}\n` : ''}export default ${formatJs(memory.read(name))};\n`;
}


export class FileParseError extends Error {
    constructor(readonly line: number, readonly column: number, readonly detail: string) {
        super(`${line}:${column}: ${detail}`);
    }
}

/**
 * Parse the text the player saved back into data. Accepts what `fileText` prints, with or
 * without the `export default … ;` wrapper, plus JSON5 niceties (comments, trailing commas,
 * unquoted keys, single quotes). Never evaluates code. Line/column numbers match the buffer.
 */
export function parseFileText(text: string): unknown {
    // Blank out the wrapper with spaces of the same length so error positions stay true.
    const cleaned = text
        .replace(/\bexport\s+default\b/, m => m.replace(/\S/g, ' '))
        .replace(/;(\s*)$/, ' $1');
    try {
        return JSON5.parse(cleaned);
    } catch (err) {
        const e = err as { lineNumber?: number; columnNumber?: number; message?: string };
        const detail = (e.message ?? 'syntax error').replace(/^JSON5:\s*/, '').replace(/\s+at \d+:\d+$/, '');
        throw new FileParseError(e.lineNumber ?? 1, e.columnNumber ?? 1, detail);
    }
}
