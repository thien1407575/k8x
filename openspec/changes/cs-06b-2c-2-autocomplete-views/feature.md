# cs-06b-2c-2-autocomplete-views — Feature description

- Surfaces: UI (Zone C only — no Rust, no IPC, no dependency, no new registry command)
- Depends on: cs-06b-2c-1 (merged, integration `cff0c61`), cs-06b-2a (`-n a,b`, subset watches), cs-16a/b (registry, `workbench.switchNamespace`)
- Source of truth: `proposal.md`, `design.md` (frozen interfaces, D-1…D-6), `tasks.md`, `specs/filter-controls-picker-typescale/spec.md`.
  Tests (all under `ui/src/`): `lib/filter/parse.control.test.ts`, `lib/filter/kubectl.control.test.ts`, `components/FilterBar.copy.test.tsx`, `lib/liveMulti.pending.batches.test.ts`, `lib/namespaces.test.ts`, `components/NamespacePicker.test.tsx`, `App.nspicker.test.tsx`, `index.typescale.test.ts`, `lib/table/numeric.test.ts`, `components/PodsTable.numeric.test.tsx`, `components/ResourceTable.numeric.test.tsx`.
- Naming note: the change id still says "autocomplete-views" but **autocomplete and named views are NOT in this change** — they moved to `cs-06b-2c-3-autocomplete-views` (proposal-only; `proposal.md` scope re-cut). They are not documented as behaviour here.

## 1. Goal

The user can pick namespaces for the Pods list from a titlebar multi-select instead of typing `-n a,b`; the filter bar can no longer accept hidden control/bidi characters or copy a *broader* kubectl command than the one applied; the pending-batch buffer is bounded for delete-only floods; text sizes come from one rem type scale and numeric table columns are right-aligned.

## 2. Users & entry points

