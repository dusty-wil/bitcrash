# lib/

General-purpose helpers with **no knowledge of the game**. If it mentions pieces, rules, memory, the daemon or the terminal fiction, it doesn't belong here.

Rules:
- Imports only from other `lib/` files (or npm packages). Never from `core/`, `engine/`, `render/`, `terminal/`.
- Small, pure where possible, and tested (`lib.test.ts`, plus `diff.test.ts` and `number-format.test.ts`).
- Before writing a helper in another folder, check here. If you write one there and it turns out to be generic, move it here.

| File | What |
|---|---|
| `guards.ts` | `isRecord`, `isInt(v, min, max)`, `isString(v, maxLength)`, `isPrimitive`: runtime checks for data from saves, edits, parsed text |
| `data.ts` | `deepEqual`, `deepFreeze`, `frozenClone` |
| `diff.ts` | structural `diff(before, after)` → set / insert / delete ops, and `applyOp`. Arrays match by common prefix/suffix |
| `json.ts` | `encodeJson` / `decodeJson`: JSON that keeps `Infinity` and `NaN` |
| `hash.ts` | `fnv1a`: 32-bit, hex. Change detection, never security |
| `storage.ts` | `KeyValueStore` and `safeLocalStorage()` (null where storage is missing or throws) |
| `random.ts` | `rand`, `randomInt`, `pick`, `randomId`, `seededRandom` (repeatable, for procedural art) |
| `async.ts` | `sleep` |
| `dom.ts` | `byId` (throws if missing), `retrigger` (restart a class-driven CSS animation) |
| `unix-time.ts` | `lsTime` ("Dec 28 19:22"), `loginTime` ("Tue Dec 29 11:20:14") |
| `number-format.ts` | `formatNumber` (`999,999` / `1.55e32` / `∞`), `formatExact` (every digit, no float noise) |
| `js-format.ts` | `formatJs`: plain data printed as JS (unquoted keys, flat arrays inline); valid JSON5 |
