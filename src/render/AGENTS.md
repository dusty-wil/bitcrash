# render/

Everything the player sees outside the terminal. **Read-only views:** renderers read `Game` and `memory` and never change them.

- `blocks.ts`: low-level painters in grid units: `drawBlock` (neon cell with glow and bevel), `drawGhostBlock` (faint wash + outline at `ghostAlpha`), `drawGlitchBlock` (live glitch: quiet at rest, the piece's own color dimmed and scanlined with thin chromatic edges; then stutter bursts on an uneven clock, tearing into shifted bands, dead pixels, the odd dropout frame. Each glitched cell bursts on its own schedule), `drawSpentBlock` (dead glitch: dim, scanlined, magenta scar line).
- `board-renderer.ts`: playfield, in this order: background gradient and grid lines → settled cells → ghost → active piece. Resizes its canvas from live rules. `cellAt(mouseEvent)` maps clicks to grid coordinates.
- `next-renderer.ts`: next-piece preview, glitch included, so the player can plan for it. Pieces bigger than 4×4 are scaled down to fit, not clipped.
- `hud.ts`: DOM side panels and overlays (start, pause, game over). Event-driven only. Numbers go through `lib/number-format.ts`; every digit is in the hover title, and `--fit` shrinks the font if a value is still wider than its box.
- `transmission.ts`: **a channel, not just an effect.** Text typed character by character with a human rhythm and a block cursor; `ask()` takes inline input. Any key or click finishes the current line. Today the system uses it for the login; the daemon is meant to speak through the same panel, in the same rhythm.
- `intro.ts`: the start screen as a terminal login. First visit: `bitcra.sh login:` (must answer before Start appears). Later: `Last login: … from chrome/linux`. It's the *system* talking: in Act 1 nothing here may hint at the daemon.
- `host.ts`: what the browser says without asking: OS, browser, time zone, screen, cores, language. Read and shown locally, never sent. (No IP or location: those need a server or a permission prompt.) Pulses score/lines on clears (`.bump`) and tears the level number on level-up (`.surge`).
- `viewport.ts`: UI scale. The layout is designed at a fixed size and scaled to fit the window; sets `--u` (one design pixel) on `:root` for Sass. `fitCanvas()` sizes a canvas by `scale × devicePixelRatio` and transforms the context, so drawing code stays in design pixels (`blockSize` units). Use it for any new canvas.
- `backdrop.ts`: the synthwave world behind the game, on two fixed canvases under everything. Sky, stars, a striped sun, a **skyline built from blocks** (neon-outlined cells, lit windows, tetromino-stepped tops, antennas; two depths), and wireframe ridges are painted **once per resize**. Only the perspective grid floor is redrawn each frame (~0.1ms). The sun is placed in the widest open space beside `.game-wrapper` so it's actually visible; the skyline dips around it. Line clears flare the horizon. `prefers-reduced-motion` stops the floor scrolling. The layout is seeded (`seededRandom`), so the city is the same every visit. Kept dim (CSS `opacity`) so the board stays the brightest thing on screen.
- `effects.ts`: transient juice built from `lines:cleared` and `piece:locked`: row bursts, lock flashes, hard-drop trails, sparks, board shake, and a full-layout `.glitch-burst` on a 4-line clear. Positions are in grid cells. Drawn by `BoardRenderer` after the active piece.

Everything redraws every frame from the loop in `main.ts`. That keeps glitches animating and means nothing has to remember to call `render()`.

## Performance

Canvases run at UI scale × devicePixelRatio (often 900×1800 for the board), and `shadowBlur` is very expensive at that size. Drawing ~170 glowing blocks directly cost ~7ms a frame. The frame rate held, but input lag grew as the stack filled. Two caches keep a frame under 0.5ms:

- `drawBlock` paints each distinct block (color, glow, size, device scale) once into a sprite and blits it after that.
- `BoardRenderer` draws background, grid lines and settled cells into an offscreen layer, rebuilt only when `grid.version`, the grid instance, the canvas size or `blockSize` changes.

Keep `shadowBlur` and CSS `filter` out of anything drawn per cell per frame. Transient effects (a handful of cells for a few hundred ms) are fine.

Colors come from `theme.ts`, which mirrors `styles/_palette.scss`. Don't hardcode new colors here. Add them to both.

Visual language: neon glow means alive. Low alpha means a projection (the ghost). Scanlines and chromatic split mean corrupted. Dim scanlines mean dead.
