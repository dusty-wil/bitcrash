# Plan: editing, session persistence, and the daemon's eyes

Status: proposal, not implemented. Written against `main` at `4ebc150`.

Three things in order of dependency, plus the consequences of the design decisions (§4). Each later piece depends on what the earlier one records:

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

_Started: `core/profile.ts` stores the player's handle, a random id and the last login (see the start-screen login). The rest of the machine tier builds on it._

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

### 2.5 Clearing your data, and a daemon that remembers (decision)

Clearing site data is a **full, honest reset**, and the game respects it: it never writes a cleared save back, never fingerprints, and never tries to detect private browsing. Browsers make incognito detection deliberately unreliable, and treating privacy as suspicious would punish people for having it. A save that survives being cleared is the evercookie pattern; we don't do that.

That isn't a gameplay hole, because a wipe costs everything: the handle, the history, whatever was unlocked (root, discovered commands), past scores, and the daemon's grudge along with them. It's the nuclear option, a new game in all but name.

So "aggression is harder to shake off" lives **inside the save**:
- Suspicion never decays (§3.2). Heat cools when you lay low; the grudge doesn't.
- Incidents persist across runs. Starting a new run never resets the daemon; only a wipe does.
- Restoring with the session key (§2.3) brings the grudge back with everything else. The key is your whole history, not just the good parts.
- Later, an in-game wipe (`rm -rf ~`, destroying your key) can be a diegetic version of the same choice, and the daemon can treat it differently from a browser clear, because it sees it happen.
- If accounts arrive with the leaderboard (§2.4), the grudge could live server-side on the account. That's the only honest way it survives a local wipe, and it's opt-in by having an account.

### 2.4 Online leaderboard (day 2)

The carrot for breaking the score: see other people's absurd numbers. Scores are computed client-side, so **in a game about hacking, the leaderboard will be hacked.** Don't fight that; make it the content. Show *how* each score was reached:

- **clean**: no player writes to scoring files, no incidents
- **hacked**: reached through the terminal (the write log shows what was changed, and the leaderboard can show it: "linePoints[4] = 1e300")
- **forged**: the save was edited outside the game (`tamper` records, `run-tampered`)

What's already in place for it: the write log, tamper records, the run checksum and incidents. What it will need: a submission that carries the run's log (or a summary), a server, and some rate limiting. The labels are self-reported evidence, not proof; a determined forger can fake "clean". That's fine, as long as faking it takes real work.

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

### 3.6 Decisions

- **Counterplay: all of them.** `ps`, `kill`, `chmod` on files the player owns, and finding and editing the daemon's own state file. See §4.3.
- **Win condition: none. The score is the point, and it should reach absurd numbers** (quintillions and far beyond). See §4.1–4.2.
- **The daemon defends the system, aggressively.** Not just undoing edits: it progressively *solidifies* what it holds and *reclaims* territory it has lost. See §4.4. Its voice is protective and certain: the system is its, and you are a contaminant.

---

## 4. Consequences of the decisions

### 4.1 Huge numbers need a number type, decided now

JS numbers lose integer precision past `Number.MAX_SAFE_INTEGER` (about 9 × 10¹⁵): `1e18 + 1 === 1e18`. Quintillions are 10¹⁸, so the current `stats.score: number` silently stops counting small gains long before the goal. Options:

