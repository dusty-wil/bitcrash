# render/

Everything the player sees outside the terminal. **Read-only views:** renderers read `Game` and `memory` and never change them.

- `blocks.ts`: low-level painters in grid units: `drawBlock` (neon cell with glow and bevel), `drawGhostBlock` (faint wash + outline at `ghostAlpha`), `drawGlitchBlock` (live glitch, re-randomized every frame), `drawSpentBlock` (dead glitch: dim, scanlined, magenta scar line).
- `board-renderer.ts`: playfield, in this order: background gradient and grid lines → settled cells → ghost → active piece. Resizes its canvas from live rules. `cellAt(mouseEvent)` maps clicks to grid coordinates.
- `next-renderer.ts`: next-piece preview, glitch included, so the player can plan for it.
- `hud.ts`: DOM side panels and overlays (start, pause, game over). Event-driven only.

Everything redraws every frame from the loop in `main.ts`. That keeps glitches animating and means nothing has to remember to call `render()`.

Colors come from `theme.ts`, which mirrors `styles/_palette.scss`. Don't hardcode new colors here. Add them to both.

Visual language: neon glow means alive. Low alpha means a projection (the ghost). Scanlines and chromatic split mean corrupted. Dim scanlines mean dead.
