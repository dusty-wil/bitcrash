# styles/

Sass, compiled by Vite. Entry point is `main.scss` (imported from `main.ts`).

- `_palette.scss`: every color and font as variables. **Canvas can't read these**, so `src/theme.ts` mirrors the canvas-relevant ones. Change both together.
- `_units.scss`: `u(n)`, the scaled design pixel (`calc(var(--u) * n)`; `--u` comes from `render/viewport.ts`). **Write all layout sizes as `u(n)`** so the UI scales with the window. 1–2px hairline borders and CRT scanlines stay in real px.
- `_animations.scss`: all `@keyframes`: `scanline` (rolling band), `grain`, `crtFlicker`, `glitch` (title jitter), `neonPulse`, `borderGlow` (magenta → cyan → violet), `bump`/`surge` (HUD pulses), `glitchBurst` (4-line clear), `severed` (terminal cut off).
- `_base.scss`: reset, body, and the `.crt` layer (a div in `index.html` above everything): scanlines + vignette, film grain (`::before`), rolling band (`::after`). Tune grit here.
- `_layout.scss`: side panels, panel boxes, controls legend.
- `_board.scss`: board frame, overlays, play button.
- `_terminal.scss`: terminal window, output line kinds (`.line-err`, `.line-echo`, `.line-sys`), prompt, input.

Partials `@use 'palette' as *;` to get variables. Write alpha colors as `rgba($color, a)` rather than 8-digit hex so they follow the palette.

Fonts (Orbitron, Share Tech Mono) load from Google Fonts via `<link>` in `index.html`. For an offline Electron build, vendor them locally.

Aesthetic rules: near-black void, neon accents, glow means alive, scanlines everywhere, motion slow and ambient, with glitch reserved for moments that mean something.
