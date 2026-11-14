# cs-06b-2c-columns-autocomplete — Feature description

- Surfaces: UI (Zone C only — `ui/**` + docs; no Rust, no IPC, no dependency, `bindings.ts` unchanged; design.md header, tasks.md Constraints)
- Depends on: CS-06b-2b (merged on integration `1b0fa2f`), CS-18a (shell), CS-16a/b (command registry) — design.md header
- Source of truth: proposal.md, design.md (frozen interfaces), tasks.md, specs/pods-columns-route-hardening/spec.md; tests (committed `[red]` at `c1d98bf` + `056554a`): `ui/src/lib/filter/route.control.test.ts`, `ui/src/lib/shell/shellStore.open.test.ts`, `ui/src/lib/shell/shellStore.columns.test.ts`, `ui/src/lib/liveMulti.pending.test.ts`, `ui/src/lib/closeWait.test.ts`, `ui/src/lib/table/podColumns.test.ts`, `ui/src/components/PodsTable.columns.test.tsx`, `ui/src/components/PodsColumnsMenu.test.tsx`, `ui/src/App.route.agent.test.tsx`, `ui/src/App.close.test.tsx`, `ui/src/App.columns.test.tsx`

> **Scope = slice 2c-1** (proposal.md §Split, design.md header): the security carry-overs L1–L4 (+ Info items) from the CS-06b-2b review and per-tab column resize/hide (UXR-11). Autocomplete from cache, named views and the titlebar namespace picker are **2c-2, proposal-only** (`../cs-06b-2c-2-autocomplete-views/proposal.md`) and are **not** behaviour of this change — see §8. The change id keeps the historical name `cs-06b-2c-columns-autocomplete` (proposal.md header).

## 1. Goal (1–3 sentences)

After this change, deep-link/agent routes can no longer smuggle control or bidirectional characters into a pods filter, every deep-link failure is reported generically and truthfully (no decoded value echoed, `ok` only when the canonical route is really on the tab), and subset-opening memory and watch-close waits are bounded — closing L1–L4 of the 2b security review (L2/L4 gate CS-20; proposal.md §Why, design.md D-S1…D-S5). In the same slice, operators can hide/show and resize the base columns of the pods table **per tab** (UXR-11); the column layout travels with the tab through history and never reopens a watch or changes the filter (design.md D-C1/D-C2).

## 2. Users & entry points

