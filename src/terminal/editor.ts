import { diff } from '../core/diff';
import { memory, PermissionError, ValidationError, type FileName } from '../core/memory';
import { FileParseError, fileText, parseFileText } from './fs';
import { session } from './session';

/**
 * The in-terminal file editor. One editor, two dialects:
 *  - nano: ^S save, ^X exit (asks to save a modified buffer)
 *  - vi:   Esc → normal mode; there `:` opens the command line (:w :q :wq :x :q! :w!), `i`/`a` go back to typing
 * ^S/^X work in vi too. Esc does nothing in nano mode, so a nano user can't get stuck in normal mode.
 *
 * Saving parses the buffer (never evaluates it), diffs it against what's in memory now,
 * and applies the result as one atomic batch, so the write log records exactly which
 * values the player changed. While the editor is open the game keeps running, and if the
 * connection is severed the buffer is lost.
 */

export type EditorMode = 'nano' | 'vi';

type Prompt =
    /** vi normal mode: typing is ignored, `:` opens the command line, `i`/`a` return to insert. */
    | { kind: 'normal' }
    | { kind: 'save-on-exit' }
    | { kind: 'overwrite-changed'; then: 'stay' | 'exit' }
    | { kind: 'command'; text: string };

type StatusKind = 'info' | 'err' | 'warn';

const NAV_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

/** Values read only when a game starts. Changing them mid-run is fine; they just wait. */
const NEXT_BOOT = new Set(['cols', 'rows']);

export class Editor {
    private root = byId('console-editor');
    private titleEl = byId('editor-title');
    private buffer = byId<HTMLTextAreaElement>('editor-buffer');
    private statusEl = byId('editor-status');
    private keysEl = byId('editor-keys');

    private file: FileName | null = null;
    private mode: EditorMode = 'nano';
    private saved = '';
    private openedMtime = 0;
    private prompt: Prompt | null = null;
    private onExit: ((report: string[]) => void) | null = null;

    constructor() {
        this.buffer.addEventListener('keydown', e => this.onKey(e));
        this.buffer.addEventListener('input', () => this.renderChrome());
    }

    get isOpen(): boolean {
        return this.file !== null;
    }

    private get dirty(): boolean {
        return this.buffer.value !== this.saved;
    }

    private get writable(): boolean {
        return this.file !== null && memory.canWrite(this.file, session.credential);
    }

    /** `onExit` gets lines to print in the terminal after the editor closes (red flags from the last save). */
    open(file: FileName, mode: EditorMode, onExit: (report: string[]) => void): void {
        this.file = file;
        this.mode = mode;
        this.onExit = onExit;
        this.prompt = null;
        this.saved = fileText(file);
        this.buffer.value = this.saved;
        this.openedMtime = memory.stat(file).mtime.getTime();
        this.root.classList.remove('hidden');
        this.root.dataset.mode = mode;
        this.buffer.readOnly = false;
        this.buffer.setSelectionRange(0, 0);
        this.buffer.scrollTop = 0;
        this.buffer.focus();

        const lines = this.saved.split('\n').length - 1;
        if (mode === 'vi') {
            this.status(`"${file}"${this.writable ? '' : ' [readonly]'} ${lines}L, ${this.saved.length}B`);
        } else {
            this.status(this.writable ? `[ Read ${lines} lines ]` : `[ File '${file}' is unwritable ]`, this.writable ? 'info' : 'warn');
        }
        this.renderChrome();
    }

    /** Close without saving. Used by exit, and when the connection is severed. */
    close(report: string[] = []): void {
        if (!this.file) return;
        this.file = null;
        this.prompt = null;
        this.root.classList.add('hidden');
        this.buffer.blur();
        const cb = this.onExit;
        this.onExit = null;
        cb?.(report);
    }

    focus(): void {
        if (this.isOpen) this.buffer.focus();
    }

    // ---- keys ------------------------------------------------------------

    private onKey(e: KeyboardEvent): void {
        // The editor owns the keyboard: nothing reaches the shell or the game.
        e.stopPropagation();

        const ctrl = e.ctrlKey && !e.metaKey && !e.altKey;

        if (this.prompt?.kind === 'normal') {
            // Moving around is fine in normal mode; typing isn't.
            if (NAV_KEYS.has(e.key)) return;
            if (!ctrl) {
                e.preventDefault();
                this.onNormalKey(e);
                return;
            }
        } else if (this.prompt) {
            e.preventDefault();
            this.onPromptKey(e);
            return;
        }

        if (ctrl && (e.key === 's' || e.key === 'S' || e.key === 'o' || e.key === 'O')) {
            e.preventDefault();
            this.save('stay');
        } else if (ctrl && (e.key === 'x' || e.key === 'X')) {
            e.preventDefault();
            this.requestExit();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            if (this.mode === 'vi') this.enterNormal();
        } else if (e.key === 'Tab') {
            e.preventDefault();
            this.insertAtCursor('    ');
        }
    }

