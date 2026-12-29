import type { Command } from './types';
import { memory } from '../../core/memory';
import { fileText } from '../fs';
import { session } from '../session';

export const cat: Command = {
    name: 'cat',
    usage: 'cat <file>',
    summary: 'print a file',
    run({ cmd, print }) {
        if (cmd.args.length === 0) {
            print('cat: missing file operand', 'err');
            return;
        }
        for (const name of cmd.args) {
            if (!memory.has(name)) print(`cat: ${name}: No such file or directory`, 'err');
            else if (!memory.canRead(name, session.credential)) print(`cat: ${name}: Permission denied`, 'err');
            else fileText(name).split('\n').forEach(line => print(line));
        }
    },
};
