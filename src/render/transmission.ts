/**
 * A TRANSMISSION: text that appears one character at a time, as if something on the
 * other end of an old terminal is typing it. Irregular rhythm, a hesitation at
 * punctuation, a block cursor that waits between lines.
 *
 * It's a channel, not just an intro effect. Today the system speaks through it
 * (login prompt, Last login). Later the daemon will too, on the same panel, in the
 * same rhythm: which is exactly why it's unsettling when it does.
 *
 * Any key or click finishes the current line instantly, so repeat visits aren't a chore.
 */

export interface TypeOptions {
    /** Base characters per second. */
    cps?: number;
    /** Extra CSS class on the line (e.g. 'err', 'dim'). */
    className?: string;
    /** Pause after the line finishes, ms. */
    hold?: number;
}

const DEFAULT_CPS = 32;

export class Transmission {
    private generation = 0;
    private skipping = false;
    private cursor = document.createElement('span');

    constructor(private el: HTMLElement) {
        this.cursor.className = 'tx-cursor';
        this.cursor.textContent = '█';
    }

    /** Finish whatever is being typed right now. Wire to a keypress or click. */
    skip(): void {
        this.skipping = true;
    }

    /** Stop everything (e.g. the game started). Pending awaits resolve; nothing more is typed. */
    cancel(): void {
        this.generation++;
        this.cursor.remove();
    }

    clear(): void {
        this.cancel();
        this.el.replaceChildren();
    }

    /** Type one line. Resolves when it's done (or immediately if cancelled). */
    async type(text: string, opts: TypeOptions = {}): Promise<void> {
        const gen = this.generation;
        const line = this.newLine(opts.className);
        const span = document.createElement('span');
        line.append(span, this.cursor);
        this.skipping = false;

        const cps = opts.cps ?? DEFAULT_CPS;
        for (const ch of text) {
            if (gen !== this.generation) return;
            span.textContent += ch;
            if (!this.skipping) await sleep(charDelay(ch, cps));
        }
        this.skipping = false;
        await this.wait(opts.hold ?? 260, gen);
    }

    /** Silence with the cursor blinking, like someone deciding what to say. */
    async pause(ms: number): Promise<void> {
        const gen = this.generation;
        if (!this.cursor.isConnected) this.newLine().append(this.cursor);
        await this.wait(ms, gen);
    }

    /**
     * Type a prompt, then take a line of input on the same line, like `login: _`.
     * `check` returns null to accept, or a message to type before asking again.
     */
    async ask(prompt: string, check: (value: string) => string | null): Promise<string | null> {
        for (;;) {
            const gen = this.generation;
            await this.type(prompt, { hold: 0 });
            if (gen !== this.generation) return null;

            const line = this.el.lastElementChild as HTMLElement;
            const input = document.createElement('input');
            input.className = 'tx-input';
            input.autocomplete = 'off';
            input.spellcheck = false;
            input.setAttribute('autocapitalize', 'off');
            input.maxLength = 32;
            this.cursor.remove();
            line.append(input);
            const resize = () => (input.style.width = `${Math.max(1, input.value.length + 1)}ch`);
            resize();
            input.addEventListener('input', resize);
            input.focus();

            const value = await new Promise<string | null>(resolve => {
                const cancelled = () => gen !== this.generation;
                const poll = window.setInterval(() => cancelled() && done(null), 200);
                const done = (v: string | null) => {
                    window.clearInterval(poll);
                    resolve(v);
                };
                input.addEventListener('keydown', e => {
                    e.stopPropagation();
                    if (e.key === 'Enter') done(input.value);
                });
                // Keep focus here: clicking elsewhere on the start screen shouldn't strand the prompt.
                input.addEventListener('blur', () => window.setTimeout(() => !cancelled() && input.isConnected && input.focus(), 0));
            });
            if (value === null) return null;

            // Freeze the answer into the line, as a terminal would leave it.
            const typed = document.createElement('span');
            typed.className = 'tx-answer';
            typed.textContent = input.value;
            input.replaceWith(typed);

            const problem = check(value);
            if (problem === null) return value;
            if (problem) await this.type(problem, { className: 'err', hold: 400 });
        }
    }

    private newLine(className?: string): HTMLElement {
        const line = document.createElement('div');
        line.className = `tx-line${className ? ` ${className}` : ''}`;
        this.el.appendChild(line);
        return line;
    }

    private async wait(ms: number, gen: number): Promise<void> {
        const end = performance.now() + ms;
        while (performance.now() < end && gen === this.generation && !this.skipping) await sleep(Math.min(40, ms));
        this.skipping = false;
    }
}

/** Human-ish rhythm: jittered keystrokes, longer after punctuation and spaces. */
function charDelay(ch: string, cps: number): number {
    const base = 1000 / cps;
    const jitter = base * (0.4 + Math.random() * 1.2);
    if ('.!?'.includes(ch)) return jitter + 220;
    if (',:;'.includes(ch)) return jitter + 110;
    if (ch === ' ') return jitter + 25;
    return jitter;
}

function sleep(ms: number): Promise<void> {
    return new Promise(r => window.setTimeout(r, ms));
}
