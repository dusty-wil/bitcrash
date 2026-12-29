# Plan: editing, session persistence, and the daemon's eyes

Status: proposal, not implemented. Written against `main` at `4ebc150`.

Three things in order of dependency. Each later piece depends on what the earlier one records:

1. **Editing.** The player changes memory for the first time.
2. **Persistence.** Memory, and what's been done to it, survives a reload, and a cleared browser if the player is clever.
3. **The daemon's eyes.** Telemetry and escalation. The behavior can wait, but the telemetry should be designed now, because edits have to be recorded in a shape the daemon can read.

---

## 0. Review: what has to change before editing ships

The architecture holds up. Memory-as-truth, the actor-tagged gateway and event-driven views are all where they should be, and `effects.ts` / `viewport.ts` follow the rules cleanly. What's missing is everything that matters once the player can *write*.

### Must fix before `edit` exists

**0.1 There's no validation, and a bad value can freeze the tab.** `memory.write` and `replace` accept `unknown`. Confirmed failure: a piece with `cells: []` makes `Grid.fits` vacuously true, so `Grid.dropY` loops forever. The ghost renderer calls it every frame, so the tab hangs. The same entry spawns at `x = Infinity`. Other bad values are less dramatic but still break things: `blockSize: 0` blanks the board, a string in `cols` gives `NaN` layout, and `NaN` gravity freezes the piece in mid-air.

Two separate layers are needed:

- **Shape validation (enforced, never bypassable).** Types, required fields, non-empty `cells`, integer coordinates, sane maxima (e.g. cells within 0–7). A write that fails is rejected with a Unix-flavoured error, and memory is unchanged. This is what stops crashes.
- **Gameplay bounds (a design lever, not a safety net).** Whether `corruptGravityMs: 999999` is allowed is a design decision. Possible answers: accept it, but it's a huge awareness spike, or accept it and the daemon reverts it next turn, or reject it until root. Keep these bounds separate from shape validation so they can be tuned or made hackable.

Defense in depth at the point of use: `Grid.dropY` gets an iteration cap (`rows + max cell height`), and `Game.update` clamps the interval to ≥ 16 ms and caps steps per frame. Validation should make these unreachable, but nothing the player types should ever be able to hang the browser.

**0.2 `read()` hands out the live object.** Anything can mutate it and bypass the gateway, and there are no metadata updates when that happens. In dev, deep-freeze what `read()` returns (`Object.freeze` recursively, behind `import.meta.env.DEV`) so a stray mutation throws instead of silently getting past the daemon.

**0.3 `chmod` / `chown` emit nothing.** Persistence and the daemon both need to see metadata changes. Add `memory:meta` (`{ file, change: 'mode' | 'owner', actor, at }`). Being quiet is a choice the *daemon* makes about what the *player* can see. The event bus shouldn't be quiet.

**0.4 Permissions are keyed on a constant, not an identity.** `playerCanWrite` checks `PLAYER_USER`, and `Actor` doubles as "who" and "how privileged". Once `sudo su -` works, the player is `root` but memory still checks `'player'`. Split them:

```ts
interface Credential { user: string; groups: string[] }  // who
type Actor = 'player' | 'daemon' | 'sys';                 // whose intent (telemetry)
memory.write(file, path, value, { actor: 'player', as: session.credential })
```

Permission checks use `as`. Telemetry uses `actor`. So a player who has become root is still the *player* to the daemon, even when the permission bits no longer stop them.

**0.5 Memory keeps no history.** Undo, the daemon reverting edits, persistence, and the daemon "knowing what you did" all need a write log. Add a bounded log of `WriteRecord`s with `before` / `after` values (see §3.1).

### Worth fixing, not blocking

- **`blockSize` is presentation, not a rule.** The viewport already scales the layout to a fixed design size, so editing `blockSize` fights `DESIGN_W/H` and mostly breaks the layout. Either move it out of `rules.js` into render config, or keep it as a deliberate "you broke the display" hack. Not both by accident.
- **`cols` / `rows` are only read at `start()`.** That's fine, but say so in the editor: write the change and print `rules.js: cols will apply on next boot`. Better still, it becomes the first natural example of a between-rounds-only change (§1.5).
- **The HUD reads previous state from the DOM** (`Number(lines.textContent)`). That's harmless, but it's the one place a view treats the DOM as state. Keep the last stats in a closure.
- **Terminal history already persists across opens.** That's good, and it's a free future file: `.bash_history`, which the daemon can read and quote back.

