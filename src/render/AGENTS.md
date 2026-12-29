# render/

Everything the player sees outside the terminal. **Read-only views:** renderers read `Game` and `memory` and never change them.

- `blocks.ts`: low-level painters in grid units: `drawBlock` (neon cell with glow and bevel), `drawGhostBlock` (faint wash + outline at `ghostAlpha`), `drawGlitchBlock` (live glitch, re-randomized every frame), `drawSpentBlock` (dead glitch: dim, scanlined, magenta scar line).
- `board-renderer.ts`: playfield, in this order: background gradient and grid lines → settled cells → ghost → active piece. Resizes its canvas from live rules. `cellAt(mouseEvent)` maps clicks to grid coordinates.
- `next-renderer.ts`: next-piece preview, glitch included, so the player can plan for it.
- `hud.ts`: DOM side panels and overlays (start, pause, game over). Event-driven only. Pulses score/lines on clears (`.bump`) and tears the level number on level-up (`.surge`).
- `viewport.ts`: UI scale. The layout is designed at a fixed size and scaled to fit the window; sets `--u` (one design pixel) on `:root` for Sass. `fitCanvas()` sizes a canvas by `scale × devicePixelRatio` and transforms the context, so drawing code stays in design pixels (`blockSize` units). Use it for any new canvas.
- `effects.ts`: transient juice built from `lines:cleared` and `piece:locked`: row bursts, lock flashes, hard-drop trails, sparks, board shake, and a full-layout `.glitch-burst` on a 4-line clear. Positions are in grid cells. Drawn by `BoardRenderer` after the active piece.

Everything redraws every frame from the loop in `main.ts`. That keeps glitches animating and means nothing has to remember to call `render()`.

Colors come from `theme.ts`, which mirrors `styles/_palette.scss`. Don't hardcode new colors here. Add them to both.

Visual language: neon glow means alive. Low alpha means a projection (the ghost). Scanlines and chromatic split mean corrupted. Dim scanlines mean dead.
