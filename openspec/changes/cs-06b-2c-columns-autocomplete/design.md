# CS-06b-2c-1 — Design: cs-06b-2b security follow-ups (L1–L4, Info) + per-tab column resize / hide (UXR-11)

- **Zone:** **C** only (`ui/**`, docs). **Zone A: không chạm. Zone B: không chạm** (no Rust, no IPC, `bindings.ts` unchanged, no dependency).
- **Implementer đề xuất:** Claude **Sonnet** (`implementer`) for `ui/src/App.tsx` (watch lifecycle: close wait, pending buffer, deep-link handler — the CS-20 gate items live here). Pure layers (`route.ts`, `closeWait.ts`, `liveMulti.ts`, `podColumns.ts`, `shellStore.ts`) and the components (`PodsTable.tsx`, `PodsColumnsMenu.tsx`) can go to a cheap model, in the layer order of tasks.md. **`security-reviewer` before merge: required** (closes L1–L4 of the 2b review; L2/L4 gate CS-20).
- **Phụ thuộc:** CS-06b-2b (merged on integration `1b0fa2f`), CS-18a (shell), CS-16a/b (registry).
- **Deps mới:** none.
- **Design gate (DECISIONS #28):** touches `ui/` → `feature.md` + `ui-ux.md` (designer) + `design-review.md` `VERDICT: APPROVED` (Claude) before code. The planner does not write them.
- **Split:** proposal.md §Split — autocomplete, named-view shape, titlebar namespace picker → `../cs-06b-2c-2-autocomplete-views/` (proposal-only). `labelKeys` allow-list (Zone B) out of 2c.

## DECISIONS (planner rulings, binding)

### D-S1 — L2: control / bidi characters rejected after decoding (route codec)

`routeToFilter`, right after reading the known params (`ROUTE_PARAMS`) and **before** the `q` guard and `parseFilter`: any known value containing a code unit in U+0000–U+001F, U+007F–U+009F, U+202A–U+202E or U+2066–U+2069 → `{ ok: false, message: ROUTE_CONTROL_CHARS_MESSAGE }` (fixed text, never the value). Unknown params are still ignored (never read, never checked). Applies to every caller (deep link, tab restore — a restored tab with such a route starts empty, as any decode failure). Implement with a code-unit loop (`charCodeAt`) — a regex with `\u0000` trips eslint `no-control-regex`.

### D-S2 — L3: one generic message for every deep-link decode failure

`view.showWorkloads`: `routeToFilter` failure → `{ ok: false, code: "failed", message: INVALID_ROUTE_MESSAGE }` (`"invalid route"`), for **every** source (palette has no route input; agents get no decoded value back). Codec / parser messages are **not** changed (FilterBar, tab restore and old tests rely on them).

### D-S3 — L4: success only when the canonical route is on the tab

`view.showWorkloads` with `route`: after decoding, `request = { kind: "workloads", clusterId, namespace, target: PODS_TARGET, route: toRouteQuery(ast) }`; `outcome = openOutcome(shellRef.current, request)` (pure, frozen below) **before** dispatching:
- `outcome.id === null` (zone full of pinned/session tabs, invalid request) → `{ ok: false, code: "failed", message: TAB_NOT_OPENED_MESSAGE }` — nothing dispatched;
- `route !== ""` and `outcome.state.activities[outcome.id].route !== route` (canonical route > 8192 — `toRouteQuery` re-encodes `=`/`,`, so an 8 004-char input can become 12 200) → `{ ok: false, code: "failed", message: ROUTE_NOT_STORED_MESSAGE }` — nothing dispatched;
- else dispatch the same `open` → `{ ok: true, value: { namespace } }` (unchanged).
Without `route`, the handler keeps today's behaviour except the rejected-open case also returns `TAB_NOT_OPENED_MESSAGE` (it used to claim `ok: true`).

### D-S4 — L1: the pending buffer is bounded

`multiPendingRef` becomes a `PendingBuffer` fed through `bufferPending` (cap `MERGED_HARD_MAX_ROWS` upserts). On overflow the buffered batches are dropped at once and every later batch of that opening run is ignored; the count freezes (same as `collapseMulti` freezes the warning). After `subscribeMulti` the run dispatches, when `overflow`, a multi-reducer action that applies `forceCollapse(state, { count: buf.rows, limit: allowLarge ? MERGED_HARD_MAX_ROWS : MERGED_LARGE_LIST_THRESHOLD })` (limit as multiView rule 1), then replays `buf.batches` (empty on overflow). The existing tooLarge effect then closes every watch. The buffer is reset to `EMPTY_PENDING` wherever it is cleared today.

### D-S5 — Info: bounded close wait; `Object.hasOwn`

- `run` replaces its `while (closingRef.current.size > 0)` loop with `awaitPendingCloses(closingRef.current, () => token === watchToken.current)` (`CLOSE_WAIT_TIMEOUT_MS` = 5 000); `"superseded"` → return; `"timedOut"` → proceed (the hung closes were dropped from the set — self-DoS only, the per-cluster cap is enforced by Rust anyway). `trackClose` unchanged.
- `PodsTable`: `HEADER_SORT_COLUMN[col]` → `Object.hasOwn(HEADER_SORT_COLUMN, col) ? HEADER_SORT_COLUMN[col] : undefined` (defence in depth; header strings are fixed today, so **no black-box test** — review item).

### D-C1 — Column state lives on the activity, NOT in the filter route

`Activity.columns?: PodColumnState` + shell action `setColumns` (frozen below). Rejected alternative: column params inside `Activity.route` — the liveId effect re-decodes and **restarts the watch** whenever the stored route changes, Esc stores `""` (would wipe columns), D5 of 2b freezes `route = toRouteQuery(ast)` and `ROUTE_PARAMS` is asserted by two tests. A separate field travels with the tab the same way (history, Alt+←/→, dedupe keeps it) and never touches watches. The 2c-2 named view composes `toRouteQuery(ast)` + a column codec.

### D-C2 — What is managed

- Ids: `status, name, namespace, ready, restarts, cpu, mem, node, ip, age` (table order). `name` is never hidden (at least one column stays). `namespace` only matters when the column is shown (`-A`/subset), `cpu`/`mem` only with usage columns.
- **Out:** label columns (`-L`, `--show-labels` — the filter owns them) and the actions column: never hidden, never resized here.
- Widths: integer px in [48, 640]; keyboard step 16 (Shift 64); default base 120 when nothing is stored and nothing is measurable. Untrusted `hidden` > 32 entries → rejected.
- No persistence (CS-07); no new command id; no agent surface.

## Sự thật đã kiểm (code at `1b0fa2f`)

1. `routeToFilter("q=foo%E2%80%AE")`, `q=a%1Bb`, `q=a%C2%85b`, `fs=metadata.name%3Da%07` all decode `ok` today (probe run); `l=…%7F…` and `L=…%1B` already fail in the parser (with messages that echo the value — L3).
2. `ns=a,b,c,d,e,f,g` fails with "too many namespaces in `-n` (max 6)…"; `ns=Bad_NS` with a message echoing `Bad_NS`.
3. `view.showWorkloads` (App.tsx ~1727) returns `decoded.message` and always `ok: true` after `dispatchShell(open)`; `shellRef` already exists (`shellRef.current = shell`).
4. `openActivity` returns the input state when the zone is full and nothing is evictable (`withRoom` → `null`) or the request is invalid; dedupe returns `withFocus(...)` (+ `setRoute`).
5. `multiPendingRef: WatchBatch[]` grows without bound while `multiOpeningRef` is set; replay goes through `collapseMulti`, so the observable warning is already correct — the bound is about webview memory (unit-tested; the App test is a guard).
6. `run` waits on `closingRef` with no timeout (`while … await Promise.all`).
7. Old App tests query headers by accessible name (`getByRole("columnheader", { name: "Namespace" })` in `App.live`, `App.subset`; `"CPU (metrics-server)"` in `App.usage`). A focusable `role="separator"` with `aria-label` inside a `<th>` **joins** that name (verified in the reference run — 3 old tests failed) ⇒ the `<th>` must carry `aria-label` = header text when a handle is present (frozen below).
8. `ICON_NAMES` is asserted with `toEqual` (`Icon.test.tsx`) ⇒ **no new icon**; the menu button uses text (an existing icon such as `check` may mark checked items).
9. `PodsUsageTable` forwards every `PodsTable` prop (`...tableProps`) ⇒ no change needed there.

## Frozen interfaces (stubs committed in `[red]`)

### `ui/src/lib/filter/route.ts`

```ts
export const ROUTE_CONTROL_CHARS_MESSAGE = "route contains control or bidirectional characters";
export const INVALID_ROUTE_MESSAGE = "invalid route";
export const ROUTE_NOT_STORED_MESSAGE = "route is too long to keep on the tab";
```
`routeToFilter` behaviour: D-S1. `ROUTE_PARAMS`, `toRouteQuery`, `canonicalFilter` unchanged.

`TAB_NOT_OPENED_MESSAGE` (D-S3) is a module constant of the implementer's choice in `App.tsx` (not asserted by tests); suggested text `"cannot open another tab — close or unpin one"`.

### `ui/src/lib/shell/shellStore.ts` / `activity.ts`

```ts
// activity.ts
export type Activity = { …; route?: string; columns?: PodColumnState };   // absent unless set
// shellStore.ts
export type ShellAction = … | { type: "setColumns"; id: string; columns: PodColumnState };
export function openOutcome(state: ShellState, request: OpenRequest, newTab?: boolean):
  { state: ShellState; id: string | null };
```
- `setColumns`: unknown id or kind ≠ `workloads` → same state; `normalizeColumnState(columns)` `null` → same state; normalized `{}` → key removed (same state if absent); deep-equal to stored → same state; else stored. Never touches zones/focus/history/recency/`route`. `open` (new tab) never sets `columns`; dedupe keeps it.
- `openOutcome`: `state` = exactly `shellReducer(state, { type: "open", request, newTab })`; `id` = created or deduped id — also when nothing changed (deduped tab already focused with that route); `null` only when rejected (then `state` is the input).

### `ui/src/lib/liveMulti.ts`

```ts
export type PendingBuffer = { batches: readonly WatchBatch[]; rows: number; overflow: boolean };
export const EMPTY_PENDING: PendingBuffer;                       // { batches: [], rows: 0, overflow: false }
export function bufferPending(buf: PendingBuffer, batch: WatchBatch, hardMax?: number): PendingBuffer;
export function forceCollapse(state: MultiLiveState, collapsed: { count: number; limit: number }): MultiLiveState;
```
`bufferPending`: overflowed → `buf` itself; else `rows += #upsert deltas`; `rows > hardMax` → `{ batches: [], rows, overflow: true }`; else batch appended. `forceCollapse`: already collapsed → same reference; else every part → count-only placeholder exactly as `collapseMulti` (failed parts keep their failed status) + `collapsed` = the given value. Never mutates.

### `ui/src/lib/closeWait.ts` (new)

```ts
export const CLOSE_WAIT_TIMEOUT_MS = 5_000;
export type CloseWaitResult = "settled" | "timedOut" | "superseded";
export function awaitPendingCloses(pending: Set<Promise<void>>, isCurrent: () => boolean,
  timeoutMs?: number): Promise<CloseWaitResult>;
```
Empty set → `"settled"` without a timer. Rounds: await every promise currently in the set (rejection = settled), then check `isCurrent()` **first** (`false` → `"superseded"`), then re-read the set (closes added while waiting are awaited). Deadline = `timeoutMs` from the call (total); on expiry delete every still-present promise from the set → `"timedOut"`. Timer always cleared. Never throws.

### `ui/src/lib/table/podColumns.ts` (new)

```ts
export const POD_COLUMN_IDS = ["status","name","namespace","ready","restarts","cpu","mem","node","ip","age"] as const;
export type PodColumnId = (typeof POD_COLUMN_IDS)[number];
export const POD_COLUMN_LABELS: Readonly<Record<PodColumnId, string>>;   // header text (cpu/mem = USAGE_*_HEADER)
export const HIDEABLE_POD_COLUMNS: readonly PodColumnId[];                // all but "name"
export const MIN_COLUMN_WIDTH = 48, MAX_COLUMN_WIDTH = 640, DEFAULT_COLUMN_WIDTH = 120;
export const COLUMN_WIDTH_STEP = 16, COLUMN_WIDTH_STEP_LARGE = 64, MAX_HIDDEN_ENTRIES = 32;
export type PodColumnState = { hidden?: readonly PodColumnId[]; widths?: Readonly<Partial<Record<PodColumnId, number>>> };
export const EMPTY_COLUMN_STATE: PodColumnState;                          // {}
export function isPodColumnId(value: unknown): value is PodColumnId;
export function toggleColumnHidden(state: PodColumnState, id: PodColumnId): PodColumnState;
export function setColumnWidth(state: PodColumnState, id: PodColumnId, width: number): PodColumnState;
export function resetColumnWidth(state: PodColumnState, id: PodColumnId): PodColumnState;
export function normalizeColumnState(input: unknown): PodColumnState | null;
```
Canonical form + rules: file header (hidden in id order, no dupes, never `name`, key absent when empty; widths integer-clamped, key absent when empty; same reference when nothing changes). `normalizeColumnState` (UNTRUSTED): non-plain-object / `hidden` not an array or > 32 / `widths` not a plain object → `null`; unknown, duplicate, non-hideable, non-string entries dropped; only **own** width keys that are column ids, finite numbers only; result never has a prototype-polluted key (`__proto__`, `constructor` dropped).

### `ui/src/components/PodsTable.tsx`

```ts
columns?: PodColumnState;                              // absent ⇒ unchanged
onColumnsChange?: (next: PodColumnState) => void;      // absent ⇒ no handles
```
Contract in the prop doc (frozen): hidden base columns render no `<th>`/`<td>` (`name` never); stored width → `<th style.width="<n>px">`; with `onColumnsChange` every visible base `<th>` ends with a text-free `<span role="separator" aria-orientation="vertical" tabIndex=0 data-testid="pods-resize-<id>" aria-label="Resize <header> column" aria-valuemin=48 aria-valuemax=640 aria-valuenow=<width>>`, **and the `<th>` carries `aria-label` = header text** (accessible name unchanged — fact 7). Keyboard (Arrow ±16, Shift ±64, Home/End, Delete = reset), mouse drag (preview on header, ONE commit on mouseup, Escape cancels), dblclick = reset; never sorts / selects a row / moves grid focus. `Object.hasOwn` for `HEADER_SORT_COLUMN` (D-S5).

### `ui/src/components/PodsColumnsMenu.tsx` (new)

```ts
export type PodsColumnsMenuProps = { columns: PodColumnState; available: readonly PodColumnId[];
  onChange: (next: PodColumnState) => void };
export default function PodsColumnsMenu(props: PodsColumnsMenuProps): JSX.Element;
```
Contract in the file header (frozen): `pods-columns-button` (text `Columns`, `aria-haspopup="menu"`, `aria-expanded`), `role="menu"` `pods-columns-menu` (absent when closed), `role="menuitemcheckbox"` `pods-column-toggle-<id>` (`aria-checked` = visible; text = `POD_COLUMN_LABELS[id]`; `name` never listed; menu stays open), `role="menuitem"` `pods-columns-reset` ("Reset columns", disabled when default, closes). Focus first item on open; Escape closes + refocuses the button; outside mousedown closes. No new icon (fact 8).

### App wiring (`App.tsx`) — behaviour, no new export

1. D-S5 close wait in `run`.
2. D-S4 pending buffer (`PendingBuffer` ref, overflow → `forceCollapse` action, `EMPTY_PENDING` resets).
3. `view.showWorkloads`: D-S2 + D-S3 (`openOutcome` pre-check; dispatch only on success).
4. `PodsColumnsMenu` in the pods view toolbar (e.g. the filter row, next to the FilterBar) while a live pods tab exists: `columns = liveActivity.columns ?? {}`, `available` = `HIDEABLE_POD_COLUMNS` minus `namespace` unless the Namespace column is shown, minus `cpu`/`mem` unless usage columns can be shown; `onChange` → `dispatchShell({ type: "setColumns", id: liveActivity.id, columns })`.
5. `PodsUsageTable` gets `columns={liveActivity.columns ?? {}}` and `onColumnsChange` → the same `setColumns`.
6. Column changes never call `startWatch`/`storeRoute` and never touch `lastAppliedRef`.

### Test ids (new, frozen)

`pods-resize-<status|name|namespace|ready|restarts|cpu|mem|node|ip|age>`, `pods-columns-button`, `pods-columns-menu`, `pods-column-toggle-<id>`, `pods-columns-reset`.

## Deviations (có chủ đích)

1. **Column state is not part of the filter route** (D-C1) — the proposal's "travels with the tab route" is met by a sibling activity field restored with the tab; the route param for named views is 2c-2.
2. **`view.showWorkloads` error text** is now generic for every decode failure (D-S2) — palette users lose the codec detail (there is no palette UI that supplies a route).
3. **Rejected open without `route`** now returns `ok: false` (D-S3) instead of a false `ok: true`.
4. **Label / actions columns** are neither hideable nor resizable in 2c-1 (D-C2).
5. **Route round trip narrowed** (consequence of D-S1): `parseFilter` still accepts control / bidi code units in local terms and selector values typed or pasted in the FilterBar, but their route now fails to decode. Effects on the typed path (code at `1b0fa2f`): `handleHeaderSort` calls `canonicalFilter` and does nothing when it is not ok ⇒ **header sort is a no-op** for such a filter; `storeRoute` still stores `toRouteQuery(ast)`, whose decode fails on restore ⇒ **the tab starts empty** after Alt+←/→. The `route.ts` header round-trip guarantee was amended accordingly. Rejecting these characters in `parseFilter` itself (consistent everywhere) is an open question for `security-reviewer` — `parse.ts` stays FORBIDDEN in this slice.
6. **Not covered by a test (by design):** `Object.hasOwn` for `HEADER_SORT_COLUMN` (unreachable with fixed header strings), Deviation 3 (rejected open without `route` — needs 20 pinned tabs in the App; the pure `openOutcome` rejection is tested), and the `available` filtering of the Columns menu in the App (namespace / cpu / mem).

### Superseded tests

None. Checked: 2b `App.route.test.tsx` › "an invalid route fails before anything opens" asserts only `{ ok: false, code: "failed" }` (compatible with D-S2); `PodsTable.sort.test.tsx` renders without `onColumnsChange` (no handles); old App header-by-name queries stay valid through the `<th aria-label>` rule (fact 7).

## Mini threat model (Zone C, security-relevant)

| Nguồn | Tin cậy | Giảm thiểu |
|---|---|---|
| `view.showWorkloads {route}` (agent, CS-20) | **untrusted** | schema (≤ 8192, no raw controls) → `routeToFilter`: percent-decoded controls/bidi rejected (D-S1) before any parse; all codec caps; error text generic (D-S2 — no decoded value reaches the agent); `openOutcome` pre-check ⇒ `ok` only if the canonical route is really stored (D-S3); never `allowLarge`, never connect, no cluster/context arg (DECISIONS #34). |
| Bidi / control in a restored tab route | derived | same D-S1 check on restore ⇒ tab starts empty; nothing rendered from it (no Trojan-Source style display in the filter bar). |
| Subset opening flood | memory amplification | buffer bounded at 50 000 upserts; overflow drops buffered rows and collapses (D-S4). |
| Hung `unwatch` | self-DoS | 5 s bounded wait, hung promises abandoned (D-S5); watch cap still enforced in Rust. |
| `Activity.columns` (shell action now, CS-07 settings later) | untrusted at the boundary | `normalizeColumnState`: closed id set, own keys only, clamps, list cap, no prototype keys; render is attributes/text only (no HTML). CS-07 must keep normalizing on load. |
| Resize / hide UI | none new | local only; no I/O, no watch. |

## Acceptance tests (committed, red — counts in tasks.md)

UI only: `ui/src/lib/filter/route.control.test.ts`, `ui/src/lib/shell/shellStore.open.test.ts`, `ui/src/lib/shell/shellStore.columns.test.ts`, `ui/src/lib/liveMulti.pending.test.ts`, `ui/src/lib/closeWait.test.ts`, `ui/src/lib/table/podColumns.test.ts`, `ui/src/components/PodsTable.columns.test.tsx`, `ui/src/components/PodsColumnsMenu.test.tsx`, `ui/src/App.route.agent.test.tsx`, `ui/src/App.close.test.tsx`, `ui/src/App.columns.test.tsx`.

**Feasibility (planner):** a throwaway reference implementation (not committed; 8 non-test files, +380/−107) turned all 46 new tests green with every old test green (UI 1268/1268, `tsc` + `eslint` clean). It surfaced fact 7 (header accessible name) and the `no-control-regex` lint — both folded into the frozen contract above.

## Evidence plan (docs/agent/04-evidence.md, DECISIONS #32)

- **EVD-cs-06b-2c-1-1** (GUI) — `deferred (pre-demo)`: hide Node via Columns menu, drag-resize Restarts, keyboard-resize with the handle focused, Alt+← to another tab and back (columns restored), both themes.
- **EVD-cs-06b-2c-1-2** — `just ui-check` + `BASE_REF=1b0fa2f just guard` logs (no Rust change ⇒ `just check` optional).

## Open questions (không chặn; mặc định trong ngoặc)

1. Should a tab opened by deep link inherit the columns of the live tab? (**No** — new tabs start default.)
2. Resize label columns (`-L`) too? (**No** in 2c-1 — revisit with 2c-2 views.)
3. Column state when a tab's cluster becomes stale? (**Kept** — purely presentational.)
4. For `security-reviewer`: also reject control / bidi code units in `parseFilter` (typed / pasted filters), so Deviation 5 disappears? (**Not in 2c-1** — `parse.ts` untouched.)
5. For `security-reviewer` (residual of D-S3): the `openOutcome` pre-check reads `shellRef.current`, which is updated on render — two `view.showWorkloads` dispatches inside one React batch pre-check against the same (stale) state, so the second could report `ok: true` while the reducer then rejects/evicts differently. Narrow window, no cross-cluster effect; accept (default) or move the check into a functional reducer path later (CS-20).

## Follow-ups (recorded, not in this change)

- 2c-2: autocomplete, named-view shape (+ column codec), titlebar ns picker — `../cs-06b-2c-2-autocomplete-views/proposal.md`.
- Zone B `labelKeys` allow-list (2a review LOW) — separate slice + `security-reviewer`.
- CS-07: persist `Activity.columns` / `route` through `normalizeColumnState` / `routeToFilter` on load.
- CS-20 may start once this change merges (L2/L4 closed).