- **Who:** cluster operator using the Pods view (workloads activity); AI agent via MCP using the existing `view.showWorkloads` command (hardened, not extended — design.md D-C2 "no agent surface").
- **Entry points (all existing shell surfaces; no new command id, no new keybinding, no new IPC command — design.md D-C2, tasks.md Constraints):**
  - Pods view toolbar / filter row: **Columns** button (`pods-columns-button`, `PodsColumnsMenu`), shown while a live pods tab exists (design.md §App wiring 4).
  - Resize handle at the end of every visible base column header (`pods-resize-<id>`, mouse + keyboard; design.md §PodsTable).
  - Existing keybindings (docs/vi/design/ui-shell.md §6.3): `g w` = `view.showWorkloads`; `/` = `table.filter`; `Esc` = `table.filter.clear`; `Alt+←`/`Alt+→` = `workbench.navigateBack/Forward` (macOS `Ctrl+-`/`Ctrl+Shift+-`); `r` = `workbench.refresh`.
  - Deep link / agent: `view.showWorkloads {namespace?, route?}` (ui-shell.md §25.6; CS-16a registry) — `route` ≤ 8192, decoded as untrusted input, never `allowLarge`, never connect, never cluster/context change (DECISIONS #34).

## 3. Behaviour (numbered, testable)

Test names below are the committed acceptance tests (46 new; tasks.md §Trạng thái test). Spec scenarios refer to `specs/pods-columns-route-hardening/spec.md`.

**Security carry-overs (L1–L4 + Info)**

B1. Given a route whose known param value (`ROUTE_PARAMS`: `ns,l,fs,sort,o,L,sl,q`) contains — after percent-decoding — a C0 control (U+0000–U+001F), DEL/C1 (U+007F–U+009F) or bidi embedding/override/isolate (U+202A–U+202E, U+2066–U+2069) code unit, when `routeToFilter` decodes it (any caller: deep link, tab restore), then it fails **before** the `q` guard and `parseFilter` with the fixed message `route contains control or bidirectional characters` (never the value); a restored tab with such a route starts empty, as any decode failure (design.md D-S1). Consequence (design.md Deviations 5): a FilterBar-typed filter containing such code units still parses locally, but its stored route fails to decode ⇒ header sort is a no-op for it and the tab starts empty after history navigation. → tests: `route.control.test.ts` › "rejects a bidi override or isolate in q with the fixed message (value never echoed)", "rejects C0 controls in any known param, percent-encoded or raw", "rejects DEL and C1 controls"; `App.route.agent.test.tsx` › "control or bidi characters in a route never reach a tab (L2)". Spec: "Hidden bidi override in a deep link".

B2. Given a route with ordinary unicode (`q=caf%C3%A9`) or unknown params (even containing controls), when decoded, then ordinary unicode decodes normally (`café`) and unknown params stay ignored — never read, never checked (design.md D-S1). → test: `route.control.test.ts` › "ordinary unicode and unknown params with controls still decode (guard)". Spec: "Ordinary unicode".

B3. Given an agent/palette dispatch of `view.showWorkloads` with a `route` that fails decoding for **any** reason (codec caps, parser errors, > 6 namespaces, control/bidi), when the handler runs, then the result is `{ ok: false, code: "failed", message: "invalid route" }` — one generic message, never a decoded value; no tab opens and no watch is requested (design.md D-S2; codec/parser messages themselves are unchanged for FilterBar/tab restore). → tests: `App.route.agent.test.tsx` › "a route with more than 6 namespaces fails with the generic message and opens nothing", "decode errors never echo the route: one generic message for every failure (L3)". Spec: "Too many namespaces from an agent".

B4. Given a `view.showWorkloads` route ≤ 8192 chars whose **canonical** form (`toRouteQuery(ast)`, which re-encodes `=`/`,`) exceeds 8192, when the handler pre-checks with `openOutcome`, then the result is `{ ok: false, code: "failed", message: "route is too long to keep on the tab" }` and nothing is dispatched (design.md D-S3). → test: `App.route.agent.test.tsx` › "a route whose canonical form cannot be stored on the tab fails before anything opens (L4)". Spec: "Canonical route too long to keep".

B5. Given a `view.showWorkloads` dispatch (with or without `route`) whose open would be rejected (zone full of pinned/session tabs, invalid request), when the handler pre-checks, then the result is `{ ok: false, code: "failed", message: TAB_NOT_OPENED_MESSAGE }` and nothing is dispatched — a rejected open without `route` no longer claims `ok: true` (design.md D-S3, Deviations 3). → test (pure rejection path): `shellStore.open.test.ts` › "a rejected request (zone full of pinned tabs, invalid request) → id null, same state". The App-level rejected-open-without-route case is **not covered by a test by design** (needs 20 pinned tabs; design.md Deviations 6) → manual: EVD-cs-06b-2c-1-2 + security-reviewer (tasks.md Step 9).

B6. Given any shell state and open request, when `openOutcome(state, request, newTab?)` runs, then `state` is exactly `shellReducer(state, { type: "open", request, newTab })` and `id` is the created or deduped tab id — also when nothing changed (deduped tab already focused with that route); `id` is `null` only when rejected (then `state` is the input); an oversize route opens the tab **without** the route and the caller can tell (design.md §shellStore frozen). → tests: `shellStore.open.test.ts` › "a new activity: id of the created tab, state = the reducer result (route stored)", "a deduped activity: id of the existing tab, its route replaced", "a rejected request (zone full of pinned tabs, invalid request) → id null, same state", "an oversize route: the tab opens but carries no route — the caller can tell".

B7. Given a namespace-subset run still opening (`multiOpeningRef` set), when watch batches arrive, then they are buffered through `bufferPending` counting upsert deltas against `MERGED_HARD_MAX_ROWS` (50 000); on overflow the buffered batches are dropped at once, the count freezes, every later batch of that run is ignored, and the run applies `forceCollapse` (every part → count-only placeholder, failed parts keep failed status) with `limit = allowLarge ? 50 000 : MERGED_LARGE_LIST_THRESHOLD`; the existing tooLarge effect then closes **every** subset watch and the large-list warning shows the frozen count (design.md D-S4; spec "Bounded subset opening and close wait"). → tests: `liveMulti.pending.test.ts` › "counts upsert deltas across batches and keeps the batches while under the cap", "over the cap: the stored batches are dropped, the count freezes, later batches are ignored", "every part becomes a count-only placeholder with the given warning; late batches are dropped", "an already collapsed state is returned as is"; `App.close.test.tsx` › "rows buffered while a subset is opening over the merged cap end in the warning, every watch closed (L1 guard)". Spec: "Flood while opening".

B8. Given closes started outside a run (tab close, tooLarge, unmount) tracked in `closingRef`, when a new watch run starts, then it awaits them via `awaitPendingCloses` with a total deadline of `CLOSE_WAIT_TIMEOUT_MS` (5 000 ms): all settle → `"settled"`; the run is superseded → `"superseded"` (stop, checked first after each round); deadline expires → still-pending promises are deleted from the set and the run proceeds (`"timedOut"`, self-DoS only — the per-cluster watch cap is enforced by Rust); empty set → `"settled"` without a timer; never throws; unmount still closes every watch (design.md D-S5). → tests: `closeWait.test.ts` › "waits for every pending close, including one added while waiting", "a hung close times out after CLOSE_WAIT_TIMEOUT_MS and is abandoned", "a superseded run stops waiting as soon as a close settles", "nothing pending → settled without waiting for a timer (guard)"; `App.close.test.tsx` › "a hung close blocks the next run at most CLOSE_WAIT_TIMEOUT_MS", "unmount closes every watch of a subset (guard)". Spec: "Hung close".

**Per-tab columns (UXR-11)**

B9. Given the pods base columns, when column state is created/updated/normalized, then: ids are `status,name,namespace,ready,restarts,cpu,mem,node,ip,age` in table order; `name` is never hideable; widths are integer px clamped to [48, 640] (default base 120 when nothing stored and nothing measurable); canonical form = `hidden` in id order without dupes, key absent when empty, `widths` key absent when empty, empty state `{}`; update helpers return the same reference when nothing changes and never mutate; `normalizeColumnState` (untrusted boundary) rejects non-plain-objects, non-array/oversize `hidden` (> 32), non-plain-object `widths`, drops unknown/duplicate/non-hideable/non-string entries and non-own/non-finite width keys, and never yields prototype-polluted keys (`__proto__`, `constructor`) (design.md D-C2, §podColumns frozen). → tests: `podColumns.test.ts` › "ids in table order; name is the only non-hideable column; width bounds", "hides then shows a column; hidden stays in table order; empty → key removed", "name and unknown ids are never hidden (same reference); widths are kept", "rounds and clamps; non-finite or unchanged → same reference", "reset drops the stored width; the last one removes the key; none stored → same reference", "canonicalises: drops unknown / duplicate / non-hideable ids, rounds + clamps widths, ignores other keys", "rejects non-objects, wrong field types, oversize lists; prototype keys never become columns".

B10. Given a live workloads activity, when `setColumns { id, columns }` is dispatched, then the normalized state is stored on `Activity.columns` (`{}` removes the key); unknown id, kind ≠ `workloads`, invalid input (`normalizeColumnState` → `null`) or deep-equal value → same state; zones, focus, history, recency and the tab's `route` are never touched (design.md §shellStore frozen, D-C1). → tests: `shellStore.columns.test.ts` › "stores the normalized state; {} removes the key", "unknown id, another kind, invalid input or an unchanged value → same state", "never touches focus, history, recency, zones or the tab's route". Spec: "Hide a column" (state side).

B11. Given tab A with hidden/resized columns, when the user opens tab B and navigates back (Alt+←), then tab B started with default columns (`open` never sets `columns`; deep-link tabs do not inherit — design.md Open question 1 default), dedupe keeps the existing tab's columns, and tab A shows its own columns again — column state is a sibling activity field, **not** part of the filter route (design.md D-C1, Deviations 1). → tests: `shellStore.columns.test.ts` › "a deduped open keeps the tab's columns; a new tab has none"; `App.columns.test.tsx` › "columns travel with the tab: a new tab starts default, Alt+← brings the hidden/resized columns back". Spec: "Columns follow the tab".

B12. Given a `PodsTable` with `columns`/`onColumnsChange`, when it renders, then hidden base columns render neither `<th>` nor `<td>` (`name` never hidden); a stored width sets `<th style.width="<n>px">` (cells follow); every visible base `<th>` ends with a text-free `<span role="separator" aria-orientation="vertical" tabIndex=0 data-testid="pods-resize-<id>" aria-label="Resize <header> column" aria-valuemin=48 aria-valuemax=640 aria-valuenow=<width>>` and the `<th>` carries `aria-label` = header text so the columnheader accessible name is unchanged; without the props the table is exactly the old table; label columns (`-L`/`--show-labels`) and the actions column are never hidden/resized here (design.md §PodsTable frozen, D-C2, fact 7). → tests: `PodsTable.columns.test.tsx` › "without columns / onColumnsChange the table is unchanged (guard)", "hidden columns render neither header nor cells; name is never hidden", "a stored width sizes the header; handles are text-free separators with aria values". Spec: "Hide a column" (render side).

B13. Given a focused resize handle, when the user presses ArrowRight/ArrowLeft (±16 px, Shift ±64), Home (48), End (640) or Delete (reset), then each key produces exactly one `onColumnsChange`; with the mouse, mousedown starts a drag that previews the clamped width on the header only, mouseup commits once (no call when unchanged), Escape cancels (no call), dblclick resets; handle interaction never sorts, selects a row or moves grid focus (design.md §PodsTable frozen). → tests: `PodsTable.columns.test.tsx` › "keyboard resize: arrows ±step, Shift ±large step, Home/End bounds, Delete resets — one call each", "mouse drag previews on the header and commits once on mouseup; Escape cancels", "double-click resets; clicks on a handle never sort or select a row". Spec: "Keyboard resize".

B14. Given the Columns button, when clicked, then a `role="menu"` (`pods-columns-menu`) toggles (absent from DOM when closed) with one `role="menuitemcheckbox"` (`pods-column-toggle-<id>`, `aria-checked` = visible, text = `POD_COLUMN_LABELS[id]`) per `available` column — `name` never listed; toggling calls `onChange(toggleColumnHidden(...))` and the menu stays open; `role="menuitem"` `pods-columns-reset` ("Reset columns") clears the state and closes, disabled when already default; opening focuses the first item; Escape closes and refocuses the button; outside mousedown closes; no new icon (design.md §PodsColumnsMenu frozen, fact 8). → tests: `PodsColumnsMenu.test.tsx` › "a Columns button toggles the menu; one checkbox item per available column except Name", "toggling an item calls onChange with the next state; the menu stays open", "Reset columns clears the state (disabled when already default); Escape closes and refocuses the button".

B15. Given a live pods tab with a filter and custom columns, when the user hides/resizes columns, applies a filter, or presses Esc, then column changes never call `startWatch`/`storeRoute` and never touch `lastAppliedRef`; applying a filter keeps the columns; Esc clears only the filter (route `""`) and the columns stay (design.md §App wiring 6, D-C1; spec "Esc clears only the filter"). → tests: `App.columns.test.tsx` › "hiding a column and resizing another never reopens a watch", "a filter keeps the columns and the columns keep the filter; Esc clears only the filter". Spec: "Hide a column" (no watch reopened), "Esc clears only the filter".

B16. Given the pods view toolbar while a live pods tab exists, when the Columns menu is built, then `columns = liveActivity.columns ?? {}`, `available = HIDEABLE_POD_COLUMNS` minus `namespace` unless the Namespace column is shown, minus `cpu`/`mem` unless usage columns can be shown; `onChange` dispatches `setColumns` for the live activity; `PodsUsageTable` receives the same `columns`/`onColumnsChange` (design.md §App wiring 4–5). → test (component side — menu renders exactly the `available` list it is given): `PodsColumnsMenu.test.tsx` › "a Columns button toggles the menu; one checkbox item per available column except Name". The App-level `available` filtering is **not covered by a test by design** (design.md Deviations 6) → manual: EVD-cs-06b-2c-1-1.

B17. Given a header click in `PodsTable`, when the sort column is looked up, then `HEADER_SORT_COLUMN` is read via `Object.hasOwn` (defence in depth; header strings are fixed today) (design.md D-S5). → **no black-box test by design** (unreachable with fixed header strings — design.md D-S5, Deviations 6) → manual: security-reviewer review item (tasks.md Step 9), EVD-cs-06b-2c-1-2.

## 4. Flows

**F1 — Hide/show a column (main flow).** 1) User clicks **Columns** (or Tabs to it, Enter/Space). 2) Menu opens, focus on first item. 3) User clicks e.g. Node → `onChange(toggleColumnHidden)` → `setColumns` → Node `<th>`/`<td>` disappear; menu stays open. 4) Escape or outside mousedown closes the menu, focus back on the button. No watch is reopened, the filter is untouched (B10, B12, B14, B15). Cancel: Escape at any point closes without further changes; Reset columns restores defaults (disabled when already default).

