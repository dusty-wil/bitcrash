# styles/

Sass, compiled by Vite. Entry point is `main.scss` (imported from `main.ts`).

- `_palette.scss`: every color and font as variables. **Canvas can't read these**, so `src/theme.ts` mirrors the canvas-relevant ones. Change both together.
- `_animations.scss`: all `@keyframes`: `scanline`, `glitch` (title jitter), `neonPulse`, `borderGlow` (magenta → cyan → violet), `severed` (terminal cut off).
- `_base.scss`: reset, body, full-screen CRT scanline overlay.
- `_layout.scss`: side panels, panel boxes, controls legend.
- `_board.scss`: board frame, overlays, play button.
- `_terminal.scss`: terminal window, output line kinds (`.line-err`, `.line-echo`, `.line-sys`), prompt, input.

Partials `@use 'palette' as *;` to get variables. Write alpha colors as `rgba($color, a)` rather than 8-digit hex so they follow the palette.

Fonts (Orbitron, Share Tech Mono) load from Google Fonts via `<link>` in `index.html`. For an offline Electron build, vendor them locally.

Aesthetic rules: near-black void, neon accents, glow means alive, scanlines everywhere, motion slow and ambient, with glitch reserved for moments that mean something.
