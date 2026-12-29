export interface ParsedCommand {
    name: string;
    /** Positional arguments (anything not starting with '-'). */
    args: string[];
    /** Single-letter flags, unbundled: `-al` → {'a','l'}. Long flags keep their name: `--all` → {'all'}. */
    flags: Set<string>;
    raw: string;
}

/** Split a command line into name, args and flags. Supports "double" and 'single' quotes. */
export function parse(raw: string): ParsedCommand | null {
    const tokens = tokenize(raw.trim());
    const [first, ...rest] = tokens;
    if (!first) return null;

    const args: string[] = [];
    const flags = new Set<string>();
    for (const t of rest) {
        if (t.startsWith('--') && t.length > 2) flags.add(t.slice(2));
        else if (t.startsWith('-') && t.length > 1) for (const c of t.slice(1)) flags.add(c);
        else args.push(t);
    }
    return { name: first.toLowerCase(), args, flags, raw };
}

function tokenize(line: string): string[] {
    const out: string[] = [];
    const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) out.push(m[1] ?? m[2] ?? m[3] ?? '');
    return out;
}