**F2 — Mouse resize.** 1) Mousedown (button 0) on `pods-resize-<id>`. 2) Drag: header width previews `clamp(start + Δx)` in [48, 640] — no state commit. 3) Mouseup: one `setColumns` commit (none if unchanged). Cancel: Escape during drag → no commit. Reset: dblclick the handle (B13).

**F3 — Keyboard resize.** 1) Tab to the handle (focusable separator). 2) ArrowRight/Left ±16 (Shift ±64), Home/End to bounds, Delete resets — one commit per key. Screen reader hears `Resize <header> column` with min/max/now values (B12, B13).

**F4 — Columns follow the tab.** 1) Tab A: hide Node, widen Restarts. 2) Open tab B (`g w` / new tab) → B starts default. 3) Alt+← → A shows its stored columns; Alt+→ → B default again. Reconnect re-applies the stored route (2b) and keeps columns (design.md Open question 3 default: kept — purely presentational) (B11).

**F5 — Agent deep link (`view.showWorkloads {route}`).** 1) Schema checks (≤ 8192, no raw controls — 2b). 2) `routeToFilter` decodes; control/bidi → fail (B1); any decode failure → `{ ok:false, code:"failed", message:"invalid route" }` (B3). 3) `openOutcome` pre-check: rejected open → `TAB_NOT_OPENED_MESSAGE` (B5); canonical route > 8192 → `ROUTE_NOT_STORED_MESSAGE` (B4). 4) Only on success: dispatch `open` with `route = toRouteQuery(ast)` → `{ ok:true, value:{ namespace } }`; live tab re-applies in place (ui-shell.md §25.6). Nothing is dispatched on any failure; never `allowLarge`, never connect, never cluster/context change (DECISIONS #34).

**F6 — Subset opening flood (L1).** 1) Subset run opens namespace watches one by one. 2) Batches arriving while opening are buffered (`bufferPending`, cap 50 000 upserts). 3) Overflow → buffered batches dropped, count frozen, later batches ignored. 4) After `subscribeMulti`: `forceCollapse` → count-only placeholders + frozen warning; tooLarge effect closes every subset watch (B7). Retry: user narrows the filter or uses the existing "Load anyway" (`allowLarge` path — never reachable from agent routes).

