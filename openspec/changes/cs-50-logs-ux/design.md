# CS-50 — Design (frozen at G1, Opus self-approved per #52)

No Rust, no IPC, no new dependency, no `bindings.ts`/`api.ts` change. UI lane, three serial slices. The mockup `phase4-v1.html` covers every Logs state used here (Logs dock, Previous container on/off, Follow), so no `mockup.html` is added.

## 1. Data flow (unchanged)

`LogSessions` store → `LogBuffer` (sanitised `StoredLine { n, ts, text }`) → `LogsView` virtualizer (fixed row 20 px). Level and timestamp formatting are **derived at render time** from `line.text` / `line.ts`; nothing is stored, so ring, search and sanitiser are untouched.

## 2. Level detection — `ui/src/lib/logs/level.ts` (NEW, pure)

```ts
export type LogLevel = "error" | "warn" | "info" | "debug";
export function detectLogLevel(text: string): LogLevel | null;
export const LEVEL_TAG: Record<LogLevel, string>;   // ERR | WARN | INFO | DBG
export const LEVEL_CLASS: Record<LogLevel, string>; // text-err | text-warn | text-info | text-faint
```

- Looks only at `text.slice(0, 256)` (bounded; no unbounded regex on untrusted input, matches the CS-06 ReDoS posture). Regexes are linear (anchored or simple alternations, no nested quantifiers).
- Recognised, in order:
  1. logfmt key: `(?:^|\s)(?:level|lvl|severity)=<word>`;
  2. JSON key: `"(?:level|lvl|severity)"\s*:\s*"<word>"`;
  3. klog prefix: `^[IWEF]\d{4}\s` (I=info, W=warn, E=error, F=error);
  4. leading token after an optional timestamp (ISO `T`/space form, optional `,mmm`/`.fff`/`Z`) or an optional `[`: `<word>` followed by a non-word char or end.
- `<word>` mapping, case-insensitive: `fatal|panic|crit|critical|error|err` → `error`; `warn|warning` → `warn`; `info|notice` → `info`; `debug|trace` → `debug`. Anything else → `null`.
- A bare word later in the message ("request failed with error 500") never matches; no level → `null` → plain line, no tag, no colour.
- Presentation: the **tag is text** (`ERR`/`WARN`/`INFO`/`DBG`, fixed 4-char column, `mono`, `font-semibold`) so level is never colour-alone (D3). Classes are the existing tokens; light/dark contrast is already pinned by `index.css.test.ts` for `err/warn/info/faint` on all four surfaces.
- The **message** is coloured (`text-err`) for `error` only; warn/info/debug leave the message in `fg` (tag-only), so a busy stream does not turn into a rainbow. Search `<mark>` is unchanged and renders inside the coloured span.

## 3. Timestamp — `ui/src/lib/logs/timestamp.ts` (NEW, pure)

```ts
export function formatLogTs(ts: string): { short: string; full: string };
```

- Parses RFC 3339 `YYYY-MM-DDTHH:MM:SS[.f{1,9}](Z|±HH:MM)` with a regex (no `Date`, so ns precision, no float and no host-timezone dependence). `short` = UTC `HH:MM:SS.mmm`, fraction **truncated** (never rounded up) and zero-padded to 3; numeric offsets are converted to UTC. `full` = the input unchanged.
- Not RFC 3339 (including empty) → `{ short: ts, full: ts }`; never throws, never blank.
- UTC (not local) because `kubectl --timestamps` and every other log source in a cluster are UTC, the value is deterministic in tests, and DST cannot reorder lines. The tooltip carries the full original (with its zone and ns). Date is omitted from `short` (a tail is rarely > 24 h; the tooltip has it). See Q4.

## 4. LogsView layout (slice 50-2)

Row: `[ts?] [level tag column] [message]`, `gap-2`, `text-xs` mono, `ROW_HEIGHT` 20 unchanged (11.6 px × 1.4 fits).

- Level column is always reserved (fixed-width, `min-w-0 shrink-0`) so messages align whether or not a line has a level. Lines with no level render an empty spacer, no `log-level` node.
- `data-testid="log-line"` gains `data-level` (absent when no level). Tag `data-testid="log-level"`, message `data-testid="log-msg"` (the existing message span).
- `log-ts`: `short` as text, `title={full}`. Shown only when the existing Show timestamps toggle is on (default unchanged).
- Header row `data-testid="logs-target"` (first row above the toolbar): `<span class="mono text-xs text-muted">pod/<name></span>` plus `· <namespace>`. Body size; no `text-2xs` anywhere in `LogsView` (test pins `.text-2xs` absent). The container picker stays in the toolbar.

