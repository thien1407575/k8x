# Security review — cs-06b-2c-3 (Zone C)

Reviewer: security-reviewer subagent (independent static review of `67c308d..356d607`, ui/). **Verdict: APPROVE.**
This replaces an earlier file that the implementer model wrote about its own work. That file is not an independent review.

- **Autocomplete:**
  - Pure and cache-only: no invoke, fetch, storage or console calls. Sources load lazily, on input change or accept.
  - Caps: ≤8 suggestions, labels limited to 50 keys and 50 values per key with a scan of at most 5000 rows, and only when labels are enabled.
  - Every candidate passes the parser validators: redacted values and control/bidi characters are excluded.
  - Options render as text nodes, with option ids built from the index. Enter always parses the typed text. Tab only edits the input.
- **Named views:**
  - Built from `toRouteQuery` only. The name is trimmed, ≤64 chars and free of control/bidi characters. The size cap (≤512) is checked first.
  - `readView` reads its own properties only. Parsing goes through `normalizeColumnState` and fails closed.
- **`switchNamespace` gate:** accepts `*` or `isValidNamespace` only, with the fixed message `invalid namespace` and no echo. NamespacePicker re-validates its seeded selection (validated, de-duplicated, capped at 6).
- No new registry commands or agent paths, no deps, no innerHTML, no logging.

## Info (non-blocking follow-ups)
- `App.tsx` `getSuggestionSources`: slice entries to `MAX_LABEL_SCAN_ROWS` before mapping labels (performance).
- `views.ts` `parseColumns`: use `Object.create(null)` or a Map for `widths` (defence in depth; not exploitable today).
