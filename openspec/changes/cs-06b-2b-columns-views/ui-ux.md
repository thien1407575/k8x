# cs-06b-2b-columns-views — UI/UX

Follows `docs/vi/design/ui-shell.md` §25 (this change; §5.3 columns, §5.1 route, §6.1 commands) and the 2a pair (`cs-06b-2a-ns-subset-labels/ui-ux.md`). No IPC command, event or payload field is invented (UI-only change; `bindings.ts` unchanged). Statements marked **(proposal)** are the designer's layout suggestions where the frozen contract is silent; acceptance tests do not pin them. B-ids refer to `feature.md` §3.

## 1. Placement

- Surface: the existing **pods view** (live tab, main zone) - its **table header row** (new sort controls), its **filter bar** (new `--sort-by=-<path>` spelling, canonical text after a header click), the **shell tab strip** (a tab now remembers its filter), and the **command registry** (`view.showWorkloads` gains `route`). No new activity, view, panel, tab type or dialog.
- How the user gets there:
  - Sort: connect a context, open Pods, click or Tab to a header (`Name`, `Namespace`, `Restarts`, `Node`, `IP`, `Age`), Enter/Space/click.
  - History: filter a tab, switch tabs (click, Alt+← / Alt+→, resume); the filter returns with the tab.
  - Deep link: palette command `view.showWorkloads` (title `Show Pods`, existing) with an optional `route` argument; an agent will use the same entry (CS-20).
- New command IDs / default keybindings: **none**. Existing Alt+← / Alt+→ history navigation (CS-18a) is reused.
- Namespace multi-select picker, column resize/hide, autocomplete, named views: cs-06b-2c.

## 2. Mockup

