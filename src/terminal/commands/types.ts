import type { ParsedCommand } from '../parser';
import type { FileName } from '../../core/memory';
import type { EditorMode } from '../editor';

/** What a command gets to work with. Commands touch the game only through `memory`, never the engine. */
export interface CommandContext {
    cmd: ParsedCommand;
    print: (text: string, kind?: LineKind) => void;
    clear: () => void;
    close: () => void;
    /** Hand the screen to the file editor. The command returns immediately; the editor takes it from there. */
    edit: (file: FileName, mode: EditorMode) => void;
}

export type LineKind = 'out' | 'err' | 'echo' | 'sys';

export interface Command {
    name: string;
    summary: string;
    usage?: string;
    /** Hidden commands work but aren't listed by `help`. Good for things the player should discover. */
    hidden?: boolean;
    run(ctx: CommandContext): void;
}