**F7 — New run waits for closes (Info).** 1) User opens/refreshes a Pods tab while previous closes are pending. 2) `awaitPendingCloses` waits ≤ 5 s total. 3) Settled → proceed; superseded → stop silently; timedOut → hung closes abandoned, proceed (B8). Unmount closes every watch regardless (guard test).

**F8 — Retry / reconnect (unchanged paths).** Refresh (`r`) and Reconnect re-apply the stored route as untrusted input with `allowLarge: false` (ui-shell.md §25.5); a tab whose route fails to decode (e.g. B1 characters) starts empty; columns are unaffected in all cases (B11, B15).

## 5. States & data

No new IPC; existing view states (ui-shell.md §7) are unchanged. New/changed states:

| State | Trigger | What user sees / CLI prints | Exit code / IPC error |
|---|---|---|---|
| columns: default | new tab / Reset columns | all base columns, no stored widths; Reset disabled | — (local only) |
| columns: customized | menu toggle / resize commit | hidden columns absent; stored widths on `<th>`; state on `Activity.columns` | — |
| menu open / closed | button click / Escape / outside mousedown | `role="menu"` present/absent; focus first item / back on button | — |
| drag preview | mousedown + move on handle | header width previews; no commit until mouseup; Escape cancels | — |
| deep link ok | `view.showWorkloads` success | Pods tab opened/reused with canonical route | `{ ok:true, value:{ namespace } }` |
| deep link: invalid route | any decode failure (B1/B3) | nothing opens; no UI error surface (outcome goes to the caller) | `{ ok:false, code:"failed", message:"invalid route" }` |
| deep link: route too long | canonical route > 8192 (B4) | nothing opens | `{ ok:false, code:"failed", message:"route is too long to keep on the tab" }` |
| deep link: tab not opened | rejected open, with/without route (B5) | nothing opens | `{ ok:false, code:"failed", message:TAB_NOT_OPENED_MESSAGE }` |
| subset overflow (L1) | buffered upserts > 50 000 (B7) | existing large-list warning with frozen count; no rows; every subset watch closed | — (local warning) |
| close wait (Info) | pending closes at run start (B8) | no dedicated indicator; new watch requested after ≤ 5 s | — |
| loading / empty / error / stale / disconnected | unchanged (CS-05/06/18a) | unchanged — ui-shell.md §7 matrix; see ui-ux.md §4 | unchanged `IpcError.kind` mapping |

