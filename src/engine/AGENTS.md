# engine/

The rules of play. **No DOM, no canvas, no terminal.** The engine changes state and emits events; everything visible reacts to those events.

- `game.ts`: `Game` owns runtime state (grid, active and next piece, stats, status) and the lifecycle (start / pause / over). Gravity uses an accumulator driven by `update(dtMs)` from the frame loop in `main.ts`. There are no timers to reset when speed changes.
- `grid.ts`: `Grid`: settled cells, collision (`fits`), landing row (`dropY`), `lock`, `clearFullRows`. `version` bumps on every change to settled cells (the board renderer caches against it), so mutate cells only through these methods.
- `piece.ts`: pure functions: spawn a piece from a def, random pick, rotation with simple wall kicks, glitch-cell position.
- `scoring.ts`: pure functions: line points, level from lines, gravity for level.
- `input.ts`: keyboard → `Game` methods. The only place key bindings live. Ignores input while the terminal has the keyboard.

## Behavior worth knowing

- **Glitched pieces.** A spawned piece has a `corruptChance` of carrying one glitched cell (`corrupted` index into `cells`). While it's falling, gravity is `corruptGravityMs` (slow): that's the player's terminal time budget. Only the *falling* glitched cell is clickable (`isLiveGlitchAt`).
- **On lock**, the glitched cell becomes `spent`: inert, drawn as a scar, no longer clickable. `piece:locked` carries `wasCorrupted` (which `main.ts` uses to sever the terminal), plus the landed cells, color/glow and hard-drop distance for effects. Full rows emit `lines:cleared` with each row's pre-collapse index and contents.
- Active pieces copy their color/glow at spawn, so deleting or editing a piece type mid-fall can't break the falling piece.
- An empty piece catalog ends the game rather than crashing. That's reachable once players can edit `pieces.js`; treat it as a design hook (a "segfault" ending?), not a bug.
- `cols`/`rows` are read when a game starts. Changing them mid-game isn't supported yet: the grid would need resizing.
- **Safety backstops** (validation should make these unreachable; nothing typed in the terminal may hang the tab): `Grid.fits` is false for an empty cell list, `Grid.dropY` is capped at the board height, and `Game.update` floors gravity at `MIN_GRAVITY_MS` (16) and moves at most `MAX_STEPS_PER_UPDATE` rows per frame.
- **Weird shapes are allowed.** Pieces can have gaps (`[]  []  []`), be one cell, or be up to 16×16. Cells are normalized to start at (0, 0) on spawn. Pieces too big for the board *in play* (`grid.cols/rows`, not `rules.js`, which may have changed mid-run) are skipped by `randomDef`; if nothing fits, the run ends. Memory flags such pieces when they're saved.
- **Saving a run:** `game.snapshot()` (null unless running/paused) and `game.restore(snap)`, which shape-checks with `run-snapshot.ts` (`isRunSnapshot`) and changes nothing if it fails. A restored run comes back **idle and `resumable`**: nothing falls until `resume()`. `start()` always begins fresh.
