# daemon/

The adversary. A background process that's always been running, and only starts paying attention when the player meddles. **Built:** it watches, keeps score, takes turns, and acts. See `docs/plans/edit-persistence-daemon.md` §3–§4 for the design behind it.

## What it is

- Not a character with a backstory but a process that responds to stimulus: colder than a villain for that reason. It never names itself; at most, the player finds `daemon` as an owner in `ls -al`.
- **It answers in proportion, then stops**, like the box whose arm comes out, flips the switch back off, and goes back in. It doesn't escalate on its own and doesn't mutter when there's nothing to answer.

## Files

- `model.ts`: pure numbers. No bus, no memory, no randomness. All tuning lives in `TUNING`.
- `voice.ts`: what it says. A phrase bank per moment; no line repeats until every line has been used.
- `tricks.ts`: the bag of tricks and `playTurn` (how a turn spends its budget).
- `daemon.ts`: the `Daemon` class. Listens to the bus, keeps state, takes a turn each tick.
- `render/daemon-readout.ts` (dev only): press `` ` `` in a dev build to see its numbers. `bitcrash.daemon.tickNow()` forces a turn.

## The numbers (`model.ts`)

| | What | Rises | Falls | Decides |
|---|---|---|---|---|
| **heat** | how loud the player is now | every signal | ×`decay` each tick with no player activity | how much suspicion builds |
| **suspicion** | the total noise ever made | `(heat − floor) × accrual` each tick; unforgivable acts add directly | **never** | the stage |
| **debt** | the response it owes | each signal's heat × the stage's `exchangeRate` | each trick pays its cost; cleared if nothing applies | how much it does |

- **Stage** from suspicion: asleep (<10), stirring, watching (35), hunting (90). **At most one stage per turn**, so even an absurd edit can't skip the quiet, could-be-a-bug moments of stirring.
- **Budget** for a turn = `min(debt, perTurn[stage])`. Asleep's `perTurn` is 0: Act 1 stays Act 1. When the debt is paid, budget is 0, however suspicious it is.
- **Signals are weighed on a log scale:** `editHeat = categoryWeight × (1 + |log10(new / default)|)`, measured from the *original default*. 2 → 100 is about 2.5× the weight; 2 → 10³⁶ is about 36×. Categories: cosmetic 1, scoring 3, board 4, time 5, catalog 5, glitch 8. Other events: a denied write 4, a flagged change 6, `sudo` 10, writing to a file it owns +15.
- **Unforgivable** (straight to suspicion): an edited save (`memory:tampered`) +40, an edited run (`run:tampered`) +25.
- **What it sees in play, not just in the log:** `pieceSkew` notices a catalog that deals one piece over and over.
- A **tick** is every `piecesPerTick` (8) pieces locked. The clock runs on play, so pausing doesn't cool you off, and nothing happens while you're in the terminal (one slow piece, which ends the session when it locks).

## Tricks (`tricks.ts`)

Each has an earliest stage and a cost, and acts **only through memory as `DAEMON`** (actor `daemon`, running as root), so it leaves the same evidence the player could find.

| Trick | Stage | Cost | Does |
|---|---|---|---|
| `touch` | stirring | 1 | rewrites a value as itself: only the mtime changes. Response only |
| `nudge` | stirring | 2 | moves the player's last edited rule halfway back to default (in log space: 1e36 → 1.4e18) |
| `claim` | watching | 2 | `chown daemon` the file the player has drawn most attention to; comments |
| `lock` | watching | 3 | removes group/other write on a file it owns → **Permission denied**; comments |
| `remark` | watching | 1 | a comment quoting the player's edit. Response only |
| `revert` | hunting | 3 | undoes the player's last edit if it still stands; comments |
| `blind` | hunting | 2 | `ghostAlpha` → 0; comments. Spiteful |
| `curse` | hunting | 5 | replaces `pieces.js` with `CURSED_PIECES` (legal, fit the board, miserable: S, Z, U, NO, WHY, SORRY); comments. Spiteful |

**Choosing:** random, from tricks its stage allows. Each trick at most once per turn. **Nothing it did last turn is allowed this turn.** Each recent use divides a trick's weight (`1 / (1 + 3 × uses)`), so whatever it keeps reaching for fades. "Response only" tricks need player activity since its last turn. When nothing fresh applies, **it says nothing**: silence is a move.

## Voice (`voice.ts`)

Deadpan, lowercase, certain, never panicked, never names itself. **The spite is in what it does; the words stay flat.** It replaces your pieces with garbage and leaves `better.` Lines can quote the player's edit back (`{key} was {from}. remember that.`) or use their handle. Comments go in files as **annotations** (`memory.annotate`): logged, replayed, saved, shown as `/* … */` above `export default`, and **outside the file's data, so editing the file can't remove them.** Deleting one from the save is tampering.

## Adding a trick

Add it to `TRICKS` with an `id`, earliest `stage`, `cost`, `tone`, and `run(ctx)`. `run` returns a short description (for the readout) or `null` if it can't act right now (the budget is unspent and it tries something else). Act only through `ctx.memory` with `DAEMON`. Use `say(ctx, file, moment, vars)` for comments, adding a moment to `voice.ts` if needed. Keep it legal: memory validates daemon writes too.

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