All wireframes are ASCII. The sort indicator is drawn as `(CSS shape)`: it is a border/mask triangle painted with a token colour and `content: ""`, **never** a glyph or text (checklist 11, DECISIONS #36). Component names are those used in code (`App` pods view, `FilterBar`, `PodsUsageTable` -> `PodsTable`).

### 2.1 Main state - sorted descending by Restarts (`PodsTable` header)

```
+--------------------------------------------------------------------------+
| [pods-scope] Pods · checkout         [live-status] Live · updated 3s ago |
+--------------------------------------------------------------------------+
| FilterBar: [--sort-by=-.status.containerStatuses[0].restartCount] chip   |
|            (local)    input: ______________________  [Copy as kubectl]   |
|            [copy-kubectl-status]                                         |
+--------------------------------------------------------------------------+
| PodsTable (virtualized)                                                  |
| Status | [Name] | Ready | [Restarts](CSS shape: down) | [Node] | [IP] |..|
|  th    | th     |  th   | th aria-sort="descending"   | th     | th   |  |
|        | aria-sort="none"                                                |
| ------ + ------ + ----- + --------------------------- + ------ + ---- +  |
| Crash..| checkout-api-7d9f8b6c4-x2k9p | 1/1 | 7 | ...                   |
| Backoff| payments-6c7d8f9b-r9t2w      | 0/1 | 5 | ...                   |
| Running| checkout-api-6b8d7f5c9-q8f2j | 1/1 | 0 | ...                   |
+--------------------------------------------------------------------------+
```

- `[Name]`, `[Restarts]`, ... are `<button type="button" data-testid="pods-sort-<column>">` inside the `<th>`; `Status`, `Ready`, label, usage and `Actions` headers are plain (B37, B58).
- The `<th>` carries `aria-sort="ascending" | "descending" | "none"`; the visible header text is unchanged (`Restarts`, no extra text node).
- Indicator: ascending = triangle pointing up, descending = pointing down, `none` = no indicator (or a faint neutral hover affordance) (proposal). Direction is shape, not colour alone.
- Applying a header click rewrites the filter text to the canonical form (B40, B41); the bar and the chip show `--sort-by=-<path>`.

### 2.2 Header cycle (one column)

```
click 1:  Restarts [CSS shape: up]    aria-sort="ascending"   text: --sort-by=<path>
click 2:  Restarts [CSS shape: down]  aria-sort="descending"  text: --sort-by=-<path>
click 3:  Restarts [no shape]         aria-sort="none"        text: (sort removed; other terms kept)
click on another header: that column starts ascending; the previous one returns to none
```

No resubscribe at any step (B40-B42): rows reorder in place.

### 2.3 Pasted command, then a header click

```
FilterBar before: [kubectl get pods --token=<hidden> -w]  (applied; ignored flags dropped from the AST)
after click Name: [--sort-by=.metadata.name]              (canonical text; no token, no -w)
```

(B43; the `<hidden>` stands for the pasted value, which must never reappear.)

### 2.4 Restored tab (history)

```
Tabs: [Pods · checkout (live)] [Pods · web]        Alt+← from "Pods · web"
FilterBar: [-l app=web] chip(server) [--sort-by=-.metadata.name] chip(local) [restarts>3] chip(local)
           (canonical text; the watch was re-applied with allowLarge false)
```

A tab that never had a filter comes back with an empty bar (B44). If the restored filter is over the large-list gate, the warning in 2.6 appears instead of rows (the gate is never lifted by a restore).

### 2.5 Deep link (`view.showWorkloads`)

```
Palette / agent:  view.showWorkloads { namespace: "web",
                    route: "l=app%3Dweb&sort=-.metadata.name&q=restarts%3E3" }
Result:  new or reused tab  [Pods · web]  live
         FilterBar: -l app=web --sort-by=-.metadata.name restarts>3
Invalid: { ok: false, code: "failed", message: <codec message> }  -> no tab, no watch change
Bad args: code "invalidArgs" (non-string, control char, > 8192)   -> handler not run
```

How a failed result is displayed in the palette is not specified by the frozen contract (proposal: the existing palette error line, text only).

### 2.6 Merged too large - frozen count after collapse (existing surface, new behaviour)

```
| [pods-scope] Pods · namespaces: web, api                                 |
| FilterBar: [-n web,api x]                                                |
| +----------------------------------------------------------------------+ |
| | [large-list-warning] role="status"                                   | |
| | Too many pods — this scope has 2502 pods, above the safe limit of    | |
| | 2000.                                                                | |
| | Narrow it with -n <namespace>, -l <label-selector> or                | |
| | --field-selector … , or load everything (may be slow).               | |
| |                                              [ Load anyway ]         | |
| +----------------------------------------------------------------------+ |
```

- After a merged `tooLarge` the store keeps **no rows** (count-only placeholders); in-flight batches of the closed watches change neither the table (empty) nor the count (B52). `Load anyway` waits for the closes, then reopens every namespace with `allowLarge: true`, in order (B50). Beyond 50 000 (staged rows included) the same warning shows `limit 50000` (proposal; feature.md B18).
- The existing leading warning glyph in this banner pre-dates DECISIONS #36 and is not changed here (see §9 D4).

### 2.7 Copy as kubectl with a descending sort (refused)

```
| FilterBar: [--sort-by=-.metadata.name]   [Copy as kubectl]               |
|   [copy-kubectl-status] <refusal containing "descending">                |
```

Nothing is written to the clipboard (B9). Exact wording is not specified by the frozen contract; proposal: follow the existing pattern `cannot build a kubectl command — <reason>`.

### 2.8 Filter / route errors

```
| FilterBar: [--sort-by=- .metadata.name]  <error: unsupported sort path — supported: <list>> |
```

Typed errors reuse the existing `filter-error` surface (B2). Route/deep-link errors never reach the bar: they fail the command (2.5).

## 3. Components

| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `lib/filter/sort.ts` | `SortSpec { path, column, desc? }`, `SORTABLE_COLUMNS`, `sortPathOf`, `nextHeaderSort` | Descending grammar, `sortRows` desc, header cycle (pure) |
| `lib/filter/parse.ts` (chip only) | `FilterAst.sort` | Chip label `--sort-by=-<path>` when `desc` |
| `lib/filter/kubectl.ts` (refusal only) | `FilterAst` + target | Refuse a descending sort (message contains `descending`) |
| `lib/filter/route.ts` | route query string | Params `L`, `sl`, `sort=-<path>`; `q` guard (rejects label flags); `canonicalFilter(ast)` |
| `lib/liveMulti.ts` | `partLoad`, `collapseMulti`, `MultiViewOptions.hardMax?`, `MultiLiveState.collapsed?` | Rules 0-3 count staged rows; count-only collapse (pure) |
| `lib/shell/shellStore.ts`, `activity.ts` | `Activity.route?`, action `setRoute`, `OpenRequest.route?` | Per-tab route (workloads only; absent unless set; <= 8192) |
| `lib/commands/registry.ts` | `view.showWorkloads` args `{ namespace?, route? }` | Closed schema; `route` string <= 8192 without control characters |
| `components/PodsTable.tsx` | props `sort?: SortSpec \| null`, `onSort?: (column: SortableColumn) => void` | Header buttons `pods-sort-<column>` inside `<th aria-sort>`; indicator by CSS; frozen columns/test ids unchanged |
| `components/PodsUsageTable.tsx` (not edited) | forwards every `PodsTable` prop | Carries `sort`/`onSort` through |
| `App.tsx` (pods view) | `appliedAst`, `closingRef`/`trackClose`, multi reducer, `setRoute`, registry handler | Header click -> canonical apply; awaited closes; collapse; per-tab route restore; deep link |
| `components/FilterBar.tsx` | unchanged (FORBIDDEN to edit) | Re-syncs from `appliedText`, renders chips/errors/copy status |

Test ids (new): `pods-sort-<name|namespace|restarts|node|ip|age>`; existing and reused: `filter-input`, `filter-chip`, `pods-scope`, `large-list-warning`, `load-anyway`, `pod-row-<name>`, `copy-kubectl`, `copy-kubectl-status`, `context-picker`.

## 4. States

- **loading:** unchanged (skeleton / `Syncing…`, no new delay). A restored or deep-linked filter starts the watch like an Enter; header buttons are present as soon as the table renders. Header buttons are not shown on the skeleton (proposal).
- **empty:** unchanged pods-view empty state. Sorting an empty list changes nothing; no extra text (not specified by the frozen contract).
- **populated:** rows ordered by the sort (ascending / descending / store order (namespace, name)); `null` cells (`node`, `ip`, `age`) last in both directions; descending ties stay (namespace, name) ascending; `aria-sort` on the sorted header only, `none` on other sortable headers; numbers and ages formatted as CS-06.
- **error:**
  - sort/route text errors: inline `filter-error` or a failed command result (see 2.5/2.8), **no state change**;
  - watch errors, per-namespace failures: unchanged (2a).
- **disconnected / context switched / permission denied:** unchanged; a deep link does not exist without a connected cluster (`when: clusterConnected`) and never changes the context. Reconnect re-applies the tab's stored route with `allowLarge: false` (B53).
- **long data:** the table stays virtualized; 2000 UXR-10 threshold on the projected merged snapshot; hard cap 50 000 counts staged rows; after the cap trips there are 0 rows in memory (count-only). The route stored per tab is <= 8192 characters.

## 5. Interaction

- **Mouse:** click a sortable header button to cycle ascending -> descending -> none. Row click/selection and double-click behaviour are unchanged; header clicks never select or open a row.
- **Keyboard:**
  - Header buttons are native `<button>`s in the Tab order of the table header; Enter and Space activate them (the standard button contract; not additionally pinned by tests).
  - Header buttons never trigger row actions: the grid's keydown is handled only when the event target is the grid itself (design.md fact 9).
  - Focus staying on the clicked header after a sort is a proposal, not pinned.
  - **No new command ID, keybinding or palette entry.** History uses the existing Alt+← / Alt+→; the deep link uses the existing `view.showWorkloads`.
  - Focus order: filter bar -> chips -> copy button -> table header buttons (left to right) -> grid rows. A restored filter, a deep link or a collapse never steals focus (proposal).
- **Header button states (checklist 5):** default (neutral token text), hover (accent token text, as other header controls), focus-visible (token focus ring, >= 3:1), active/pressed (same as hover with pressed offset) ; **disabled: not applicable** - non-sortable headers are not buttons, and a sortable header is always actionable once the table renders.
- **Selection model:** unchanged (row keyed by `namespace/name`); a re-sort keeps the selected row selected (proposal; selection is by key).
- **Context menu:** none added.
- **Motion (checklist 7):** no motion is required; the state feedback is the `aria-sort` change, the indicator shape and the reordered rows. If a transition is added for the indicator (150-250 ms), `prefers-reduced-motion` shows the final direction immediately - it must not remove the indicator (no blanket zero-duration that hides state).

## 6. Accessibility

- Each sortable `<th>` has `aria-sort` (`ascending` / `descending` / `none`), the standard ARIA sortable-header pattern; the direction is announced from `aria-sort`, not from text inside the button.
- The header button's **accessible name is the column name only** (the frozen header text is unchanged and no `aria-label` is in the contract); `getAllByRole("columnheader")` text content stays `Status, Name, Namespace, Ready, Restarts, Node, IP, Age` (B37).
- The CSS indicator uses `content: ""` and a shape (border/mask) so the generated content adds nothing to the accessible name and no glyph is introduced (DECISIONS #36); it is decorative. Direction is distinguishable by shape (up vs down), not by colour alone, and the indicator is visible in high-contrast mode (proposal).
- Focus ring and the indicator use tokens only (eslint rule C1, no raw colours); contrast >= 4.5:1 for header text and >= 3:1 for the indicator and ring in k8x-dark and k8x-light (verified in EVD, deferred).
- The merged warning keeps `role="status"` and a labelled `Load anyway` button; `live-status` stays `aria-live="off"` (existing). Restored/deep-linked state changes do not move focus.

## 7. Untrusted content rendering

- Header labels are static strings authored in code; they carry no cluster text.
- Cluster text (pod names, namespaces, nodes, IPs, labels) is rendered as React text nodes only; no `dangerouslySetInnerHTML` (FORBIDDEN in tasks.md). Cell and warning text stays selectable/copyable; `user-select: none` is allowed only on chrome such as the header buttons (checklist 9). Masked/redacted values delivered by Rust stay masked (nothing in this change alters them).
- Deep-link `route` is untrusted input: schema + `routeToFilter` (all caps) before any state change; errors never echo the raw route, though they may name one offending namespace or `-L` element exactly as typed input does (feature.md §9 R10). Nothing about the route is logged.
- A stored tab route contains only `toRouteQuery(ast)`: a pasted `--token=...` value and `ignored` flags are never stored or re-shown (B16, B43, B46).
- Long or unbroken strings (checklist 1): this change adds no new cluster-text column; existing cells keep truncation with the full value in `title`. The filter text/chips with a long `-L`/route value are bounded by the existing input caps (8192 chars / 128 tokens).

## 8. Test & evidence mapping

UI acceptance tests (names `file › describe › it`; B-ids from `feature.md`):

| State / behaviour | Test | B |
|---|---|---|
| descending grammar, errors, no re-trim | `sort.desc.test.ts` › "parseSortPath — descending" › "one leading '-' before any accepted spelling means descending", "ascending specs never carry a desc key; malformed '-' forms are errors" | B1, B2 |
| descending order | `sort.desc.test.ts` › "sortRows — descending" › "name: reversed code-unit order", "age descending = newest first; unknown age stays last", "restarts descending keeps (namespace, name) ASCENDING for ties; null node last" | B3-B5 |
| header cycle | `sort.desc.test.ts` › "header sort cycle" › "every sortable column maps back to its canonical path", "none → asc → desc → none on one column; another column restarts ascending" | B6, B7 |
| chip + Copy refusal | `sort.desc.test.ts` › "grammar + Copy as kubectl" › "--sort-by=-<path> parses to a descending sort and its chip keeps the '-'", "Copy as kubectl refuses a descending sort (kubectl has none) and still prints ascending" | B8, B9 |
| route params | `route.labels.test.ts` › "route params — labels + descending sort" (5 tests); S1 `route.test.ts` › "empty filter encodes to an empty query; param order is fixed" | B10-B14 |
| canonical filter | `route.labels.test.ts` › "canonicalFilter" (2 tests) | B15, B16 |
| merged caps | `liveMulti.cap.test.ts` › "partLoad" (1), "merged caps count staged rows (security review Q9)" (5) | B17-B22 |
| collapse | `liveMulti.cap.test.ts` › "collapseMulti — count-only placeholders after a merged tooLarge" (4) | B23-B26 |
| per-tab route store | `shellStore.route.test.ts` › "shellReducer setRoute (CS-06b-2b)" (4), "shellReducer open with route (deep link)" (3) | B27-B33 |
| registry argument | `registry.route.test.ts` › "view.showWorkloads route argument" (2) | B34, B35 |
| header buttons + aria-sort | `PodsTable.sort.test.tsx` › "PodsTable header sort" (4) | B36-B39 |
| sort in the app | `App.sort.test.tsx` › "App — sort by header click (CS-06b-2b)" (4) | B40-B43 |
| per-tab history | `App.route.test.tsx` › "App — per-tab filter route + history (CS-06b-2b)" (3) | B44-B46 |
| deep link | `App.route.test.tsx` › "App — view.showWorkloads {route} deep link (CS-06b-2b)" (3) | B47-B49 |
| awaited closes | `App.subset.close.test.tsx` › "App — pending closes are awaited before a new run (security review LOW)" (2) | B50, B51 |
| collapse in the app | `App.subset.close.test.tsx` › "App — merged tooLarge keeps no rows (security review MEDIUM)" (1) | B52 |
| not covered by an acceptance test (review items) | reconnect re-apply, unmount close tracking, replay-path collapse, oversize route stored as `""`, route `ns` vs `namespace` arg, label/usage headers not sortable, audit args, App-level 50 000 cap | B53-B60 |

Evidence (DECISIONS #32 - GUI evidence deferred until the first demo; `docs/agent/04-evidence.md`):
- **EVD-cs-06b-2b-1** (GUI screenshot/video per state, light + dark: Restarts header asc -> desc with `aria-sort` and filter text `--sort-by=-...`; filter tab A, open tab B, Alt+← restores A's filter; `-n a,b` + Load anyway over the merged cap shows the frozen warning; keyboard-only pass over the header buttons) - status **`deferred (pre-demo)`**.
- **EVD-cs-06b-2b-2** - real logs of `just ui-check` and `BASE_REF=ace44f4 just guard` (no Rust file in the diff, so `just check` is optional).
Automatic gate logs (EVD-2) are the merge evidence now; the GUI screenshots are produced at the first demo.

## 9. Out of scope / open questions

Out of scope (feature.md §8): cs-06b-2c (resize/hide columns, autocomplete, named views, titlebar namespace picker, `labelKeys`), per-namespace Rust `max_rows`, any IPC/Rust/dependency change, `k8x://` registration, sorting label/usage/Status/Ready columns, history entries per filter change.

**Blocking: none.** All design.md rulings are RESOLVED (accepted by Claude; feature.md §9): D1 (UI-only merged cap counting staged rows; collapse to count-only placeholders with `subscriptionId: null`), D2 (`closingRef` awaited before a run), deviations 1-6, open-question defaults 1-5, and the spec-review MINOR (after stripping the leading `-` of `--sort-by` there is no re-trim; `sort.desc.test.ts` authoritative).

Self-check against the `[doc]` items of `docs/agent/ui-quality-checklist.md` (deviations; each non-blocking):
- **D1 (item 1, long strings):** no new cluster-text column; header text is a fixed string. Satisfied; no deviation.
- **D2 (items 2, 3, 4):** accent only for hover/focus/active and the sorted state; the header button reuses the existing header and button patterns (no new chip/badge style beyond the CSS indicator, justified as the standard sort affordance); no modal or popover. No deviation.
- **D3 (item 5, states):** header button lists default/hover/focus-visible/active; disabled is not applicable (non-sortable headers are not buttons). Satisfied.
- **D4 (item 11, glyph icons):** the sort indicator is a CSS shape, not a glyph. Pre-existing deviation, **not changed here**: `large-list-warning` (`App.tsx`, reused by the collapsed state) still starts with a text glyph, and the 2a `ns-failures` text uses a leading glyph; they belong to the `cs-ui-q1` clean-up (DECISIONS #36), not to 2b (tasks.md allows `App.tsx` only for the wiring listed). Disposition: accept, tracked by `cs-ui-q1`.
- **D5 (item 10, buttons name the action):** the header button's accessible name is the column name only, because the frozen header text is unchanged and no `aria-label` is in the contract; the direction/action is conveyed by `aria-sort` on the `<th>` (the standard ARIA sortable-header pattern). Disposition: accept.
- **D6 (item 7, motion):** no motion required; reduced-motion keeps the indicator and reordering (§5). Satisfied.
- **D7 (item 9, copyable text):** header labels/buttons are chrome (`user-select: none` allowed); all cell, chip-adjacent and warning text stays selectable. Satisfied.
- **D8 (item 6, loading/empty):** loading and empty states are unchanged; the empty state's next action is the existing 2a/CS-06 text. Not respecified here.
- **D9 (items 12-15, `[code/EVD]`):** contrast, zoom, scrollbar/selection theming and keyboard-only pass are Claude's code-review / EVD items; the keyboard-only header pass is in EVD-1 (deferred).

Not specified by the frozen contract (proposals only): exact Copy-refusal wording, the `sl` decode message, how the palette shows a failed deep link, whether the stored-route decode failure is surfaced (default: empty filter, silent), focus after a header click, the indicator's exact CSS and its `none` hover affordance.