Data: `Activity.columns?: PodColumnState` (`{ hidden?: readonly PodColumnId[]; widths?: Readonly<Partial<Record<PodColumnId, number>>> }`, absent unless set — design.md §shellStore/activity frozen). Not in `Activity.route`, not persisted (CS-07), never sent over IPC.

## 6. Errors & messages

Exact strings (design.md §route.ts frozen; committed in `ui/src/lib/filter/route.ts`):

| Constant | Text | Surface |
|---|---|---|
| `ROUTE_CONTROL_CHARS_MESSAGE` | `route contains control or bidirectional characters` | codec failure (FilterBar / tab-restore path); **never returned to agents** (D-S2) |
| `INVALID_ROUTE_MESSAGE` | `invalid route` | `view.showWorkloads` — every decode failure, all sources (D-S2) |
| `ROUTE_NOT_STORED_MESSAGE` | `route is too long to keep on the tab` | `view.showWorkloads` — canonical route > 8192 (D-S3) |
| `TAB_NOT_OPENED_MESSAGE` | implementer's choice of module constant in `App.tsx` (not asserted by tests); suggested: `cannot open another tab — close or unpin one` | `view.showWorkloads` — rejected open (D-S3) |

- Existing large-list warning (unchanged wording, `App.tsx` `large-list-warning`): "Too many pods — this scope has {count} pods, above the safe limit of {limit}." + "Narrow it with -n <namespace>, -l <label-selector> or --field-selector … , or load everything (may be slow)." + "Load anyway" button. On L1 overflow the count is frozen (B7).
- No `IpcError` kind changes (no IPC in this slice). Command outcomes keep the registry shape `{ ok:false, code:"failed", message }` (2b tests).
- Never echo secrets, tokens, request bodies, decoded route values or untrusted cluster text into messages (D-S2; tasks.md FORBIDDEN: no `console.*`/logging of route, filter or column state).

