# terminal/

The in-game shell, the player's second controller. Opens when the player clicks a live glitched cell.

- `terminal.ts`: DOM shell: open/close, output lines, history (↑/↓), Escape to close, dispatch to commands. `sever(reason)` cuts the connection from outside (glitched piece locked, game over) with a short glitch-out. While open, it owns the keyboard. Gameplay keys don't reach the game, but **the game keeps running**.
- `parser.ts`: tokenizes a line into `name`, positional `args` and `flags` (`-al` → `{a, l}`; `--all` → `{all}`; quotes supported).
- `session.ts`: who the player is (`player@bitcra.sh`, cwd `~`), held as a `credential`; `session.writer` is what commands pass to memory, and `becomeRoot()` is the single place `sudo su -` will flip. The prompt is derived from it, so becoming root later changes it automatically (`#` instead of `$`).
- `fs.ts`: **the file fiction.** Turns memory files + metadata into what a Unix user expects: permission strings, `ls -l` columns, timestamps, file text. It's not a filesystem, just the vocabulary of one.
- `commands/`: one file per command, registered in `commands/index.ts`.

## Commands today

`help`, `ls [-al]`, `cat <file>`, `whoami`, `clear`, `exit`, and hidden `sudo` (always refuses: "…This incident will be reported.").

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
- Next likely step is editing (`set`, `edit`, or a `vi`-ish mini editor). Whatever form it takes, it writes through `memory.write(..., session.writer)`. See `docs/plans/edit-persistence-daemon.md` §1. A `ValidationError` lists every problem with its path; show them to the player, Unix-style.