---

## 1. Editing

### 1.1 Recommendation: a small full-screen editor, not a `set` command

`set rules.js corruptChance 0.5` is easier to build, but it works against two pillars:

- **The daemon's main voice is a comment at the top of a file you just edited.** The player has to *see the whole file* while editing for that moment to land. A path-setter never shows it.
- **Unix vocabulary.** Real users reach for `vi` / `nano`. Typing `vi rules.js` and having it work (sort of) is a moment of recognition. `set` has no equivalent.

So: **`edit <file>`**, aliased as `nano` and `vi`. The aliases are hidden, there to be discovered. It replaces the terminal output pane with a monospaced textarea holding the file text, plus a nano-style footer:

```
  GNU nano 7.2            rules.js
  ...
^S Save   ^X Exit   ^K Cut line   ^U Paste
```

`:wq` / `:q!` also work for vim people. One editor, two vocabularies. Nobody gets a full vi implementation.

A one-liner can come later, and should still feel Unix: `sed -i 's/3200/9000/' rules.js` works on the text representation, so it needs no new path machinery. Low priority.

### 1.2 Text ⇄ data round trip

The file text stays `export default {...};`, as `cat` shows today. On save:

1. Strip annotations (§1.3) and the `export default … ;` wrapper.
2. Parse with a **JSON5-ish safe parser**. That means comments, trailing commas and unquoted keys are allowed. **Never `eval` / `new Function`.** Either the `json5` package or a ~100-line parser in `terminal/`. I'd use `json5`; it's small and well tested.
3. Run shape validation (§0.1). On failure the editor stays open with the buffer intact and prints `rules.js:12:5: expected number, got "fast"` in the footer.
4. **Diff old against new and emit one `memory.write` per changed leaf path**, rather than one `replace`. This is the key decision: the daemon, the write log and the persistence layer all see *"player changed `rules.js:corruptGravityMs` 3200 → 9000"*, not *"player replaced rules.js"*. Arrays (`pieces.js`, `linePoints`) diff by index. Adding or removing a piece is a write at `[index]` / a length change.
5. Apply all writes atomically. If any write is denied (the daemon chmodded the file mid-edit), none apply and the save fails with `[ Error writing rules.js: Permission denied ]`, nano's real phrasing.

### 1.3 Annotations: where the daemon's comments live

Add an annotations list to each file entry:

```ts
interface Annotation { author: Actor; text: string; style: '//' | '/* */'; at: Date }
```

`fs.fileText` renders annotations at the top, above `export default`. The daemon writes `/* */`. The player's own `//` comments are kept as player annotations on save, so the player and the daemon literally write in different hands, as the design intends. Comments the player writes *inside* the object are dropped on save, which is consistent with "it's data, not source". If players complain, that's a feature request for later.

Annotations count toward file size, so `ls -l` size changes when the daemon speaks. That's another clue for a player who's paying attention.

### 1.4 Time pressure while editing

The editor lives inside the terminal, so all the existing rules apply: the glitched piece keeps falling, and when it locks the connection is severed. **An unsaved buffer is lost.** That's harsh and on-pillar. The kindness, and the discovery, is a **swap file**: when severed mid-edit, the buffer is stashed as `.rules.js.swp`. It's visible with `ls -a`, and the next `edit rules.js` says `Found a swap file. [R]ecover [D]elete`. Vim users will smile. Swap files are also readable by the daemon later ("I saw what you were going to do").

### 1.5 When edits take effect

- **Default: immediately.** That comes free from the read-live rule.
- **Structural values** (`cols`, `rows`): written now, applied at next `start()`. The editor footer says so.
- **Between-round-only files (later):** make the Balatro stop *literally a permission change.* `sys` chmods `rules.js` to `0o644` when a round starts and `0o664` at the stop. Mid-round edits then fail with `Permission denied`, which teaches the rhythm with no tutorial. It also means the daemon taking that write bit away is the *same mechanism*, just used against the player. The player already knows what it feels like.

### 1.6 Build order

