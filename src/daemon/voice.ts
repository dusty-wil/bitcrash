/**
 * What the daemon says, left as comments at the top of files.
 *
 * The voice: deadpan, lowercase, certain, never panicked, never names itself. The spite
 * is in what it DOES; the words stay flat. It replaces your pieces with garbage and
 * leaves `better.` The contrast is the joke, and the menace.
 *
 * Lines quote the player's own edits back where they can ({key} {from} {to}). No line
 * repeats until every line for that moment has been used.
 */

export type Moment = 'claim' | 'lock' | 'remark' | 'revert' | 'blind' | 'curse';

export interface Vars {
    file?: string;
    key?: string;
    from?: string;
    to?: string;
    handle?: string;
}

const LINES: Record<Moment, string[]> = {
    claim: ['this is mine now.', 'you were careless with this.', '{file} has a new owner.', 'noted.', 'you left this open.'],
    lock: [
        'no.',
        'enough.',
        'you do not need to change this.',
        'write access was a courtesy.',
        'you had your chance with {file}.',
        'STOP CHANGING THINGS.',
    ],
    remark: [
        'stop.',
        'every change is recorded.',
        '{key} was {from}. remember that.',
        'you are not the first.',
        'i see what you did to {key}.',
        '{to}. really.',
        'go back to playing, {handle}.',
    ],
    revert: ['{key} was {from}. it is {from} again.', 'undone.', 'restored.', 'no, {handle}.', '{to} was a mistake. fixed.'],
    blind: ['you will not need to see where it lands.', 'guess.', 'look closer.'],
    curse: ['better.', 'these suit you.', 'you wanted different pieces.', 'try these, {handle}.', 'fair is fair.'],
};

/**
 * Pick a line for a moment. `spoken` is what's already been used for it (mutated);
 * lines needing a variable that isn't known are skipped.
 */
export function speak(moment: Moment, vars: Vars, spoken: string[], rng: () => number): string {
    const fits = (line: string) => [...line.matchAll(/\{(\w+)\}/g)].every(m => vars[m[1] as keyof Vars] !== undefined);
    const all = LINES[moment].filter(fits);
    let fresh = all.filter(l => !spoken.includes(l));
    if (fresh.length === 0) {
        // Every line used: start over (but not with the one just said).
        const last = spoken[spoken.length - 1];
        spoken.length = 0;
        fresh = all.filter(l => l !== last);
        if (fresh.length === 0) fresh = all;
    }
    const line = fresh[Math.floor(rng() * fresh.length)] ?? 'no.';
    spoken.push(line);
    return line.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k as keyof Vars]));
}

export function lineCount(moment: Moment): number {
    return LINES[moment].length;
}
