# core/

Infrastructure every other area depends on. Nothing in here knows about Tetris.

## memory.ts: the live hackable state

The heart of the hacking mechanic. Holds every "file" the player can see in the terminal (`pieces.js`, `rules.js`), each with Unix-style metadata: `owner`, `group`, `mode`, `mtime`, plus a hidden `lastWriter`.

- **Read live.** `memory.read('rules.js').corruptChance` at the moment you need it. Don't cache. What `read` returns is deep-frozen: mutating it throws.
- **Write through the gateway.** `write(file, path, value, by)`, `replace(file, data, by)`, `apply(file, ops, by)` (an atomic batch of `lib/diff.ts` ops: set / insert / delete; only the final state is validated), `chmod(file, mode, by)`, `chown(file, owner, group, by)`. `by` is a `Writer`:
  - `actor`: whose intent (`player` / `daemon` / `sys`). Telemetry only: it's what the daemon watches.
  - `as`: a `Credential` `{ user, groups }`. Permissions are checked against this, Unix-style: root passes, else owner bits, else group bits, else other bits.
  - They're separate so a player who becomes root is still the *player* to the daemon.
  - Ready-made: `SYS` (system, as root), `DAEMON` (daemon, as root). The terminal uses `session.writer`.
- **Validate, then commit.** Every content change is checked against `schema.ts` on a copy. If it fails, nothing changes: a `ValidationError` lists every issue with its path, and `memory:denied` fires with `reason: 'invalid'`. Permission failures throw `PermissionError` with `reason: 'permission'`.
- **Unix rules for metadata:** only root may `chown`; the owner or root may `chmod`.
- **Comments:** `memory.annotate(file, text, by)` leaves a one-line comment (needs write permission; no `*/`, no newlines; the last `ANNOTATION_LIMIT` (6) are kept). Comments are outside the file's data, so the editor can't remove them. They're logged (`annotate`), replayed, saved, and part of `verify`. `fs.fileText` shows them above `export default`.
- **Events:** `memory:write` (contents, one per op), `memory:meta` (chmod/chown/annotate), `memory:denied` (refused, nothing changed), `memory:flagged` (went through, but legal-yet-unworkable: e.g. a piece too big for the board; only *newly introduced* flags, so each offense counts once).
- **Red flags:** `memory.warnings()` lists current cross-file problems (`schema.fitIssues`). Write results carry the new ones.
- **Write log:** `memory.log` holds the last `LOG_LIMIT` (500) changes of every kind, with frozen `before`/`after` snapshots. The daemon, undo and persistence read from it.
- `ls -al` shows owner/group/mode/mtime. `lastWriter` is deliberately *not* shown. The player has to infer tampering from what Unix would actually show them.
- Default file ownership: owner `sys`, group `player`, mode `0o664`. The player can write through the group bit, which is exactly what the daemon can revoke (`chmod 0o644`) or reassign (`chown`).

To add a file: add it to `FileMap`, write its validator in `schema.ts` and register it in `SCHEMAS`, give it a default in `data/`, and `memory.define` it in `main.ts`.

## schema.ts: shape validation

Per-file validators that return every issue with a path (`[3].cells[0]: expected [x, y] with integers 0-7, got [9,0]`). This layer is about **not crashing**: types, required fields, unknown keys (typo protection), non-empty pieces, and ranges outside which the program misbehaves (gravity under a frame, a 0px block). It is **not** where gameplay balance goes. "Is 99999ms gravity allowed?" is a design decision for a separate layer. `RULE_SPECS` is typed against `Rules`, so a new rule without a spec doesn't compile.

## events.ts: typed pub/sub

`bus.on(event, handler)` returns an unsubscribe function. `bus.emit(event, payload)`. Every event and its payload type lives in `EventMap`. Add new events there first so emitters and listeners stay in sync. Prefer an event over importing another module to poke it.

## geometry.ts

`cellBounds`, `normalizeCells`, `fitsBoard`. Shapes may have gaps and be any size within the schema's 16×16 / 32-cell limits. Lives in `core` because both `schema` and `engine` need it.

## profile.ts: who is playing

The handle typed at `login:` plus a **random** local id (`crypto.randomUUID`), in localStorage under `bitcrash.profile`, with the previous login's time and host for the `Last login` line. Deliberately not derived from device details: that's fingerprinting, it breaks on browser updates, and browsers fight it. Restoring after cleared site data is the session key's job (plan §2.3). Storage that throws or holds garbage is ignored, never fatal.

Handles follow `useradd`'s rules (lowercase, starts with a letter or `_`, ≤16). `root`, `daemon`, `sys`, `nobody` already exist: trying one gets `Login incorrect`. A good thing for the daemon to remember.

## Integrity: baseline, replay, verify

Memory keeps a **baseline** (the state the oldest log record applies to) alongside the log; when old records fall off, they're folded into the baseline. So *baseline + log replayed = current*, always, for every legitimate change.

- `memory.verify()` replays and compares (contents, owner, group, mode). A mismatch means something went around the gateway: an edited save, a debugger.
- `memory.check()` does that and, for each mismatched file, **keeps the edited state** and records a `tamper` log record (`before` = what the log explains, `after` = what's there) plus a `memory:tampered` event. In a hacking game the hack stands; it just isn't hidden. After that the log explains the file again, so it's reported once.
- `memory.snapshot()` / `memory.restore(snap)`: plain-JSON form for saving. Restore never throws on garbage: invalid file contents keep their defaults (`rejected`), malformed log records are dropped, then `check('restore')` runs.

## persistence.ts: save tiers

Two keys in localStorage (the profile is a third, `bitcrash.profile`):

- **machine** (`bitcrash.machine`): memory snapshot (files, metadata, log, baseline), terminal history, incidents. Survives runs. Saved, debounced, on `memory:write` / `memory:meta` / `memory:tampered` / `terminal:command`.
- **run** (`bitcrash.run`): the run in progress plus a checksum (FNV-1a of the run + profile id). Saved at each piece spawn and on pause; cleared on game over. A run whose checksum fails **still loads**, but fires `run:tampered`.
- `flush()` saves both now; `main.ts` calls it on `visibilitychange` (hidden) and `pagehide`.
- **Outside changes win.** The page remembers what each key held at its last read or write. If a key no longer holds that (site data cleared, save edited in DevTools, another tab saved), the page **stops saving for the rest of its life** (`persistence.paused`, `persistence:paused` event) instead of writing its in-memory state back. Without this, the pagehide flush resurrected a cleared save on reload. Two tabs: the first to save keeps saving; the other stands down.
- `reset()` wipes machine, run *and* profile and stops this page saving; reload after it.
- **Incidents** (`persistence.history`): `files-tampered`, `files-rejected`, `run-tampered`, `run-rejected`, kept in the machine save. The daemon's (and a future leaderboard's) evidence.
- Saves use `lib/json.ts` so `Infinity`/`NaN` survive. Plain JSON would turn an overflowed score into `null` and drop the run.
- `SAVE_VERSION`: bump on incompatible format changes; old saves are then ignored, not misread.
- Integrity, not security: anything client-side can be forged by someone determined. The point is that naive edits leave evidence.
- Knows nothing about the game: the run tier goes through `RunSource` (`snapshot` / `restore`), and other machine-tier state (the daemon's) through named `sections` ({ get, set }), restored *before* memory so whoever listens for tamper events on load already has their saved state.
