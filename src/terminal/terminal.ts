import { bus } from '../core/events';
import { parse } from './parser';
import { session } from './session';
import { registry } from './commands';
import type { LineKind } from './commands/types';
import { Editor, type EditorMode } from './editor';
import type { FileName } from '../core/memory';

type CloseReason = 'user' | 'piece-locked' | 'game-over';

/**
 * The in-game terminal: DOM shell, input, history, dispatch to commands.
 * Opening it doesn't pause the game. The glitched piece keeps falling (slowly),
 * and when it locks the connection is cut.
 */
/** How many commands ↑ remembers (and the save keeps). */
export const HISTORY_LIMIT = 200;

export class Terminal {
    private overlay = byId('hack-overlay');
    private outputEl = byId('console-output');
    private inputEl = byId<HTMLInputElement>('console-input');
    private promptEl = byId('console-prompt');
    private consoleEl = byId('hack-console');
    private editor = new Editor();

    private history: string[] = [];
    private historyIdx = -1;
    private _open = false;

    constructor() {
        this.inputEl.addEventListener('keydown', e => this.onKey(e));
        this.overlay.addEventListener('mousedown', e => {
            // Clicking outside closes the terminal, except mid-edit, where it would throw the buffer away.
            if (e.target === this.overlay && !this.editor.isOpen) this.close('user');
        });
        // Clicking anywhere in the console window keeps focus on the input line.
        this.consoleEl.addEventListener('mouseup', () => {
            if (window.getSelection()?.toString()) return;
            if (this.editor.isOpen) this.editor.focus();
            else this.inputEl.focus();
        });
    }

    /** Command history, oldest first: what ↑ walks back through. Persisted with the machine. */
    getHistory(): string[] {
        return [...this.history];
    }

    setHistory(lines: unknown): void {
        if (!Array.isArray(lines)) return;
        this.history = lines.filter((l): l is string => typeof l === 'string' && l.length <= 500).slice(-HISTORY_LIMIT);
        this.historyIdx = this.history.length;
    }

    get isOpen(): boolean {
        return this._open;
    }

    open(): void {
        if (this._open) return;
        this._open = true;
        this.outputEl.replaceChildren();
        this.promptEl.textContent = `${session.prompt}\u00a0`;
        this.overlay.classList.remove('hidden', 'severed');
        this.inputEl.value = '';
        this.inputEl.disabled = false;
        this.inputEl.focus();

        this.print('bitcra.sh hack terminal v0.1', 'sys');
        this.print('connection established - type "help" for commands', 'sys');
        this.print('');
        bus.emit('terminal:opened');
    }

    close(reason: CloseReason = 'user'): void {
        if (!this._open) return;
        this.editor.close();
        this._open = false;
        this.inputEl.blur();
        this.overlay.classList.add('hidden');
        bus.emit('terminal:closed', { reason });
    }

    /** Cut the connection from outside: print a last line, flash, then close. */
    sever(reason: Exclude<CloseReason, 'user'>): void {
        if (!this._open) return;
        // An unsaved buffer dies with the connection.
        this.editor.close();
        this.inputEl.disabled = true;
        this.print('');
        this.print('[ CONNECTION SEVERED ]', 'err');
        this.overlay.classList.add('severed');
        // Mark closed immediately so the game has the keyboard back; hide after the flash.
        this._open = false;
        bus.emit('terminal:closed', { reason });
        window.setTimeout(() => {
            if (!this._open) this.overlay.classList.add('hidden');
        }, 350);
    }

    print(text: string, kind: LineKind = 'out'): void {
        const line = document.createElement('div');
        line.textContent = text;
        if (kind !== 'out') line.className = `line-${kind}`;
        this.outputEl.appendChild(line);
        this.outputEl.scrollTop = this.outputEl.scrollHeight;
    }

    private execute(raw: string): void {
        const cmd = parse(raw);
        if (!cmd) return;

        this.print(`${session.prompt} ${raw.trim()}`, 'echo');
        this.history.push(raw.trim());
        if (this.history.length > HISTORY_LIMIT) this.history.splice(0, this.history.length - HISTORY_LIMIT);
        this.historyIdx = this.history.length;
        bus.emit('terminal:command', { name: cmd.name, raw: raw.trim() });

        const command = registry.get(cmd.name);
        if (!command) {
            this.print(`bash: ${cmd.name}: command not found`, 'err');
        } else {
            try {
                command.run({
                    cmd,
                    print: (t, k) => this.print(t, k),
                    clear: () => this.outputEl.replaceChildren(),
                    close: () => this.close('user'),
                    edit: (file, mode) => this.openEditor(file, mode),
                });
            } catch (err) {
                this.print(`${cmd.name}: ${err instanceof Error ? err.message : String(err)}`, 'err');
            }
        }
        if (this._open && !this.editor.isOpen) this.print('');
    }

    private openEditor(file: FileName, mode: EditorMode): void {
        this.consoleEl.classList.add('editing');
        this.editor.open(file, mode, report => {
            this.consoleEl.classList.remove('editing');
            if (!this._open) return;
            report.forEach(line => this.print(line, 'err'));
            if (report.length) this.print('');
            this.inputEl.focus();
        });
    }

    private onKey(e: KeyboardEvent): void {
        // The terminal owns the keyboard while open; nothing reaches the game.
        e.stopPropagation();

        switch (e.key) {
            case 'Enter':
                this.execute(this.inputEl.value);
                this.inputEl.value = '';
                break;
            case 'ArrowUp':
                e.preventDefault();
                if (this.historyIdx > 0) this.inputEl.value = this.history[--this.historyIdx] ?? '';
                break;
            case 'ArrowDown':
                e.preventDefault();
                if (this.historyIdx < this.history.length - 1) {
                    this.inputEl.value = this.history[++this.historyIdx] ?? '';
                } else {
                    this.historyIdx = this.history.length;
                    this.inputEl.value = '';
                }
                break;
            case 'Escape':
                this.close('user');
                break;
        }
    }
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`#${id} missing from index.html`);
    return el as T;
}
