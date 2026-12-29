import type { Command } from './types';
import { memory } from '../../core/memory';
import { session } from '../session';
import type { EditorMode } from '../editor';

/** One command, several names. `edit` is the one `help` lists; the Unix names are there to be found. */
function editor(name: string, mode: EditorMode, hidden: boolean): Command {
    return {
        name,
        usage: `${name} <file>`,
        summary: 'edit a file',
        hidden,
        run({ cmd, print, edit }) {
            const file = cmd.args[0];
            if (!file) {
                print(`${name}: missing file operand`, 'err');
                return;
            }
            if (!memory.has(file)) {
                print(`${name}: ${file}: No such file or directory`, 'err');
                return;
            }
            if (!memory.canRead(file, session.credential)) {
                print(`${name}: ${file}: Permission denied`, 'err');
                return;
            }
            edit(file, mode);
        },
    };
}

export const edit = editor('edit', 'nano', false);
export const nano = editor('nano', 'nano', true);
export const vi = editor('vi', 'vi', true);
export const vim = editor('vim', 'vi', true);
