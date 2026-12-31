# bitcra.sh

Cyberpunk Tetris where the game's own data is the second playfield. Glitched pieces open a terminal into live game memory. Hack too much and something in the system wakes up and starts hacking back.

Read this file first. Each folder under `src/` has its own `AGENTS.md` with that area's purpose and boundaries.

## The pitch, in one breath

It starts as plain Tetris. Sometimes a piece spawns with a glitched cell. Click it and a terminal opens, connected to the game's real in-memory state. The player can look around (`ls`, `cat`) and, later, edit things: the piece catalog, the rules, eventually the mechanics themselves. Each edit gets noticed. Past a threshold a **daemon** wakes up and starts fighting the player through the same files, and the player has to work out, from the evidence alone, that they're being hunted.

## Design pillars

1. **The terminal is diegetic.** It opens from inside the game world (clicking a glitched cell), not from a menu. The mechanic and the fiction are the same thing.
2. **Borrow Unix's vocabulary, don't simulate Linux.** `ls -al`, owners, groups, permission bits, mtimes. Players who know Unix get the thrill of recognizing it; players who don't pick up the patterns by playing. Implement only what serves the game.
3. **The player discovers everything.** Nothing explains that the terminal exists, that edits are tracked, or that the daemon is real. Tutorials, popups and cutscenes break the spell. Evidence does the work: a changed mtime, a file now owned by someone else, `Permission denied` on something that used to work.
4. **Aggression is proportional to meddling.** The daemon doesn't get harder over time on its own. It responds to how much the player has hacked. Laying low can cool it down. The player is always the cause.
5. **One-way communication.** The daemon may speak, SHODAN-style, but the player can never talk back. It speaks by leaving comments in files the player just edited (`/* STOP CHANGING THINGS. */`), in a slightly different hand from the player's own edits. It never names itself. If anything names it, it's a process owner in the metadata: `daemon`.
6. **Pressure is real.** The terminal doesn't pause the game. A glitched piece falls slowly while it's in play, and that slowness is the player's whole time budget. When the piece locks, the connection is severed. (A player clever enough to edit `corruptGravityMs` buys themselves more time. That's the point.)

## The arc

- **Act 1, just Tetris.** Glitched pieces show up. The terminal is optional and exploratory. The daemon is asleep.
- **Act 2, something's wrong.** Hacking has crossed a threshold. Small things change that the player didn't change: mtimes, owners, permissions, file sizes. It could pass for a bug.
- **Act 3, open warfare.** The daemon actively corrupts edits, locks files, spawns hostile or absurd pieces, and leaves messages that know what the player did. The player fights back through the same terminal.

## Structure of a run (planned)

Endless levels with **Balatro-style stops between rounds**. During a stop the player can change things they can't touch mid-round. The difficulty curve is tuned so that a vanilla player hits a wall around level 8–10: getting further *requires* hacking, and hacking is what wakes the daemon. Survive with skill → survive with hacking → survive while being hunted.

## Player identity

The player logs in at the start screen with a handle of their choosing and plays as `<handle>@bitcra.sh` (group `player`), unprivileged. Identity is that handle plus a random local id, never a device fingerprint. Game files are owned by `sys`, and their group (`player`) has write access, which is the thing the daemon can take away. `root` is not the player's to start with. `sudo` exists but refuses ("…This incident will be reported."). Escalation (`sudo su -`) is meant to be earned later, and the daemon may hold root over them.

## Aesthetic

Neon on near-black, CRT scanlines, chromatic aberration. Dark, quiet, technical; menace over flash. Main touchstones: William Gibson's *Neuromancer* (the matrix, jacking in, vast indifferent systems) and SHODAN from *System Shock* (cold, contemptuous, never panicked). Also Hacknet, TIS-100 and Shenzhen I/O for the feeling of being inside a system.

**Palette** (`src/styles/_palette.scss`, mirrored for canvas in `src/theme.ts`):

| Role | Color |
|---|---|
| Background void | `#05000a`, `#08000f`, `#0a0015` |
| Primary accent: values, titles, danger, errors | magenta `#ff0055` |
| Labels, controls, interactive, prompt | cyan `#00ffff` |
| Tertiary, cycles in border glow | violet `#bf00ff` |
| Terminal text | green `#00ff88` |
| Body text / muted | `#e0e0e0` / `#aa88cc` |

Piece colors: I `#00ffff`, O `#ffe600`, T `#bf00ff`, S `#00ff66`, Z `#ff0055`, J `#0088ff`, L `#ff6600`.

