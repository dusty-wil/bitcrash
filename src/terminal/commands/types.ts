import type { ParsedCommand } from '../parser';

/** What a command gets to work with. Commands touch the game only through `memory`, never the engine. */
export interface CommandContext {
    cmd: ParsedCommand;
    print: (text: string, kind?: LineKind) => void;
    clear: () => void;
    close: () => void;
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