## 7. Security & privacy notes

From design.md §Mini threat model and tasks.md Constraints:

- **Agent route (untrusted):** schema (≤ 8192, no raw controls) → percent-decoded control/bidi rejection before any parse (D-S1) → all codec caps → generic error text (D-S2, no decoded value reaches the agent) → `openOutcome` pre-check so `ok` only when the canonical route is really stored (D-S3). Never `allowLarge`, never connect, no cluster/context argument (DECISIONS #34). L2/L4 close the CS-20 gate; `security-reviewer` approval required before merge (tasks.md Step 9).
- **Restored tab route (derived):** same D-S1 check ⇒ tab starts empty; nothing rendered from a failed decode (no Trojan-Source display in the filter bar).
- **Memory amplification:** subset-opening buffer bounded at 50 000 upserts; overflow drops and collapses (D-S4). **Self-DoS:** 5 s bounded close wait, hung promises abandoned (D-S5); watch cap still enforced in Rust.
- **`Activity.columns` (untrusted at the boundary, CS-07 later):** `normalizeColumnState` — closed id set, own keys only, integer clamps [48, 640], `hidden` ≤ 32 entries, no prototype keys; render is attributes/text only (no HTML). CS-07 must keep normalizing on load.
- **Resize/hide UI:** local only; no I/O, no watch, no new command/agent surface.
- Residual (design.md Open question 5): `openOutcome` pre-check reads render-time `shellRef.current`; two dispatches in one React batch can pre-check against stale state — narrow window, no cross-cluster effect; accept (default) or revisit at CS-20.

## 8. Out of scope

Implementer must not build these in this change:

- **Autocomplete from cache, named-view shape (+ column codec), titlebar namespace multi-select picker** — slice **2c-2**, proposal-only (`../cs-06b-2c-2-autocomplete-views/proposal.md`; proposal.md §Split). No autocomplete UI, no view serialization, no ns picker in 2c-1.
- **`labelKeys` allow-list** on `WatchPodsRequest` (Zone B, 2a review LOW) — separate slice + security-reviewer (proposal.md §Split).
- **Persistence** of columns/route/settings — CS-07 (Zone A settings engine); no settings, no storage writes here.
- **Label columns (`-L`, `--show-labels`) and the actions column** — never hidden, never resized in 2c-1 (D-C2); label-column resize revisited with 2c-2 (design.md Open question 2).
- **`parse.ts` changes** (rejecting control/bidi in typed/pasted filters) — FORBIDDEN in this slice; open question for security-reviewer (design.md Deviations 5, Open question 4).
- Column params inside `Activity.route`/`toRouteQuery`; storing/sending `appliedText`; new IPC commands/fields, new command ids, new keybindings, new icons, new dependencies; any Rust change; `bindings.ts` (tasks.md FORBIDDEN).
- Agent surface changes: no new `agentAllowed` decisions; agents still cannot switch cluster/context (proposal.md §What, DECISIONS #34).

## 9. Spec conflicts / open questions

**No contradictions found** between proposal.md, design.md (frozen interfaces), the spec delta and the 46 committed acceptance tests; every test maps to a B-item above. Intentional, planner-ruled deviations are recorded in design.md §Deviations (1–6) — notably: columns are a sibling activity field, not route params (D-C1); agent decode errors are generic (D-S2); rejected open without route now returns `ok:false` (D-S3); three items are untested by design (Deviations 6: `Object.hasOwn`, App-level rejected-open-without-route, App-level menu `available` filtering) and carry evidence/review notes in B5/B16/B17.

Inherited non-blocking open questions (design.md §Open questions — defaults ruled by the planner, reproduced here for the reviewer; not doc/test conflicts):

1. Deep-link tab inherits the live tab's columns? — **No** (new tabs start default).
2. Resize label columns (`-L`) too? — **No** in 2c-1 (revisit with 2c-2 views).
3. Column state when the tab's cluster becomes stale? — **Kept** (purely presentational).
4. For security-reviewer: also reject control/bidi in `parseFilter` (typed/pasted) so Deviation 5 disappears? — **Not in 2c-1** (`parse.ts` untouched).
5. For security-reviewer: `openOutcome` stale-state residual (§7) — **accept** (default) or move into a functional reducer path at CS-20.