**Type:** Orbitron (display: titles, labels, numbers) and Share Tech Mono (body, terminal).

**Motion:** slow border glow cycling magenta → cyan → violet; occasional glitch jitter on titles; scanline sweep. Glitched cells are quiet (dimmed, thin chromatic edges) with stutter bursts that tear and drop out. Spent glitches are dim, static scars.

**World:** behind the game, a dim synthwave horizon: striped sun, a city skyline built from neon-outlined blocks, wireframe ridges, a slowly rolling grid floor. Atmosphere, never competition: the board stays the brightest thing on screen.

## Platform and scope

- Desktop-first web game: vanilla TypeScript + canvas, Vite, Sass. **No mobile, ever.** Tetris at speed and a typed terminal both need a real keyboard.
- If it gets traction: wrap in Electron or Tauri, then maybe Steam. Keep game logic free of DOM assumptions so that port is uneventful.
- Build a vertical slice before going wide: discover terminal → edit one thing → metadata changes on its own → find the daemon's comment.

## Architecture

```
src/
  main.ts       composition root: the only file that wires modules together
  types.ts      shared shapes (PieceDef, Rules, ActivePiece, …)
  theme.ts      canvas palette (mirrors Sass)
  core/         event bus + MEMORY, the live hackable state
  data/         default contents that seed memory at boot
  engine/       rules of play: grid, pieces, scoring, game lifecycle, input
  render/       canvas drawing + DOM HUD; read-only views
  terminal/     the in-game shell: parser, file fiction, commands
  lib/          generic helpers with no game knowledge (guards, diff, json, hashing, dom, time, formatting)
  daemon/       the adversary: watches, keeps score (heat, suspicion, debt), plays tricks through memory
  styles/       Sass partials
```

### The rules that matter

1. **Memory is the single source of truth for anything hackable.** Rules and the piece catalog live in `core/memory.ts`. Systems read from memory *at the moment they need a value*. Never copy a hackable value into a module-level constant or a cached field. If the player edits it, the game must feel it.
2. **All writes go through `memory.write` / `replace` / `chmod` / `chown` with a `Writer`**: an *actor* (`player`, `daemon` or `sys`: whose intent, for telemetry) and a *credential* (`{ user, groups }`: what permissions are checked against). This is what keeps `ls -al` honest, what permission checks hook into, and what the daemon will watch and act through. Memory contents are deep-frozen, so a direct mutation throws.
2b. **Every change is validated before it commits** (`core/schema.ts`). A write that fails validation or permissions changes nothing. Shape validation is about not crashing; gameplay balance does not belong there.
2c. **What persists:** memory (files, metadata, log), terminal history and incidents survive reloads and runs (`core/persistence.ts`); the run in progress survives reloads. A save edited outside the game still loads, but is detected and recorded (`memory.check`, run checksum).
3. **Runtime state isn't hackable state.** The grid, active piece and score belong to `Game`. They aren't files (yet). If they become hackable, they move behind memory.
4. **Modules talk through `core/events.ts`, not by reaching into each other.** The engine has no DOM access. Renderers and the HUD only read and react. The terminal touches game state only through memory.
5. **`main.ts` is the only place that knows every module exists.** Cross-module behavior (e.g. "a glitched piece locking severs the terminal") is wired there.

### Commands

- `npm run dev`: dev server with hot reload. In dev, `window.bitcrash` exposes `{ game, memory, terminal, bus, board, transmission, session, persistence, backdrop, daemon }`; press `` ` `` for the daemon readout for poking at state. `bitcrash.persistence.reset(); location.reload()` starts completely fresh (machine, run and profile). Clearing site data while the game is open works too: the page notices and stops saving rather than writing the old state back.
- `npm run build`: typecheck + tests + production build to `dist/`.
- `npm test` / `npm run test:watch`: Vitest. Tests sit next to the code (`*.test.ts`). Engine, memory and schema are DOM-free, so test them directly.
- `npm run typecheck`

### Conventions

- TypeScript strict. Classes where there's state with a lifecycle (Game, Grid, Memory, Terminal, renderers). Plain functions where there isn't (scoring, piece math, parsing, formatting).
- New terminal command: one file in `src/terminal/commands/`, one line in its `index.ts`.
- New cross-module event: add it to `EventMap` in `core/events.ts` first.
- New hackable value: add it to the type in `types.ts`, its default in `data/`, and read it live.
- Generic helper (knows nothing about the game)? It goes in `src/lib/`. Check there before writing one.
