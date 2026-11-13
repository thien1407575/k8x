# CS-06b-2b — Design: 2a security follow-ups + header sort / descending + route → history / deep link

- **Zone:** **C** only (`ui/**`, docs). **Zone A: không chạm. Zone B: không chạm** (no Rust, no IPC, `bindings.ts` unchanged).
- **Implementer đề xuất:** Claude **Sonnet** (`implementer`) for `ui/src/App.tsx` (watch lifecycle: pending closes, the `liveId`/route effect guard, collapse wiring — the 2a security follow-ups live here). The pure layers (`sort.ts`, `parse.ts` chip, `kubectl.ts`, `route.ts`, `liveMulti.ts`, `shellStore.ts`, `PodsTable.tsx`) can go to a cheap model, in the layer order of tasks.md. `security-reviewer` before merge is **recommended** (Zone C, but it closes a MEDIUM + LOW of the 2a review and adds an agent-reachable command argument).
- **Phụ thuộc:** CS-06b-2a (merged on `ai/cc/p1-integration` `ace44f4`), CS-06b-1 (route codec, grammar), CS-18a (shell/history), CS-16a/b (registry).
- **Deps mới:** none.
- **Design gate (DECISIONS #28):** touches `ui/` → `feature.md` + `ui-ux.md` (designer) + `design-review.md` `VERDICT: APPROVED` (Claude) before code. The planner does not write them.
- **Split:** see proposal.md §Split — UXR-11 columns, autocomplete, named-view shape and the titlebar namespace picker moved to `cs-06b-2c-columns-autocomplete` (proposal-only).

## DECISIONS (planner rulings, binding)

### D1 — Merged cap counts staged rows; UI-only (security review MEDIUM, 2a Q9)

| Item | Ruling |
|---|---|
| Memory bound (rule 3) | Σ over non-failed parts of `partLoad = rows.size + staging.size` > `hardMax` (50 000) → `tooLarge` — **always**, also after "Load anyway". Not de-duplicated (it bounds memory, not the displayed set). |
| UX threshold (rule 2, !allowLarge) | Σ over non-failed parts of the **projected** size (`staging.size` while a resync is open, else `rows.size`) > 2000. Counting `rows + staging` here would trip on every same-cluster resubscribe (stale rows are kept next to the new staging — e.g. 2 × 900 pods + an `-L` toggle = 3600). |
| Rule 1 (a part tripped Rust's gate) | `count` = Σ (`tooLarge` part ? its `count` : `partLoad`). |
| After a merged `tooLarge` | `collapseMulti` runs **in the multi reducer after every batch** (not in an effect — React may apply several batches before an effect runs): every part becomes a count-only placeholder (`rows` empty, `staging: null`, **`subscriptionId: null`** so in-flight batches of the closed watches are dropped by `applyMultiBatch`), and `collapsed = {count, limit}` freezes the warning. The App effect then only issues the unwatches. A new run (`subscribeMulti`) clears it. |
| Per-namespace `max_rows = ceil(50000/N)` to Rust | **Rejected.** It needs an additive `WatchPodsRequest` field (Zone B + review) and would make a skewed subset unloadable (one namespace with 30 000 pods next to five tiny ones would hit 8 334). The finding is about **webview** memory (`liveMulti.ts`, `App.tsx`); counting staging + collapsing bounds it to ≈ `hardMax` + one in-flight batch. Rust-side memory per watch was already bounded by `HARD_MAX_ROWS` and is closed on trip. Recorded as a non-goal; revisit only if a Rust-side amplification is found. |

### D2 — Pending closes are awaited (security review LOW)

Closes started **outside** a run (`stopWatch`, the merged-tooLarge effect, unmount) go through `trackClose(subs)`: `unwatchAll(subs)` (sequential, best-effort) is kept in `closingRef: Set<Promise<void>>` until it settles. A run, after its "superseded while queued" check, **awaits every pending close** (loop until the set is empty), re-checks its token, then proceeds (unwatch previous → open). A ref (not `watchChain`) because a "Load anyway" run may already be queued on `watchChain` ahead of the close; a ref also survives StrictMode cleanup → remount.

### D3 — Descending sort has a text form (`--sort-by=-<path>`, k8x-only)

`FilterBar` re-syncs from `appliedText` and the route decodes through `parseFilter`, so a descending sort that lived only in the AST (or only in a route param) would be lost on the next Enter and break the round trip. Ruling: one leading `-` on the `--sort-by` value = descending (`SortSpec.desc: true`), accepted typed and pasted (a superset, like `-n a,b`); the chip shows `--sort-by=-<path>`; the route encodes `sort=-<path>`; **Copy as kubectl refuses** a descending sort (kubectl has none — same policy as a subset). This **overrides the old proposal's Open question 1 default** ("click header only") — Deviation 1.

### D4 — Header click rewrites the applied filter canonically

Click → `nextHeaderSort(applied.sort, column)` → `canonicalFilter({...applied, sort})` → the same path as Enter (`handleApply(ast, text)`): the filter text becomes the canonical text (grammar order, `ignored` paste flags dropped — never the raw text), sort is local (server key unchanged ⇒ **no resubscribe**), the tab route is stored.

### D5 — Route → history: per-tab route (supersedes CS-18a Q4 for filtered tabs)

- Every applied filter (Enter, Esc, header click, deep link) is stored on the live `workloads` activity as `Activity.route = toRouteQuery(ast)` via the shell action `setRoute` (`""` → key removed; a route longer than 8192 is **not** stored — the App stores `""` instead so a stale route is never restored). **Never** `appliedText` (CS-06b-1 frozen invariant). `allowLarge` is never stored.
- When a tab becomes live (`liveId` change: Alt+←/→, focus, resume, new tab) the App decodes its route with `routeToFilter` (untrusted path; failure → empty filter) and applies it with `allowLarge: false`. A tab **without** a route starts empty (CS-18a Q4 unchanged for it). Reconnect (`watchEpoch` bump, B92) also re-applies the tab's stored route (`allowLarge: false`) instead of resetting to `EMPTY_FILTER`; Esc remains the way to clear.
- Filter changes inside one tab do **not** push history entries (history stays activity-focus history, UXR-14) — Open question 2.

### D6 — Deep link = `view.showWorkloads {namespace?, route?}`

No router and no `k8x://` handler exist; the internal deep-link entry point is the registry (palette today, CS-20 agent tomorrow). `route` = a pods route query (`maxLength 8192`, `PALETTE_TEXT_PATTERN` = no control characters, schema-validated before the handler). Handler: decode with `routeToFilter` **before** opening anything (error → `{ok:false, code:"failed", message}` — the codec's message, never the raw value); the tab namespace = `namespace` arg or the current rules (live tab's ns, else the cluster default) — the route's `ns` stays a **filter** scope, it never re-pins the tab (Open question 3); `dispatchShell(open {…, route: toRouteQuery(decoded.ast)})` (opened or deduped tab). A deduped tab that is already live re-applies the route in place (the `liveId` effect also keys on the live tab's route; it skips when the stored route equals the applied one, so Enter/Esc/header clicks never double-apply). Never `allowLarge`, never connects (`when: clusterConnected`), never another cluster (no cluster arg — DECISIONS #34). External `k8x://` registration = **Claude Zone A follow-up** (`tauri.conf.json`, capabilities).

## Sự thật đã kiểm (code at `ace44f4`)

1. `liveMulti.ts` `mergedStatus` counts committed rows only (`p.live.rows.size`, `mergedCount = rows.size` of the merged map) — staging is ignored in rules 1–3 (security review MEDIUM). `applyMultiBatch` routes by `part.live.subscriptionId === batch.subscriptionId` ⇒ a placeholder with `subscriptionId: null` drops every late batch with the same reference.
2. `liveStore.subscribe` (same cluster) keeps committed rows and resets `staging` to `null` until the next `resyncStart` ⇒ during a resubscribe a part holds stale rows **and** the new staging (basis for the rule-2 "projected" count).
3. `App.tsx`: `stopWatch` (`void sub.unwatch()`), the merged-tooLarge effect and the unmount cleanup are fire-and-forget; `startWatch`'s `run` only awaits `unwatchAll(subsRef.current)` — closes already detached from `subsRef` are not awaited (security review LOW). The tooLarge effect does **not** bump the token so a queued "Load anyway" run survives.
4. `App.tsx` `multiReducer` `batch` = `applyMultiBatch` only; `onBatch` buffers batches while a subset run opens and replays them after `subscribeMulti` ⇒ the replay path must also collapse.
5. The B92 effect (`[liveId, watchEpoch, startWatch, stopWatch]`) resets to `EMPTY_FILTER` on every `liveId` change (CS-18a Q4). Grep of `App.live`, `App.kubectl`, `App.shell`, `App.shell.hardening`, `App.subset`: **no** test asserts that a filter is cleared after switching away and back — the reference implementation keeps all 1052 old UI tests green.
6. `route.ts`: `ROUTE_PARAMS` is asserted with `toEqual` in `route.test.ts:23` (supersede S1). The `q` guard checks `hasServerPart`/`sort`/`output`/`ignored` only ⇒ `q=-L app` / `q=--show-labels` decode today (into a label AST — safe direction, but inconsistent).
7. `sort.ts` `parseSortPath("-.metadata.name")` → `.-.metadata.name` → unsupported today; no old test asserts the `-` form is rejected (`sort.test.ts`, `parse.test.ts`, `parse.kubectl.test.ts` checked) ⇒ no supersede.
8. `FilterBar` re-syncs its input from `appliedText` (`useEffect` on `appliedText`) and renders chips from `filterChips(parseFilter(appliedText))`; a chip's `textContent` = label + source (`local`/`server`).
9. `PodsTable` keydown is handled only when the event target is the grid itself ⇒ header buttons inside `pods-scroll` do not trigger row actions. `PodsUsageTable` forwards every `PodsTable` prop (`...tableProps`).
10. Registry: `view.showWorkloads` args `{namespace}`; `registry.test.ts` asserts closed schemas, `maxLength > 0` for strings, no `clusterId`/`cluster` arg, only `switchContext` is agent-forbidden — all hold with `route`. The audit log stores validated args (the route string the caller sent — never `appliedText`).
11. `Activity` literals in shell tests use `toEqual` on whole objects created by `open` ⇒ `route` must be **absent** (not `undefined`) unless set.

## Frozen interfaces (stubs committed in `[red]`)

### `ui/src/lib/liveMulti.ts`

```ts
export type MultiLiveState = { clusterId: string | null; parts: readonly NsPart[];
  collapsed?: { count: number; limit: number } };          // NEW, absent unless collapsed
export type MultiViewOptions = { allowLarge: boolean; threshold?: number;
  hardMax?: number };                                      // NEW, default MERGED_HARD_MAX_ROWS
export function partLoad(live: LiveState): number;         // rows.size + (staging?.size ?? 0)
export function collapseMulti(state: MultiLiveState, opts: MultiViewOptions): MultiLiveState;
```
`multiView` rules (file header, supersedes 2a counts): **0** `collapsed` → rows empty, `synced: false`, `tooLarge {…collapsed}`; **1** count Σ(tooLarge ? count : partLoad), limit `allowLarge ? hardMax : threshold`; **2** `!allowLarge` and Σ projected > threshold → `{count: Σ projected, limit: threshold}`; **3** Σ partLoad > hardMax → `{count: Σ partLoad, limit: hardMax}`; 4–8 unchanged. `collapseMulti`: not collapsed and view `tooLarge` → placeholders `{...initialLiveState(), clusterId, status: failed part ? its failed status : {state:"stopped"}}` + `collapsed`; else same reference. `subscribeMulti` never returns `collapsed`.

### `ui/src/lib/filter/sort.ts`

```ts
export type SortSpec = { path: SortPath; column: ColumnName; desc?: true };   // desc absent when ascending
export const SORTABLE_COLUMNS = ["name", "namespace", "restarts", "node", "ip", "age"] as const;
export type SortableColumn = (typeof SORTABLE_COLUMNS)[number];
export function sortPathOf(column: SortableColumn): SortPath;
export function nextHeaderSort(current: SortSpec | undefined, column: SortableColumn): SortSpec | undefined;
```
`parseSortPath`: trim → strip ONE leading `-` (desc) → CS-06b-1 normalisation; `-`, `--x`, `-{}` → the existing unsupported message. `sortRows` desc: primary key reversed; `null` cells last; ties `(namespace, name)` ascending. Cycle: none/other column → asc; asc same column → desc; desc same column → `undefined`.

### `ui/src/lib/filter/parse.ts` / `kubectl.ts` (no new export)

- Sort chip label: `--sort-by=-<path>` when `desc`.
- `toKubectl` with `ast.sort.desc` → `{ ok: false, message }` containing `descending` (checked after the subset refusal).

### `ui/src/lib/filter/route.ts`

```ts
export const ROUTE_PARAMS = ["ns", "l", "fs", "sort", "o", "L", "sl", "q"] as const;   // supersede S1
export function canonicalFilter(ast: FilterAst): RouteDecode;   // ≡ routeToFilter(toRouteQuery(ast))
```
- Encode: `sort` = `-<path>` when desc; `L` = `labelColumns.join(",")` when non-empty; `sl` = `1` when `showLabels`.
- Decode (text rebuilt in this order): `-n|-A`, `-l`, `--field-selector`, `--sort-by=`, `-o`, **`-L <quoted L>`**, **`--show-labels`** (only when `sl === "1"`, any other value → error containing `` `sl` ``), then `q`. Duplicates → existing error. `q` guard additionally rejects `labelColumns !== undefined || showLabels !== undefined`.
- Round trip now covers label ASTs and descending sorts.

### `ui/src/lib/shell/activity.ts` / `shellStore.ts`

```ts
export type Activity = { …; route?: string };             // workloads only; absent unless set
export type OpenRequest = { …; route?: string };          // applied to the opened OR deduped workloads tab
export const MAX_ACTIVITY_ROUTE_LENGTH = 8192;
export type ShellAction = … | { type: "setRoute"; id: string; route: string };
```
`setRoute`: unknown id, kind ≠ `workloads`, `route.length > 8192`, unchanged → same state; `""` → key removed; never touches zones/focus/history/recency. `open` with `route`: after the normal open/dedupe, `setRoute(created-or-deduped id, route)` (a rejected open → no route anywhere); `route` absent → an existing tab keeps its route.

### `ui/src/lib/commands/registry.ts`

`view.showWorkloads.args.properties.route = { type: "string", maxLength: 8192, pattern: PALETTE_TEXT_PATTERN }` (optional). No new command id; `agentAllowed: true`, `mutating: false` unchanged.

### `ui/src/components/PodsTable.tsx`

```ts
sort?: SortSpec | null;                                   // drives aria-sort only
onSort?: (column: SortableColumn) => void;                // absent ⇒ headers unchanged
```
Sortable headers (`Name`, `Namespace`, `Restarts`, `Node`, `IP`, `Age`) → `<th aria-sort="ascending|descending|none">` wrapping `<button type="button" data-testid="pods-sort-<column>">` with the unchanged header text (direction arrow CSS-only — no extra text node); other headers untouched.

### App wiring (`App.tsx`) — behaviour, no new export

1. `closingRef` + `trackClose(subs)` for `stopWatch`, the merged-tooLarge effect and unmount; `run` awaits all pending closes (loop) after its queued-token check, then re-checks the token (D2).
2. Multi reducer `batch` action carries `view: MultiViewOptions` (`{ allowLarge: allowLargeRef.current }` live, `{ allowLarge }` of the run on replay) and returns `collapseMulti(applyMultiBatch(…), view)`.
3. `handleApply` / `handleClear` / header sort store `toRouteQuery(ast)` (or `""`, or `""` when > 8192) on the live tab via `setRoute`, and remember it as the applied route.
4. The `liveId` effect also keys on the live tab's `route`; it returns early when `liveId`, `watchEpoch` and the route all equal the last applied ones; otherwise it decodes the route (`routeToFilter`; failure → empty), sets applied AST/text (canonical text), `allowLarge = false`, and starts the watch.
5. `onSort` → D4. `PodsUsageTable` gets `sort={appliedAst.sort ?? null}` and `onSort`.
6. `view.showWorkloads` handler → D6.

### Test ids (new, frozen)

`pods-sort-<name|namespace|restarts|node|ip|age>` (+ `aria-sort` on its `<th>`).

## Deviations (có chủ đích)

1. **Descending sort grammar** `--sort-by=-<path>` (k8x-only) — overrides old proposal Q1 default; Copy as kubectl refuses it (D3).
2. **CS-18a Q4 superseded** for tabs that had a filter: their filter returns with them (D5). A tab without a filter still starts empty. Reconnect (`watchEpoch`) re-applies the stored route (`allowLarge: false`) instead of resetting (CS-18a B92); Esc remains the way to clear.
3. **Route param name `L`** mirrors `-L` (as `l` mirrors `-l`); URL params are case-sensitive.
4. **Per-namespace Rust `max_rows`** from the security review's optional fix — not done (D1).
5. **`labelKeys` allow-list** (optional LOW) — not in 2b: it needs a `WatchPodsRequest` field + `pod_labels` filtering (Zone B); recorded in `cs-06b-2c-columns-autocomplete/proposal.md`.
6. `liveMulti.ts` 2a rules 1–3 counts superseded (file header, D1); rule 2's count is the projected sum (no uid de-duplication — namespaces are disjoint in practice, the dedupe is defensive).

### Superseded tests (edited by the planner in `[red]`; implementer must not touch)

| # | File | Change | Why |
|---|---|---|---|
| S1 | `ui/src/lib/filter/route.test.ts` › "empty filter encodes to an empty query; param order is fixed" | `ROUTE_PARAMS` list `+ "L", "sl"` before `"q"` | new route params (D-route) |

## Mini threat model (Zone C, security-relevant)

| Nguồn | Tin cậy | Giảm thiểu |
|---|---|---|
| `view.showWorkloads {route}` (palette now, agent CS-20) | **untrusted** | schema: string ≤ 8192, no control chars; handler decodes with `routeToFilter` (all CS-06/06b/2a caps: input 8192/128 tokens, selectors 4096, ≤ 6 namespaces, ≤ 10 `-L` keys, sort whitelist, `q` local-only incl. no label flags) **before** any state change; error text = codec message (never the value); never `allowLarge`, never connect, never another cluster (no arg; DECISIONS #34); the audit stores the validated route (caller-supplied, never `appliedText`). |
| Stored tab route (`Activity.route`) | derived | only `toRouteQuery(ast)` — pasted `--token=…`/`ignored` values can never be stored (test); ≤ 8192 else not stored; re-decoded through `routeToFilter` on restore (defence in depth for CS-07 persistence later). |
| Deep-linked / restored filter → watches | resource amplification | same serialized `startWatch` path, `allowLarge: false` on every restore/deep link (UXR-10 gate always applies); pending closes awaited before any open (D2) — never above the per-cluster cap because of not-yet-closed watches. |
| Subset after "Load anyway" | memory amplification | staged rows counted against 50 000 (D1); merged tooLarge collapses every part to count-only placeholders in the reducer; late batches dropped (`subscriptionId: null`). Residual: one in-flight batch per part between trip and close. |
| Header sort | none new | local only; canonical text drops paste-mode `ignored` flags. |

## Acceptance tests (committed, red — counts in tasks.md)

UI only: `ui/src/lib/filter/sort.desc.test.ts`, `ui/src/lib/filter/route.labels.test.ts`, `ui/src/lib/liveMulti.cap.test.ts`, `ui/src/lib/shell/shellStore.route.test.ts`, `ui/src/lib/commands/registry.route.test.ts`, `ui/src/components/PodsTable.sort.test.tsx`, `ui/src/App.sort.test.tsx`, `ui/src/App.route.test.tsx`, `ui/src/App.subset.close.test.tsx`.

**Feasibility (planner):** a throwaway reference implementation (not committed; 8 non-test files, +264/−68) turned all 52 new tests green with every old test green (UI 1104/1104, `tsc` + `eslint` clean). The interfaces above are sufficient as frozen.

## Evidence plan (docs/agent/04-evidence.md, DECISIONS #32)

- **EVD-cs-06b-2b-1** (GUI) — `deferred (pre-demo)`: click `Restarts` header twice (asc → desc, `aria-sort`, filter text `--sort-by=-…`); filter tab A, open tab B, Alt+← restores A's filter; `-n a,b` + Load anyway over the merged cap shows the frozen warning.
- **EVD-cs-06b-2b-2** — `just ui-check` + `BASE_REF=ace44f4 just guard` logs (no Rust change ⇒ `just check` optional; run it if any Rust file changes — none allowed).

## Open questions (không chặn; mặc định trong ngoặc)

1. Copy as kubectl with a descending sort: **refuse** (default) or emit the ascending command with a note?
2. Should a filter change inside one tab push a history entry (browser-like back = previous filter)? **No** (default — history stays tab focus history, UXR-14).
3. Deep link whose route `ns` differs from the `namespace` arg / tab pin: **route `ns` is a filter scope only**, the tab is pinned by `namespace` (default) — or re-pin to a single route namespace?
4. Header click on a column while a `-L`/usage column is sorted? N/A — label/usage columns are **not sortable** (default; no `--sort-by` path).
5. Rule 3 on a resubscribe with > 25 000 rows already loaded may trip (stale + staging): **accept** (default — security-first memory bound) or exclude stale rows of a resubscribing part?