1. Validation + safety clamps + dev freeze (§0.1, §0.2).
2. `memory:meta`, credentials, write log (§0.3–0.5).
3. Parser + diff → per-path writes. Unit tests here matter more than anywhere else: round-trip every default file, then fuzz with garbage.
4. Editor UI (textarea mode in `Terminal`, footer, keybindings).
5. Annotations rendering.
6. Swap files.

This repo has no test runner yet. Add **Vitest** in step 1; it shares Vite's config. The engine and memory are DOM-free by design, so they're easy to test.

---

## 2. Session persistence

### 2.1 Not cookies: `localStorage`, then IndexedDB

Cookies are sent to a server (there isn't one), are capped at about 4 KB, and add nothing here. Use `localStorage` for v1 (synchronous, simple, around 5 MB). Move to IndexedDB if saves grow, for example a long write log. Put it all behind one small `core/persistence.ts` interface so Electron can later swap in a file on disk with no other changes.

### 2.2 What persists, in two tiers

This is the real design question. It's roguelike structure, not storage:

| Tier | Contents | Lifetime |
|---|---|---|
| **Run** | grid, active/next piece, stats, round number | one run; cleared on game over |
| **Machine** | memory files + metadata + annotations, write log, daemon state (§3), terminal history, discovered things (root?), swap files | survives runs |

The machine tier is what makes the daemon creepy. **It remembers you across runs.** Start a fresh game and `ls -al` still shows the file it took from you last time. Strong recommendation: the daemon's long-term memory (§3.2) is machine-tier and survives game over.

Save on `memory:write`, `memory:meta`, round end and `visibilitychange` (debounced). Version the save format (`{ v: 1, … }`) from day one so changing it later doesn't wipe players.

### 2.3 Surviving a cleared browser: make it diegetic

To be clear about the limits: when a player clears site data, everything client-side goes (cookies, localStorage, IndexedDB). The only ways around that are a server account, or something the player keeps themselves. "Evercookie" tricks (stashing IDs in odd browser stores, fingerprinting) are invasive dark patterns and browsers actively break them. Don't.

So make it something the player keeps, as fiction:

- **An SSH-style key.** At some point the terminal prints a key block:
  ```
  -----BEGIN BITCRA.SH SESSION KEY-----
  eJyrVkrOz0nPLy1JTVGyUjA0MlCqBQBN...
  -----END BITCRA.SH SESSION KEY-----
  ```
  It's the machine-tier save: compressed (e.g. `fflate` deflate), base64, with a checksum. On a fresh browser, `ssh-add` + paste restores it. Nobody tells the player this exists. It shows up in a file (`~/.ssh/id_bitcrash`) that `ls -a` reveals. Players who find it get the resume path. Players who don't get the clean slate they asked for when they cleared their data.
- **The key is tamperable, and that's a feature.** A player who decodes the key, edits it and re-imports it is *hacking the save*. The checksum fails and the game can respond in-fiction. Maybe it accepts the key anyway and the daemon starts at maximum awareness: `/* You think I can't tell? */`. That's a reward for the most curious players, not an anti-cheat.
- **File export/import** (`scp`-flavoured) as a plain backup for people who just want one. It's the same data.

A real server account (sync across machines) only makes sense if this goes to Steam, where Steam Cloud does it for free. Out of scope until then.

---

## 3. The daemon's eyes

This isn't too far down the road, but only the *telemetry* is urgent. Behavior can wait. The telemetry shapes §1 (per-path writes) and §2 (what's machine-tier), so it should be decided now, even though nothing acts on it yet.

### 3.1 What it observes

Everything already flows through the bus. The daemon subscribes and records; it never reaches into other modules.

| Signal | Source | Notes |
|---|---|---|
| player write | `memory:write` where `actor === 'player'` | the main input. Weighted by file and path (§3.3) and by size of change (`before` → `after`) |
| denied write | `memory:denied` | trying to get into what it locked: suspicious |
| metadata attempts | `memory:meta` | |
| terminal opens | `terminal:opened` | small; repeated opens add up |
| commands run | new `terminal:command` event | `sudo` is the big one. Its message already promises "This incident will be reported." Make that true |
| reads | `cat` of files the daemon owns | reading *its* files means you've noticed it |
| **not** a signal | `ls`, `ls -al`, `cat` of game files, `whoami` | observing should be safe. The player must be able to investigate without being punished for it, or discovery turns into a trap |

### 3.2 Two numbers, not one

A single meter can't be both "laying low cools it down" and "it remembers you". Use two:

- **Heat**: short-term attention. Rises with signals, decays each round with no player writes. Decides *how much the daemon does this turn.*
- **Suspicion**: long-term knowledge. Rises with heat (when heat crosses a threshold, suspicion goes up) and **never decays**. Machine-tier, survives runs. Decides *which stage it's in*, so it gates *what kinds of thing it does.*

```
stage = f(suspicion)        // asleep → stirring → watching → hunting
budget = g(heat, stage)     // how many actions this turn
```

Laying low lets heat cool, so the daemon goes quiet *within* its stage. It never forgets what stage you pushed it into. Crossing a stage boundary is a one-way door, and that gives the three acts their shape without scripting them.

### 3.3 Weights: what counts as aggressive

Not all edits are equal. A starter table to tune:

| Edit | Weight | Why |
|---|---|---|
| cosmetic (`ghostAlpha`, colors) | 1 | curiosity |
| scoring (`linePoints`, drop points) | 3 | cheating |
| time (`corruptGravityMs`, gravity) | 5 | taking back the time budget |
| catalog (`pieces.js` add/remove/reshape) | 5 | rewriting the game |
| glitch rate (`corruptChance`) | 8 | widening your own access |
| denied write | 4 | trying the locked door |
| `sudo` | 10 | trying to take its place |
| writing to a daemon-owned file | 15 | open war |

Scale by magnitude too: `corruptGravityMs` 3200 → 3300 is a nudge, 3200 → 99999 is a statement.

### 3.4 The daemon's turn

At each between-round stop (and, once it's hunting, occasionally mid-round), the daemon:

1. Computes its stage and budget.
2. Picks actions from a **stage-gated action table**, weighted toward **what the player actually touched** (from the write log). This is what makes its messages and actions "know what you did" without anything scripted.
3. Performs them **only through memory, as actor `'daemon'`**, so every action leaves the same kind of evidence the player can find.

Sketch of the table:

| Stage | Actions |
|---|---|
| stirring | touch mtime on a file the player edited; nudge a value back toward its default by a little |
| watching | `chown daemon` a touched file; remove group write (`0o644`); first `/* */` annotation |
| hunting | revert player edits (from the log); inject an absurd piece into `pieces.js`; tighten gravity; disable a command; annotations that quote the player's own edits back |

### 3.5 Make it a pure function

```ts
decide(state: DaemonState, log: WriteRecord[], rng: Rng): DaemonAction[]
```

There's no DOM, no bus and no randomness it doesn't own (seeded RNG). It's trivially unit-testable ("given this log, a watching daemon chowns rules.js"), reproducible when tuning, and the save file just stores `DaemonState`. A thin `daemon/daemon.ts` subscribes to the bus, calls `decide` at turn time, and applies actions through memory.

In dev, add a debug readout (heat, suspicion, stage, last decision) behind `window.bitcrash`. Tuning by feel without seeing the numbers is miserable.

### 3.6 Open questions (yours, not mine)

- **Counterplay.** What does the player fight *with*? Natural Unix candidates: `ps` (find the process), `kill` (costs something, buys time), `chmod` on files they own, finding and editing the daemon's own state file. Which of these exist decides what "Act 3" plays like.
- **Is there a win?** Root and kill it? Or pure escalation and the high score is the point?
- **What does the daemon want?** Is it defending the system, or punishing intrusion? This decides its voice: protective ("this does not belong to you") or contemptuous ("you think this helps you").

---

## Proposed first PRs

1. `memory`: shape validation, dev freeze, safety clamps in `Grid`/`Game`, `memory:meta`, credentials, write log. Add Vitest. **Stops the freeze.**
2. `terminal`: JSON5 parse + diff → per-path writes, `edit`/`nano`/`vi` editor, footer errors.
3. `fs`: annotations rendering + size accounting.
4. `persistence`: localStorage machine tier + run tier, versioned save.
5. `daemon`: telemetry + heat/suspicion + `decide()` with an empty action table. It watches, and does nothing yet.
6. Swap files, session key.