    private onNormalKey(e: KeyboardEvent): void {
        if (e.key === ':') {
            this.prompt = { kind: 'command', text: '' };
            this.renderPrompt();
        } else if (e.key === 'i' || e.key === 'a') {
            this.prompt = null;
            this.status('');
            this.renderChrome();
        }
    }

    private enterNormal(): void {
        this.prompt = { kind: 'normal' };
        this.renderChrome();
    }

    private onPromptKey(e: KeyboardEvent): void {
        const p = this.prompt!;
        if (p.kind === 'command') {
            if (e.key === 'Escape') this.leaveCommandLine();
            else if (e.key === 'Enter') this.runCommand(p.text.trim());
            else if (e.key === 'Backspace') {
                if (p.text.length === 0) this.leaveCommandLine();
                else {
                    p.text = p.text.slice(0, -1);
                    this.renderPrompt();
                }
            } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
                p.text += e.key;
                this.renderPrompt();
            }
            return;
        }

        const key = e.key.toLowerCase();
        if (e.key === 'Escape' || key === 'c' || (e.ctrlKey && key === 'c')) {
            this.cancelPrompt();
        } else if (p.kind === 'save-on-exit') {
            if (key === 'y') this.save('exit');
            else if (key === 'n') this.close();
        } else if (p.kind === 'overwrite-changed') {
            if (key === 'y') this.save(p.then, true);
            else if (key === 'n') this.cancelPrompt();
        }
    }

    private leaveCommandLine(): void {
        this.status('');
        this.enterNormal();
    }

    /** vi commands. Ones that don't close the editor leave it in normal mode, as vim does. */
    private runCommand(cmd: string): void {
        this.prompt = { kind: 'normal' };
        switch (cmd) {
            case '':
                this.status('');
                break;
            case 'w':
                this.save('stay');
                break;
            case 'w!':
                this.save('stay', true);
                break;
            case 'wq':
            case 'x':
                this.save('exit');
                break;
            case 'wq!':
            case 'x!':
                this.save('exit', true);
                break;
            case 'q':
                if (this.dirty) this.status('E37: No write since last change (add ! to override)', 'err');
                else this.close();
                break;
            case 'q!':
                this.close();
                break;
            default:
                this.status(`E492: Not an editor command: ${cmd}`, 'err');
        }
        this.renderChrome();
    }

    private requestExit(): void {
        if (!this.dirty) {
            this.close();
            return;
        }
        this.prompt = { kind: 'save-on-exit' };
        this.renderPrompt();
    }

    private cancelPrompt(): void {
        this.prompt = this.mode === 'vi' ? { kind: 'normal' } : null;
        this.status(this.mode === 'nano' ? '[ Cancelled ]' : '');
        this.renderChrome();
    }

    // ---- save ------------------------------------------------------------

    /**
     * Parse → diff against memory as it is *now* → apply atomically.
     * If someone else changed the file since it was opened, ask first. That warning is a tell:
     * the player didn't touch it, so who did?
     */
    private save(then: 'stay' | 'exit', force = false): void {
        const file = this.file;
        if (!file) return;
        // vi stays in normal mode across a save; nano has no modes.
        this.prompt = this.mode === 'vi' ? { kind: 'normal' } : null;

        if (!this.writable) {
            this.status(this.mode === 'vi' ? `E212: Can't open file for writing: ${file}` : `[ Error writing ${file}: Permission denied ]`, 'err');
            this.renderChrome();
            return;
        }

        if (!force && memory.stat(file).mtime.getTime() !== this.openedMtime) {
            this.prompt = { kind: 'overwrite-changed', then };
            this.renderPrompt();
            return;
        }

        let parsed: unknown;
        try {
            parsed = parseFileText(this.buffer.value);
        } catch (err) {
            if (!(err instanceof FileParseError)) throw err;
            this.status(`[ ${file}:${err.line}:${err.column}: ${err.detail} ]`, 'err');
            this.moveCursorTo(err.line, err.column);
            this.renderChrome();
            return;
        }

        const ops = diff(memory.read(file), parsed);
        let warnings: string[] = [];
        try {
            warnings = memory.apply(file, ops, session.writer).warnings.map(w => w.message);
        } catch (err) {
            if (err instanceof ValidationError) {
                this.statusLines(err.message.split('\n').slice(0, 4), 'err', err.issues.length > 4 ? `(+${err.issues.length - 4} more)` : '');
            } else if (err instanceof PermissionError) {
                this.status(`[ Error writing ${file}: Permission denied ]`, 'err');
            } else {
                throw err;
            }
            this.renderChrome();
            return;
        }

        // Re-render from memory so the buffer shows what's actually stored (comments and formatting don't survive).
        this.saved = fileText(file);
        this.buffer.value = this.saved;
        this.openedMtime = memory.stat(file).mtime.getTime();

        const lines = this.saved.split('\n').length - 1;
        const notes: string[] = [];
        const deferred = [...new Set(ops.map(o => String(o.path[0])).filter(k => file === 'rules.js' && NEXT_BOOT.has(k)))];
        if (deferred.length) notes.push(`${deferred.join(', ')}: takes effect on next boot`);

        if (then === 'exit') {
            this.close(warnings.map(w => `${file}: ${w}`));
            return;
        }
        const head = this.mode === 'vi' ? `"${file}" ${lines}L, ${this.saved.length}B written` : `[ Wrote ${lines} lines ]`;
        if (warnings.length) this.statusLines([head, ...warnings.slice(0, 3)], 'warn', notes.join('  '));
        else this.status([head, ...notes].join('  '));
        this.renderChrome();
    }

    // ---- view ------------------------------------------------------------

    private renderChrome(): void {
        if (!this.file) return;
        if (this.mode === 'nano') {
            this.titleEl.textContent = `  GNU nano 7.2        ${this.file}${this.dirty ? '        Modified' : ''}`;
            this.keysEl.textContent = '^S Save    ^X Exit    Tab Indent';
        } else {
            this.titleEl.textContent = '';
            this.keysEl.textContent = this.prompt ? '' : '-- INSERT --';
            this.buffer.classList.toggle('normal-mode', this.prompt !== null);
        }
    }

    private renderPrompt(): void {
        const p = this.prompt;
        if (!p || p.kind === 'normal') return;
        if (p.kind === 'command') this.status(`:${p.text}`, 'info', true);
        else if (p.kind === 'save-on-exit') {
            this.status(this.mode === 'vi' ? 'E37: No write since last change. Write? (y/n)' : 'Save modified buffer?  Y Yes   N No   C Cancel', 'warn');
        } else {
            this.status(
                this.mode === 'vi'
                    ? 'WARNING: The file has been changed since reading it!!! Do you really want to write to it (y/n)?'
                    : 'File was modified since you opened it; continue saving?  Y Yes   N No',
                'warn',
            );
        }
        this.renderChrome();
    }

    private status(text: string, kind: StatusKind = 'info', cursor = false): void {
        this.statusLines(text ? [text] : [], kind, '', cursor);
    }

    private statusLines(lines: string[], kind: StatusKind, tail = '', cursor = false): void {
        this.statusEl.replaceChildren(
            ...[...lines, ...(tail ? [tail] : [])].map((t, i) => {
                const div = document.createElement('div');
                div.textContent = t;
                // First line of a warning is the save confirmation; the red flags come after it.
                div.className = `status-${kind === 'warn' && i === 0 && lines.length > 1 ? 'info' : kind}`;
                return div;
            }),
        );
        this.statusEl.classList.toggle('cursor', cursor);
    }

    private insertAtCursor(text: string): void {
        const { selectionStart: s, selectionEnd: e, value } = this.buffer;
        this.buffer.value = value.slice(0, s) + text + value.slice(e);
        this.buffer.setSelectionRange(s + text.length, s + text.length);
        this.renderChrome();
    }

    private moveCursorTo(line: number, column: number): void {
        const lines = this.buffer.value.split('\n');
        let offset = 0;
        for (let i = 0; i < line - 1 && i < lines.length; i++) offset += lines[i]!.length + 1;
        offset += Math.max(0, column - 1);
        this.buffer.focus();
        this.buffer.setSelectionRange(offset, offset);
    }
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`#${id} missing from index.html`);
    return el as T;
}