- Who: cluster operator / developer using the desktop UI. AI agents (MCP) get **no** new capability (DECISIONS #34; design D-6 "Agents").
- Entry points:
  - Titlebar **Namespaces** trigger (`ns-picker-trigger`), right cell, after `ContextPicker` (design D-6).
  - Filter bar input / Enter / paste and **Copy as kubectl** (`FilterBar`).
  - Pods table and generic resource table (numeric columns); global type scale (`index.css`).
  - No new command id, keybinding or IPC command.

## 3. Behaviour (numbered, testable)

Filter text safety (LOW-1)
- B1. Given any filter text (typed or pasted, including a pasted `kubectl` command) containing a C0 control, DEL, C1 control or bidi embedding/override/isolate character, when `parseFilter` runs, then it returns an error with the fixed text `route contains control or bidirectional characters`, pointing at the first offending code unit (`start = i`, `end = i + 1`), never echoing it; the 8192-char length cap is still checked first; ordinary unicode still parses.
  → tests: `parse.control` › "is true for C0, DEL, C1 and the bidi…", "is false for ordinary text and the code units just outside…", "uses the route codec's fixed text (ruling D-1)", "rejects them in free text, selectors, scope, quotes and flags…", "points at the first offending code unit and never echoes it", "also rejects them inside a pasted kubectl command", "the length cap is still checked first (guard)", "ordinary unicode still parses (guard)".
- B2. Given any AST `parseFilter` accepts, when it is encoded with `toRouteQuery` and decoded with `routeToFilter`, then it round-trips (the "Deviation 5" exception is closed).
  → test: `parse.control` › "every accepted filter round-trips through the route codec (Deviation 5 closed)".
- B3. Given an AST whose emitted value contains a control/bidi/line-separator character, when `toKubectl` runs, then it refuses without echoing it; a successful command contains no control character. (Behaviour unchanged — guard.)
  → tests: `kubectl.control` › "refuses a control/newline/bidi/line-separator character…", "a successful command contains no control character at all".
- B4. Given `appliedText !== ""` and it does not parse, when the user uses **Copy as kubectl**, then nothing is copied, `copy-kubectl-status` shows a message starting with `cannot build a kubectl command` (suggested: `cannot build a kubectl command — the applied filter is not valid`), and the applied text is never echoed. Given `appliedText === ""`, then the pinned scope is still copied (`kubectl get pods --context <ctx> -n <ns>`).
  → tests: `FilterBar.copy` › "applied text that no longer parses…", "any other unparseable applied text copies nothing either…", "an empty applied filter still copies the pinned scope (guard)".

Bounded pending buffer (LOW-2)
- B5. Given a namespace-subset run is opening, when more than `MAX_PENDING_BATCHES` (10 000) batches are buffered — delete-only and empty batches count — then `bufferPending` returns `{ batches: [], rows: max(rows, hardMax + 1), overflow: true }`, later batches return the overflowed buffer unchanged, the upsert cap behaves as before, and exactly 10 000 empty batches still fit.
  → tests: `liveMulti.pending.batches` › all 5 (default cap, "delete-only and empty batches count…", "an overflowed buffer is returned as is…", "the upsert cap behaves as before…", "with the defaults, 10 000 empty batches fit…").
- B6. (Spec scenario "Delete-only flood") on overflow the buffer is dropped, later batches of that run are ignored, every subset watch stays closed (spec.md:15, pre-existing 2b `tooLarge` behaviour) and the app shows the large-list warning with a count above its limit and no pod row. App call sites keep default arguments (no `App.tsx` change for this).
  → covered at unit level by B5 only; no App-level test — see §9 Q3.

Namespace helpers (cache-only)
- B7. `collectNamespaces(rows, pins)` returns unique, DNS-1123-valid (≤ 63, no control chars), sorted names from rows already in the store plus pins; ≤ 200 (`MAX_NAMESPACE_SOURCES`), pins win the cap; empty for no input; never mutates inputs.
  → tests: `namespaces` › "caps: 200 sources, 6 selected…", "unions cached rows and pins…", "drops names longer than 63 characters and control characters", "is empty for no input and never mutates its inputs", "caps at 200 names and pins win the cap".
- B8. `parseManualNamespace(text)` trims and accepts a DNS-1123 label; blank → `NAMESPACE_EMPTY_MESSAGE`; anything else invalid → `NAMESPACE_INVALID_MESSAGE`; the input is never echoed.
  → tests: `namespaces` › "accepts DNS-1123 labels, trimming surrounding whitespace", "blank → the empty message; anything else invalid…".
- B9. `toggleNamespace(selected, ns)` appends/removes in order without mutating; a 7th name (> `MAX_PICKER_SELECTION` = 6) or an invalid name returns the same array reference; removing at the cap works.
  → tests: `namespaces` › "adds at the end and removes; never mutates", "refuses a 7th name and an invalid name with the SAME reference…".
- B10. `withNamespaceScope(ast, names)` for 2..6 distinct valid names sets scope `namespaces` in the given order, replaces an existing `-n`/`-A`, keeps everything else; otherwise (< 2, > 6, duplicates, invalid) returns `null`.
  → tests: `namespaces` › "2..6 distinct valid names → scope `namespaces`…", "replaces an existing -n/-A scope", "anything else → null…".

Picker component
- B11. The picker is one collapsed trigger (`Namespaces`, or `Namespaces (N)` when `selected` is non-empty, `aria-expanded`); opening renders `ns-picker-panel` and moves focus inside; each name is a checkbox, initially checked iff in `selected` (also names not in `available`).
  → tests: `NamespacePicker` › "is a single collapsed trigger by default…", "the `selected` prop shows as a count on the trigger…".
- B12. Names render as text only; at most 200 option rows.
  → test: `NamespacePicker` › "renders names as text only and at most 200 rows".
- B13. With `disabledReason`, the trigger is `disabled`, `ns-picker-reason` shows the reason as text, and clicking never opens the panel.
  → test: `NamespacePicker` › "a disabled picker shows its reason as text, never opens".
- B14. Checking/unchecking toggles; at 6 checked the unchecked options are `disabled` and `ns-picker-limit` (`role="status"`, text contains `6`) is shown.
  → test: `NamespacePicker` › "checking and unchecking toggles; at 6 the unchecked options are disabled…".
- B15. **Apply** (`ns-picker-apply`) is disabled with 0 checked; click calls `onApply` with the names in checking order, closes the panel and refocuses the trigger.
  → test: `NamespacePicker` › "Apply is disabled with no selection and calls onApply…".
- B16. **Esc** (keydown inside the panel) closes without applying and refocuses the trigger; the next open starts again from `selected`.
  → test: `NamespacePicker` › "Esc closes without applying, refocuses the trigger…".
- B17. Manual entry (`ns-picker-manual` + `ns-picker-add`, Enter also adds): a valid name is appended **checked** and the input clears; an invalid/blank name shows `ns-picker-error` (`role="alert"`, exactly the fixed message, input `aria-invalid="true"`), is not added and is not echoed; adding while 6 are checked shows `NAMESPACE_LIMIT_MESSAGE` and adds nothing.
  → tests: `NamespacePicker` › "a valid DNS-1123 name not in the list is added…", "an invalid or blank name shows a fixed alert…", "adding a 7th name explains the limit and adds nothing".

App wiring
- B18. The picker is absent before a cluster is connected and present (enabled while a Pods tab is live) once connected.
  → test: `App.nspicker` › "appears in the titlebar only once a cluster is connected".
- B19. Its list = namespaces of rows in the live store + pins of this cluster's activities (`"*"` ignored); opening/closing it sends **no** request (`watchPods` call count unchanged).
  → test: `App.nspicker` › "lists cached namespaces only (rows + tab pins) and opening it sends no request".
- B20. Applying 2..6 names writes `-n a,b` into the **current tab's** filter through `withNamespaceScope` → `canonicalFilter` → `handleApply` (other terms kept, e.g. `-n checkout,payments -l app=web`), starts one watch per namespace, shows an `-n` chip, and never changes the context.
  → test: `App.nspicker` › "2+ names write `-n a,b` into the filter of the current tab through the 2a path…".
- B21. Applying exactly 1 name dispatches `workbench.switchNamespace {namespace}` with `source: "menu"` (opens/dedupes a Pods tab pinned there; the current tab's filter is not touched); the breadcrumb shows the namespace.
  → test: `App.nspicker` › "exactly one name keeps today's pin behaviour…".
- B22. No registry descriptor has a `namespaces` arg property (agents cannot push a list); no new command id.
  → test: `App.nspicker` › "an agent still cannot reach the picker's effect on the filter…".
- B23. Initial `selected` (design D-6): applied scope `namespaces` → those; `namespace` → that one; `all` → none; no scope → the live activity's pin unless `"*"`. The picker is disabled with the visible reason `Open a Pods tab to filter by namespace` when there is no live Pods activity.
  → partly: the "current pin starts checked" assertion inside B20's test; the rest of the table and the disabled-reason wiring have **no** dedicated App test → manual: EVD-cs-06b-2c-2-1 (see §9 Q4).

Type scale and numeric columns
- B24. `@theme` defines `--text-2xs/xs/sm/base/lg` in rem, strictly ascending, consecutive ratio 1.10–1.20 (design: 1.125), `--text-sm` = 0.8125rem (13 px = body), each with a unitless line-height token 1.2–1.6; `body` takes its size from `var(--text-sm)`, never a raw px.
  → tests: `index.typescale` › "@theme defines --text-2xs/xs/sm/base/lg…", "consecutive steps keep a ratio…", "every step has a unitless compact line-height token", "body takes its size from the base token…".
- B25. No production `.tsx` contains `text-[<n>px|rem|em]` or an inline px `fontSize`.
  → tests: `index.typescale` › "scans the production components", "no `text-[<number>px|rem|em]` utility and no inline px font-size".
- B26. Pods table: Restarts, CPU, MEM, Age (`NUMERIC_POD_COLUMNS`) — header and every cell right-aligned; Ready/Status/Name/Namespace/Node/IP/label/actions columns stay left (design.md D-5); alignment follows the column id, not the position, when columns are hidden.
  → tests: `numeric` › "is restarts, cpu, mem, age — all real column ids…"; `PodsTable.numeric` › "Restarts and Age…", "the other columns stay left-aligned…", "usage columns (CPU, MEM) are right-aligned too…", "alignment follows the column, not the position…".
- B27. Server (generic) table: a column is numeric iff its type is exactly `integer` or `number` (case-sensitive); numeric header and cells are right-aligned, string/unknown stay left.
  → tests: `numeric` › "is true exactly for the OpenAPI types `integer` and `number`", "is false for every other type, case-sensitively…"; `ResourceTable.numeric` › "integer/number columns are right-aligned in header and cells…".
- B28. (Visual) the compact-density result of the new scale (`text-xs` 12 → 11.56 px, `text-sm` 14 → 13 px) and right-aligned numbers read correctly in k8x-dark and k8x-light, and the titlebar with the new trigger holds at 200 % zoom.
  → manual: EVD-cs-06b-2c-2-1 (deferred pre-demo, DECISIONS #32).

Every one of the 60 acceptance tests maps to ≥ 1 B-item (parse.control 9 → B1/B2; kubectl.control 2 → B3; FilterBar.copy 3 → B4; liveMulti.pending.batches 5 → B5; namespaces 12 → B7–B10; NamespacePicker 10 → B11–B17; App.nspicker 5 → B18–B22; index.typescale 6 → B24/B25; numeric 3 → B26/B27; PodsTable.numeric 4 → B26; ResourceTable.numeric 1 → B27).

## 4. Flows

Main flow — pick 2..6 namespaces
1. User clicks `Namespaces` (or focuses it and presses Enter/Space); panel opens, focus moves inside; options start checked from `selected`.
2. User checks names and/or types a name and presses Add/Enter (valid → appended checked).
3. User clicks **Apply** → `onApply(names)`; panel closes, focus returns to the trigger.
4. App: ≥ 2 names → `-n a,b` is written into the current tab's filter (same path as typing it; subset watches resubscribe); 1 name → Pods tab pinned to it via `workbench.switchNamespace`.

Alternative flows
- Cancel: Esc inside the panel → closes, nothing applied, focus to trigger; reopening starts from `selected`.
- Limit: 6 checked → unchecked options disabled + limit note; Add → `NAMESPACE_LIMIT_MESSAGE`.
- Invalid manual name → alert, nothing added.
- No live Pods activity → trigger disabled with reason text.
- Disconnect / reconnect: picker is only rendered while connected (`contexts` settled and `pinned !== null`); no picker-specific retry.
- Typed/pasted filter with a control/bidi char → error in the bar, nothing applied (B1); Copy as kubectl on an unparseable applied text → status error, nothing copied (B4).

## 5. States & data

| State | Trigger | What user sees | Notes |
|---|---|---|---|
| hidden | no cluster connected | no `ns-picker-trigger` | B18 |
| disabled | connected, no live Pods activity | trigger disabled + `ns-picker-reason` = `Open a Pods tab to filter by namespace` | B13/B23 |
| collapsed | default | `Namespaces` / `Namespaces (N)` | B11 |
| open | click | panel: checkbox options, manual input + Add, Apply | B11–B17 |
| at limit | 6 checked | unchecked options disabled + `ns-picker-limit` | B14 |
| error | invalid/blank/over-limit manual name | `ns-picker-error` (`role="alert"`) | B17 |
| empty list | `available` empty | see §9 Q1 (no frozen text) | — |
| loading | — | none: the list is cache-only, no request | B19 |

No IpcError kinds are produced by this change (no IPC).

## 6. Errors & messages

- Typed/pasted filter with control/bidi: `route contains control or bidirectional characters` (frozen by `parse.control`; spec-owner ruling keeps the "route" wording for a typed filter).
- Copy as kubectl, unparseable applied text: starts with `cannot build a kubectl command` (suggested full text `cannot build a kubectl command — the applied filter is not valid`); never echoes the filter.
- Picker: `NAMESPACE_EMPTY_MESSAGE`, `NAMESPACE_INVALID_MESSAGE`, `NAMESPACE_LIMIT_MESSAGE` (exported constants frozen in the stub `ui/src/lib/namespaces.ts:20-23`; tasks.md:28 forbids editing them). Literals, verbatim: empty = "enter a namespace name"; invalid = "not a valid namespace name — use lowercase letters, digits and \"-\" (at most 63 characters)"; limit = "at most 6 namespaces — one watch each; uncheck one to add another"; disabled reason `Open a Pods tab to filter by namespace` (frozen by `NamespacePicker.test.tsx` / design D-6).
- All messages are fixed strings and never echo user or cluster input.

## 7. Security & privacy notes

- Untrusted: typed/pasted filter text, route, namespace names from rows/pins (cluster), manual entry, watch-batch volume. Threat model: `design.md` "Mini threat model".
- Limits: filter input ≤ 8192 chars; pending batches ≤ 10 000; pending upsert rows ≤ 50 000; picker list ≤ 200; selection ≤ 6; manual name ≤ 63 (length checked before any scan).
- Rendering is text-only (no `dangerouslySetInnerHTML`); no logging of filter/route/namespace values; the picker never calls `selectContext` and adds no agent-callable command (DECISIONS #34).
- `security-reviewer` before merge is required (design header; tasks Step 11).

## 8. Out of scope

- Autocomplete from cache and named-view shape → `cs-06b-2c-3-autocomplete-views` (proposal-only).
- `labelKeys` allow-list on `WatchPodsRequest` (Zone B), persistence of views/columns (CS-07, Zone A).
- Any new request (listing/discovery of namespaces), new IPC, new command id, new icon/glyph, dependency, Rust change.
- Any agent path to switch context or pass a namespace list.
- Changing `workbench.switchNamespace` semantics (it keeps leaving the current tab's filter untouched).

## 9. Spec conflicts / open questions

- Q1. No test or design text defines what the panel shows when `available` is empty (only manual entry remains). Designer proposes: the manual input stays usable and no extra text is invented; Claude to confirm or specify a string.
- Q2. CLOSED: the three literals are frozen in the stub `ui/src/lib/namespaces.ts:20-23` (quoted in §6) and satisfy checklist 10 (what / why / next step).
- Q3. B6 (end-to-end large-list warning on a delete-only flood) has no App-level test; only `bufferPending` unit tests. Accepting unit coverage or adding evidence is Claude's call.
- Q4. B23 (initial `selected` table; disabled reason wired in App) is only partly pinned by tests. Evidence is manual (EVD-1); consider an extra test in review (tests are frozen; none added here).
- Q5. No acceptance test pins how `FilterBar` *renders* the control-char parse error (column marker); it relies on existing error rendering and on B1 at parse level.
- Resolved by spec-owner (recorded, not conflicts): popovers render inline, no portal (like cs-06b-2c-1 R2); `text-sm` 14 → 13 px and `text-xs` 12 → 11.56 px shrink accepted; typed-filter error keeps the "route …" wording.
