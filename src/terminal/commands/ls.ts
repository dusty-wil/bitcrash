import type { Command } from './types';
import { memory } from '../../core/memory';
import { dotEntries, formatLong, longEntry } from '../fs';

export const ls: Command = {
    name: 'ls',
    usage: 'ls [-al]',
    summary: 'list in-memory files',
    run({ cmd, print }) {
        const all = cmd.flags.has('a') || cmd.flags.has('all');
        const long = cmd.flags.has('l');
        const names = memory.list();

        if (!long) {
            print([...(all ? ['.', '..'] : []), ...names].join('  '));
            return;
        }
        const entries = [...(all ? dotEntries() : []), ...names.map(longEntry)];
        print(`total ${entries.length}`);
        formatLong(entries).forEach(line => print(line));
    },
};