| Option | Range | Trade-off |
|---|---|---|
| plain `number` + notation | to ~1.8 × 10³⁰⁸, then `Infinity` | simplest; fine once gains are multiplicative (rounding a 10²⁰ score by a few points doesn't matter). Hits a wall at e308 |
| `BigInt` | unbounded, exact | exact but slow, no fractions, awkward with multipliers like ×1.5 |
| mantissa/exponent (`break_eternity.js`, used by incremental games) | effectively unbounded (e.g. 10^10^308) | one dependency, all score math goes through its API |

Recommendation: **introduce a `Score` abstraction now** (`engine/score.ts`: `add`, `mul`, `compare`, `format`). Back it with `number` first, and swap in `break_eternity` when play-testing shows e308 is reachable. Hacking makes that likely: one edit setting `linePoints` to `1e300` gets there in a line clear. Doing the abstraction now is cheap. Retrofitting it after score math is spread around isn't.

Two things that fall out of this:

- **Overflow is content, not a bug.** Balatro's `naneinf` is a beloved moment. When a player breaks the number type, the game should notice in-fiction: the score display corrupts, and the daemon has something to say about integer overflow.
- **Formatting:** `1,234,567` → `1.23e21` / `1.23 sextillion` (a toggle, or the notation itself as a hackable rule). Orbitron at 26px needs width budgeted in the side panel.

### 4.2 Huge numbers need multiplicative scoring

Additive line points never reach quintillions. The scoring model has to compound, like Balatro's *chips × mult*:

```
score += base(lines cleared) × mult
```

`mult` builds up over a run from hackable sources (rules, piece properties, glitch effects, combos). That gives hacking an obvious, compelling purpose: **hacking is how you get exponential, and the daemon is what stands between you and exponential.** The goal and the antagonist become one loop. Expect scoring to become its own plan doc; this is just the shape.

It also tells the daemon what to defend first: whatever feeds `mult`.

### 4.3 Counterplay toolkit

Each tool costs something, so using it is a decision, not a reflex:

| Tool | What it does | Cost / catch |
|---|---|---|
| `ps` | lists processes; the daemon appears as a process with a PID once it's awake (absent while asleep, so `ps` is also a clue) | free: observing is safe |
| `kill <pid>` | suspends the daemon for N rounds | it respawns with **more suspicion**, under a new PID; `kill -9` buys more time and costs more |
| `chmod` | the player can change mode on files *they* own (files they created, or won back) | can't touch daemon-owned files without root |
| the daemon's state file | e.g. `/var/run/daemon.state`: its heat, suspicion and targets, in plain text. Editing it is the ultimate hack: lower its suspicion, blank its target list | it's the most heavily defended file in the game (§4.4), and editing it is the loudest thing you can do |

Plus `sudo su -` as the long-term escalation, which turns the ownership fight around.

This makes a ladder: **notice it (`ls -al`) → find it (`ps`) → slow it (`kill`) → understand it (read its state) → rewrite it (edit its state)**. Each rung is discovered, never taught.

### 4.4 The daemon is territorial: model territory explicitly

Instead of a flat action table, every file (and later, individual fields) has a **hardening level** that only goes up while the daemon holds it:

| Level | State | Visible as | Player needs |
|---|---|---|---|
| 0 open | sys-owned, group-writable | `-rw-rw-r-- sys player` | nothing |
| 1 claimed | `chown daemon` | `-rw-rw-r-- daemon player` | still writable: a warning |
| 2 locked | group write removed | `-rw-r--r-- daemon daemon` | root, or win it back |
| 3 immutable | `chattr +i` | `lsattr` shows `----i----`; even root's writes fail | root **and** clear the flag first |
| 4 sealed | file hidden from `ls` / contents obfuscated | gone from `ls`; `ls -a` shows a dotfile, or `cat` shows noise | find it, decode it |

**Solidifying** means each daemon turn spends budget raising levels on files it holds. **Reclaiming** means it targets files the player owns or has won back, prioritized by value (whatever feeds `mult` first, then gravity and time, then the catalog). Winning a file back (with `kill`, root, or editing its state) knocks it down a level or two, never straight to 0. The daemon then remembers that file as contested and weights it higher next time.

So the board slowly closes, the way the Tetris board does. The player is always fighting to keep the files that feed their score open long enough to bank multiplier before the daemon locks them. That's the Act 3 loop, it falls straight out of the design pillars, and it needs no script.

Implementation notes: hardening level lives in file metadata (`FileMeta.attrs`, plus `lsattr` / `chattr` commands). `decide()` (§3.5) returns territory actions. Its own state file starts at level 3.

### 3.7 The detection cycle (open design)

**What happens today:** the daemon *hears* every change instantly through events, but only *acts* on its tick (every 8 pieces locked). In practice that already gives a delay. While the terminal is open, the only thing falling is the slow glitched piece, and its locking ends the session, so a player can always edit, check, and see their edit still there. The response comes a few pieces after they leave. But the delay is incidental, and the daemon sees everything.

**Proposal: make detection a deliberate, cron-like scan, separate from the response.**
- **Detection** runs on a schedule. At each scan it compares memory to what it saw at the last scan, like a tripwire. Changes between scans are invisible to it until the next one.
- **Response** comes on a later turn, so there's a window after detection too. The player sees their edit stand, plays with it, and later finds it reverted with an mtime newer than their own. That's the "did something just change this?" moment.
- **Its senses escalate with its stage:**
  - asleep / stirring: **tripwire only**, on file state. Edit, use it, put it back before the scan, and it never knows: *the stealth play*.
  - watching: it **reads the log** (an audit). It sees what you did even if you put it back.
  - hunting: it **scans more often**, with jitter, so the rhythm can't be perfectly gamed.
- **The schedule is discoverable:** a hidden `crontab -l` (or `ps`) shows something like `*/8 * * * * daemon --scan` (in pieces). A player who finds it can play the rhythm, which is skill expression and fits "the player discovers everything".
- **Consequences:**
  - Signals that are events today (`sudo`, denied writes, flagged changes) would become entries it reads at scan time (an `auth.log` it audits), not things it hears instantly.
  - Proportionality at tripwire stages is on the *net* change since the last scan: 2 → 1e36 → 2 is zero. At audit stages it's the whole path.
  - Its response must target the state as it is *at response time*. The player may have changed it again since.
  - Time base: pieces, like ticks (pausing doesn't help you), presented in the fiction as a cron schedule.

To decide: whether the stealth play (tripwire stages) is wanted; whether the schedule is discoverable; and the scan and response intervals.

---

## Proposed first PRs

1. ✅ `memory`: shape validation, frozen reads, safety clamps in `Grid`/`Game`, `memory:meta`, credentials, write log. Add Vitest. **Stops the freeze.** (Reads are frozen in every build, not only dev: files are tiny and rarely written, so it costs nothing, and dev and prod behave the same.)
2. ✅ `terminal`: JSON5 parse + diff → per-path writes, `edit`/`nano`/`vi` editor, footer errors. Also: weird piece shapes (gaps, up to 16×16), and pieces too big for the board save with a red flag (`memory:flagged`) and never spawn.
3. `fs`: annotations rendering + size accounting.
4. ✅ `persistence`: localStorage machine tier + run tier, versioned save. Plus the integrity layer detection needs: a baseline that rolls forward as the log is trimmed, `memory.verify()` / `check()` (replay and compare), `tamper` records, a run checksum, and incidents. Edited saves still load; the edit is recorded.
5. `engine/score`: `Score` abstraction + number formatting (number-backed for now). Can come earlier; it's independent.
6. ✅ `daemon`: first slice. Heat / suspicion / **debt** (answer in proportion, then stop), stages advancing one per turn, log-scale signal weights, a bag of eight tricks with a no-repeat rule and silence, a phrase bank, annotations, piece-skew observation, machine-tier state, dev readout. See `src/daemon/AGENTS.md`. Territory hardening levels (§4.4) beyond claim → lock are still to come.
7. Swap files, session key.
8. Separate plan: multiplicative scoring (chips × mult), which is where the huge numbers actually come from.
