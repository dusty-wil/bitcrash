# terminal/

The in-game shell, the player's second controller. Opens when the player clicks a live glitched cell.

- `terminal.ts`: DOM shell: open/close, output lines, history (↑/↓), Escape to close, dispatch to commands. `sever(reason)` cuts the connection from outside (glitched piece locked, game over) with a short glitch-out. While open, it owns the keyboard. Gameplay keys don't reach the game, but **the game keeps running**.
- History (↑/↓) keeps the last `HISTORY_LIMIT` (200) commands and persists with the machine save (`getHistory` / `setHistory`). Each command emits `terminal:command`.
- `parser.ts`: tokenizes a line into `name`, positional `args` and `flags` (`-al` → `{a, l}`; `--all` → `{all}`; quotes supported).
- `session.ts`: who the player is (`player@bitcra.sh`, cwd `~`), held as a `credential`; `session.writer` is what commands pass to memory, and `login(handle)` makes the player's user their handle (group stays `player`, so `dusty@bitcra.sh` writes game files through the group bit); `becomeRoot()` is the single place `sudo su -` will flip. The prompt is derived from it, so becoming root later changes it automatically (`#` instead of `$`).
- `fs.ts`: **the file fiction.** Turns memory files + metadata into what a Unix user expects: permission strings, `ls -l` columns, timestamps, file text. It's not a filesystem, just the vocabulary of one. `fileText` prints files as JS via `lib/js-format.ts` (unquoted keys, piece cells on one line); `parseFileText` reads them back with JSON5 (comments, trailing commas, quotes optional) and **never evaluates code**. Parse errors carry line:column in the player's buffer.
- `editor.ts`: the file editor (see below).
- `commands/`: one file per command, registered in `commands/index.ts`.

## Commands today

`help`, `ls [-al]`, `cat <file>`, `edit <file>`, `whoami`, `clear`, `exit`. Hidden: `nano`, `vi`, `vim` (aliases of `edit` in their own dialect), and `sudo` (always refuses: "…This incident will be reported.").

## The editor

`edit` / `nano` open nano-style (title bar, `^S` save, `^X` exit, asks to save a modified buffer). `vi` / `vim` open vi-style: Esc → normal mode, `:` command line (`:w :q :wq :x :q! :w!`), `i`/`a` back to typing; `^S`/`^X` work there too. Esc does nothing in nano mode, so nobody gets stuck.

- **Saving** parses the buffer, `diff`s it against memory *as it is now*, and applies the ops in one atomic `memory.apply` as `session.writer`. The log gets one record per changed value, not "replaced rules.js". Errors (parse, validation, permission) keep the editor open with the buffer intact; parse errors move the cursor to the spot.
- **Changed since opened:** if the file's mtime moved since it was opened, saving asks first, in nano's or vim's real wording. The player didn't change it, so who did? That's a daemon tell for free.
- **Read-only:** opens fine, says the file is unwritable, and saving fails with nano/vim's real errors.
- **Red flags:** warnings a save introduces (a piece too big for the board) show in the status line, or in red in the shell after `:wq`/`^X`.
- **Pressure:** the game keeps running; severing the connection closes the editor and the unsaved buffer is gone (swap files are a later PR). Clicking outside the console doesn't close it while editing.
- Comments the player types don't survive a save: the buffer is re-rendered from memory. Annotations are a later PR.

## Writing a command

```ts
export const foo: Command = {
    name: 'foo',
    usage: 'foo <file>',
    summary: 'one line for help',
    hidden: false,           // true = works, but `help` doesn't list it
    run({ cmd, print, clear, close }) { ... },
};
```

- Touch game state **only through `memory`**, passing `session.writer` (actor `'player'`, credential = whoever the player is logged in as). Check reads with `memory.canRead(name, session.credential)`. Let `PermissionError` propagate: the shell prints it as `foo: rules.js: Permission denied`.
- Error output uses Unix phrasing (`No such file or directory`, `missing file operand`, `command not found`). Players who know Unix should feel at home.
- `print(text, kind)`: `'out'` default, `'err'` magenta, `'echo'` for echoed input, `'sys'` for terminal chatter.
- Hidden commands are a design tool: things to find, not to be told about.

## Design guardrails

- Don't simulate Linux. Implement a Unix-ism only when it serves discovery or the fight with the daemon.
- Real wall-clock mtimes are on purpose: the player can notice a time they didn't cause.
- Keep error text in the real tool's words (nano's `[ Error writing x: Permission denied ]`, vim's `E37: No write since last change`). Recognition is the reward.
