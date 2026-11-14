# Security review — cs-06b-2c-1 (Zone C)

Reviewer: security-reviewer subagent (static review of `38b5d4f..5edf0aa`). **Verdict: APPROVE.**

## Closed from the cs-06b-2b review
- **L2:** `routeToFilter` rejects decoded C0, DEL/C1 and bidi characters (U+202A–202E, U+2066–2069) in every known param. The check runs before the `q` guard and `parseFilter`, iterates code units, and returns the fixed `ROUTE_CONTROL_CHARS_MESSAGE` without echoing input.
- **L3:** agent-facing decode failures return `invalid route`. The other failure texts are static.
- **L4 + R6:** `view.showWorkloads` reports ok only when `openOutcome` shows the canonical route stored on the tab. `dispatchShell` updates `shellRef.current` synchronously.
- **L1:** `bufferPending` freezes at `MERGED_HARD_MAX_ROWS` and replays through `forceCollapse`. The buffer resets in `finally`.
- **Info:**
  - `awaitPendingCloses` has a 5000 ms deadline.
  - `HEADER_SORT_COLUMN` and the widths lookup use `Object.hasOwn`.
- **Column state:**
  - Prototype keys are dropped. `hidden` holds at most 32 entries, widths are clamped to 48–640, and `name` can never be hidden.
  - Column changes never reopen watches or enter the route text.
- **DECISIONS #34:** no new registry commands.
- **Hygiene:** no new deps, no innerHTML, no logging.

## Findings (carried to cs-06b-2c-2)
- **LOW-1 (Deviation 5):** `parseFilter` still accepts control/bidi characters typed or pasted by the user.
  - This fails closed: the route refuses to encode such a filter.
  - Fix in 2c-2: reject control/bidi characters in `parseFilter` with the same fixed message.
  - Also check that "Copy as kubectl" can never carry a newline from a pasted `-l` value.
- **LOW-2:** `bufferPending` bounds only upsert rows. Delete-only or empty batches still grow `batches` while the subset run is opening. Fix: add a batch-count cap (e.g. 10 000) or count every delta.
- **INFO:** repeated MODIFIED events count more than once toward the cap. This fails safe, and the warning count is approximate.