## 5. Icons (slice 50-1, `Icon.tsx` only)

- Add `load-older` to `ICON_NAMES`: arrow up to a top bar, e.g. `M3 3h10M8 13V6M4.5 9 8 5.5 11.5 9`. Differs from `arrow-up` (previous match) by the bar, so the two rows do not look alike.
- Redraw `follow` (keep the name — no `ICON_NAMES` change): play triangle + end bar ("jump to live end"), e.g. `M4.5 3.5v9l6.5-4.5z M13 3.5v9`. The old drawing (arrow into a line) read as Download.
- `Icon.cs38.test.tsx` pins the exact name set → **Integrity-ack** (adds `load-older`). Rebase first: CS-51/52 also touched `Icon.tsx`.

## 6. Toolbar (slice 50-3)

- **Follow**: stays an `IconButton` named `Follow`, `aria-pressed`, testid `logs-follow` (constant label + `aria-pressed`; CS-15 tests rely on it). No pressed tint is added in this CS (G1 fix): `IconButton.className` is layout tokens only and the shared button has no `aria-pressed` style, so a tint needs a shared-chrome change outside the Allowed files (Q6). State stays exposed through `aria-pressed`, the new glyph, and the status row `N new lines` while paused. Mockup `Following/Paused` text rejected for #57.
- **Load older**: `IconButton icon="load-older" label="Load older lines"`, testid `logs-load-older`, same behaviour (tail × 4, capped 50 000) and same visibility rule (hidden when tail is All). Stays in the toolbar (not a top row inside the virtualized region: a sticky row would shift every `scrollToIndex` offset). Mockup deviation noted in `ui-ux.md`.
- **Previous container banner**: when `options.previous` is true, render a `role="status"` strip (`data-testid="logs-previous-banner"`) between the toolbar and the log region: `Previous instance of <container> · restarted <N>×`. `N` = `restartCount` of the selected container row (already loaded). Not rendered when `previous` is false. No exit code / time (Q2).

## 7. Zone, review, tests

Zone C throughout; reviewer Claude (no Zone A/B file). Red tests (new files, planner-owned, READ-ONLY): `lib/logs/level.test.ts`, `lib/logs/timestamp.test.ts`, `components/logs/LogsView.cs50.test.tsx`. Written without being run in the planning session (no `node_modules` in the worktree); the first implementer run must confirm each fails for the reason in `tasks.md` before coding.

Expected existing-test impact (Integrity-ack, exact): `components/logs/LogsView.test.tsx:144` (raw `log-ts` text → short form); `components/icons/Icon.cs38.test.tsx` (name set gains `load-older`). Anything else failing is a real regression. `App.logs.test.tsx` / `PodsTable.logs.test.tsx` must stay green.

## 8. Open questions (recommendation first)

- **Q1 Level filter chips** (mockup E/W/I/D toggles). Needs a visible-index mapping over virtualizer, search matches, `scrollToIndex`, "Showing N lines". Recommend: separate follow-up CS after 50 ships; tag + colour already give the scan benefit.
- **Q2 Previous container details** (exit code, terminated-at, "restart #N" the mockup shows). `PodContainers` has only `restartCount`; the data exists in pod `ContainerStatus.lastState.terminated` (inspector types) but LogsView does not receive it and `App.tsx` is a hot file. Recommend: ship the banner with restart count now; add terminated reason/exit code via a small prop plumb or backend field in a later CS.
- **Q3 Tab label size** (`TabStrip.tsx:397`, `text-2xs`, shared chrome used by every kind). Recommend: raise in the tab-strip CS (critique §3 Chrome), not here; LogsView itself has no sub-body-size label after this CS.
- **Q4 Timestamp zone/date**. UTC, time only. Recommend keep; a local-time / date-on-day-change option can ride on the Settings "Show timestamps" row later.
- **Q5 Level detection always on?** Detection is heuristic. Recommend always on (the tag is text, harmless on a miss); revisit if users report false positives.
- **Q6 Pressed-state style for icon toggles** (Follow, Wrap, Timestamps, Previous container). `IconButton` has no `aria-pressed` visual. Recommend: one shared-chrome follow-up (IconButton token variant + its pin tests), not CS-50.
