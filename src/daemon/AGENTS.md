# daemon/  (planned, nothing here yet)

The adversary. A background process that's always been running and only starts paying attention when the player meddles.

## What it is

- Not a character with a backstory, but a process that responds to stimulus. Colder than a villain for that reason. It never names itself; at most, the player finds `daemon` as an owner in `ls -al`.
- Its voice, when it has one, is SHODAN's: cold, certain, slightly above the player, never panicked even when it's losing. One-way only. The player can't reply.

## How it should work (intended design)

- **Awareness, not difficulty.** A hidden `awareness` value rises with player meddling and slowly decays when they lay low. It does *not* rise on its own over time. Its behavior is a read on that number.
- **Inputs:** subscribe to `memory:write` where `actor === 'player'`, `memory:denied`, terminal opens, and suspicious commands (`sudo` is the obvious one: "This incident will be reported" should come true).
- **Inputs also:** `memory:flagged` (legal but unworkable changes, e.g. a piece too big for the board: suspicious by definition), `memory:meta` (chmod/chown) and `memory.log`, the last 500 changes with frozen before/after values. This is how it "knows what you did".
- **Outputs:** the same memory gateway the player uses, as the `DAEMON` writer (actor `'daemon'`, running as root): `write`, `replace`, `chmod`, `chown`. Never reach around memory. Its edits have to leave evidence in the metadata.
- **Timing:** acts mostly during Balatro-style between-round stops (its turn), sometimes mid-round once it's fully awake.

## Escalation ladder (rough)

1. **Asleep:** nothing.
2. **Stirring:** mtimes change on files the player didn't touch; sizes drift. Could pass for a bug.
3. **Watching:** ownership and permissions change (`chown daemon`, group write removed → `Permission denied`). The first comment appears at the top of a file the player just edited, in a different comment style than the player's (`/* */` rather than `//`): `/* STOP. */`
4. **Hunting:** reverts or corrupts player edits, injects hostile or absurd pieces into `pieces.js`, tightens gravity, locks commands. Messages reference what the player specifically did.

Open questions: how the player counterattacks; whether there's a win state or it's pure escalation; what leaving file comments means for `memory` (probably an annotations field rendered by `fs.fileText`).

## Channels it can use (already built)

- **The start screen transmission** (`render/transmission.ts`): typed text, same rhythm as the login. Between runs, a line that isn't a login banner is the daemon. It knows the player's handle (`profile.ts`) and what their browser reports (`render/host.ts`).
- **`Last login:`** comes from the stored profile. A last login the player never made (`Last login: Wed Dec 30 03:14:07 from unknown`) is a strong Act 2 tell.
- **Reserved handles:** a player who tries `root` at login has already shown intent.

## Evidence it can read (already built)

- `memory:tampered` / `tamper` log records: memory didn't match its own log on load or check. Someone edited the save or used a debugger. **The loudest thing a player can do**, and the strongest suspicion jump.
- `run:tampered`: the saved run's checksum failed (score edited in localStorage).
- `persistence.history`: incidents across sessions (`files-tampered`, `files-rejected`, `run-tampered`, `run-rejected`). It survives reloads, so the daemon can remember a forgery from last week.
- `terminal:command`: every command typed, with its name.
- **The world itself** (`render/backdrop.ts`): the skyline is made of blocks, like the board. A daemon that's taking territory could take the city too: windows going dark, buildings losing blocks, the sun corrupting. Not built; the hook is that the backdrop already reacts to events.
