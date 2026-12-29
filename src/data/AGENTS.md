# data/

Default contents that **seed memory at boot**. After `main.ts` calls `memory.define`, nothing should import from here to read game values. Read from `memory` instead, or player edits won't take effect.

- `pieces.ts`: the seven standard tetrominoes. `cells` are `[x, y]` offsets from the piece's top-left. `glow` is `"r,g,b"` so it can go into `rgba()`.
- `rules.ts`: all tuning (board size, scoring, gravity curve, glitch chance, glitch gravity). Every field here is something a player may eventually edit, so names should read sensibly in `cat rules.js`.

When adding a value, think about how it reads in the terminal. These names are player-facing.
