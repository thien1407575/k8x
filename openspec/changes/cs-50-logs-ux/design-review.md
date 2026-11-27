# cs-50-logs-ux — G1 design review (Opus, 2026-11-27, headless)

Reviewed (docs @ 1805975, reds @ 4da60687): proposal, design, tasks, ui-ux, feature, specs/logs-ux/spec.md, and the three red files.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only: every Allowed file is under `ui/src` (`lib/logs/*`, `Icon.tsx`, `LogsView.tsx`); no Rust/Zone A/B.

## Sync
`git merge --no-edit ai/cc/p1-integration`: Already up to date (base 234ee9d).

## Facts spot-checked in code
- `LogsView.tsx`: `Load older` is a text button (:418), `log-ts` prints raw `line.ts` (:570), no `text-2xs`, `ROW_HEIGHT = 20`, previous toggle + `restartCount` exist (:335) - matches the proposal's "already fixed" table.
- LogsView is mounted from `App.tsx:5379` via `renderTabBody`, not inside CS-46 `InspectorFrame`: no overlap with CS-46. CS-45 (24 px / `min-h-hit`) is already in `IconButton`. CS-51 not merged; CS-52 does not touch Logs.
- `Icon.cs38.test.tsx:72` pins the first ORIGINAL names as a prefix, so `load-older` must be APPENDED to `ICON_NAMES`, not inserted.
- `LogsView.test.tsx:144` asserts the raw RFC 3339 `log-ts` text: expected Integrity-ack.

## Red-test verification (executed at G1, node_modules junctioned from the main checkout)
`vitest run level.test.ts timestamp.test.ts LogsView.cs50.test.tsx`: 3 files failed, **6 failed | 2 passed**. The two lib files fail on the missing module (new pure files: right reason); the LogsView.cs50 failures are missing `data-level`/`log-level`, raw `log-ts`, no `logs-target`, text Load older, no `logs-previous-banner`. The 2 passes are the Follow icon-only pins (documented in tasks.md). No fixture/import breakage.

## Issue found and fixed in docs (was HIGH, now closed)
design §6 / ui-ux §4 promised "Follow pressed = accent tint via className". `IconButton.className` is layout tokens only (frozen contract) and there is no `aria-pressed` style, so this was unbuildable inside the Allowed files and no test covers it. Fixed: tint dropped, new Q6 (shared pressed style, follow-up CS). State stays via `aria-pressed` + glyph + paused status row.

## Assessment
- Derived-at-render level/timestamp keeps ring, search, sanitiser and virtualizer untouched; detection bounded to 256 chars with linear regexes; tag is text (not colour-alone); only existing tokens (#36 ok). #57 kept for Load older/Follow with aria-label + tooltip + 24 px.
- Banner and target header sit outside the virtualised region, so `scrollToIndex` offsets are safe. Slice split is serial and small.

## Binding conditions
1. 50-1: append `load-older` to the END of `ICON_NAMES` (Icon.cs38 prefix pin); redraw `follow` without renaming.
2. Integrity-ack limited to `Icon.cs38.test.tsx` and `LogsView.test.tsx:144`; anything else failing is a regression.
3. Do not add a pressed tint or colour classes to `IconButton` callers (Q6).
4. Rebase on the branch tip before 50-1 (CS-51 may also touch `Icon.tsx`); never resolve by editing tests.

## Rulings (provisional, recommended options)
Q1 level filter chips: separate follow-up CS. Q2 previous-container exit code: later CS, banner shows restart count only. Q3 tab-strip label size: tab-strip CS. Q4 UTC time-only: keep. Q5 detection always on: keep. Q6 shared pressed style: follow-up.

VERDICT: APPROVED
Reviewed-Commit: 180597590e0b04e13904ca46cc28fe5194176a91
