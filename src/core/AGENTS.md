# core/

Infrastructure every other area depends on. Nothing in here knows about Tetris.

## memory.ts: the live hackable state

The heart of the hacking mechanic. Holds every "file" the player can see in the terminal (`pieces.js`, `rules.js`), each with Unix-style metadata: `owner`, `group`, `mode`, `mtime`, plus a hidden `lastWriter`.

- **Read live.** `memory.read('rules.js').corruptChance` at the moment you need it. Don't cache.
- **Write through the gateway.** `write(file, path, value, actor)`, `replace`, `chmod`, `chown`. Each one updates metadata and emits `memory:write`. A permission failure emits `memory:denied` and throws `PermissionError`.
- **Actors:** `player` (permission-checked against owner/group/mode), `daemon` and `sys` (privileged). The daemon's whole toolkit is these same functions.
- `ls -al` shows owner/group/mode/mtime. `lastWriter` is deliberately *not* shown. The player has to infer tampering from what Unix would actually show them.
- Default file ownership: owner `sys`, group `player`, mode `0o664`. The player can write through the group bit, which is exactly what the daemon can revoke (`chmod 0o644`) or reassign (`chown`).

To add a file: add it to `FileMap`, give it a default in `data/`, `memory.define` it in `main.ts`.

## events.ts: typed pub/sub

`bus.on(event, handler)` returns an unsubscribe function. `bus.emit(event, payload)`. Every event and its payload type lives in `EventMap`. Add new events there first so emitters and listeners stay in sync. Prefer an event over importing another module to poke it.
