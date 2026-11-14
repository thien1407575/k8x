# CS-06b-2c-2 — Security carry-overs (LOW-1/LOW-2), type scale + numeric columns, titlebar namespace picker

> **Scope re-cut (2026-11-14, planner).** The proposal-only draft of this slice (autocomplete from cache + named-view shape + namespace picker, ~25–30 tests) became too big once the 2c-1 security carry-overs and the folded-in `cs-ui-q2` were added (60 acceptance tests; the rule is ~45). This change keeps **security carry-overs + type scale / numeric columns + namespace picker**. **Autocomplete and the named-view shape move to the proposal-only follow-up [`../cs-06b-2c-3-autocomplete-views/`](../cs-06b-2c-3-autocomplete-views/proposal.md)**, which reuses the cache-only namespace helper added here. The change id stays (renaming would orphan `docs/vi/TASKS.md` and the 2c-1 references).
> Depends on **CS-06b-2c-1** (merged on integration `cff0c61`). Supersedes `../cs-ui-q2-type-scale/proposal.md` (folded in).

## Why

1. **Security (cs-06b-2c-1 review `security-review.md`, carried findings).**
   - LOW-1: `parseFilter` still accepts control / bidi characters typed or pasted by the user. The route codec refuses to encode such a filter (fails closed), but a pasted `-l` value with a newline must also never reach "Copy as kubectl", and — found while planning — a pasted selector whose parse fails makes `FilterBar` silently copy a **broader** (scope-only) command (verified: `appliedText = "-l app=a\u0007b"` copies `kubectl get pods --context … -n …` today).
   - LOW-2: `bufferPending` bounds only upsert rows; delete-only/empty batches still grow `batches` while a subset run is opening.
2. **cs-ui-q2 (deferred from cs-ui-q1).** Typography is ad hoc (only `body 13px`; 10 `text-[10px|11px]` literals); numeric columns have tabular numerals but are left-aligned.
3. **UXR-12 GUI half.** 2a only offers `-n a,b` typed in the filter. A titlebar multi-select picker (with manual entry for users who cannot list namespaces, UXR-3) writes the same `-n a,b` through the same path (CLI-first).

## Scope (Zone C only — no Rust, no IPC, no dependency, no new registry command)

- `parse.ts`: reject control/bidi (shared predicate + fixed message with the route codec), export `isValidNamespace`.
- `liveMulti.ts`: additive batch-count cap on the pending buffer.
- `FilterBar.tsx`: "Copy as kubectl" refuses when the applied text does not parse (no scope-only fallback).
- `index.css` + five components: type-scale tokens, `body` on the base token, no ad-hoc `text-[Npx]`.
- `PodsTable.tsx`, `ResourceTable.tsx`: right-aligned numeric columns (header + cells).
- New: `lib/namespaces.ts` (cache-only list, manual entry, selection, `-n` AST), `lib/table/numeric.ts`, `components/NamespacePicker.tsx`; `App.tsx` wiring in the titlebar.

## Out of scope

- Autocomplete, named-view shape → `cs-06b-2c-3-autocomplete-views` (proposal-only).
- `labelKeys` allow-list on `WatchPodsRequest` (Zone B) and persistence of views/columns (CS-07, Zone A) — unchanged from the 2c proposal.
- Any agent path to change the namespace list or the context (DECISIONS #34): the picker is a user surface; no new command id.

## Resolved open questions (from the draft)

- Picker with ≥ 2 names writes into the **current tab's** filter (like Enter), not a new tab.
- Manual entry of a namespace that is not in the cache is **allowed** when it is DNS-1123 valid (UXR-3).
