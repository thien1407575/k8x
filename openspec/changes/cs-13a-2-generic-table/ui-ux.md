# cs-13a-2-generic-table — UI/UX

Follows `docs/vi/design/ui-shell.md` (§2 layout, §3 activity/stale, §5.3 table standard, §6.3 keys, §7 state matrix, §9 untrusted content, §10 a11y, §20 CS-16a entry, **§21 this change**) and `docs/vi/design/ipc-contract.md` (**§22 this change**, §18 `resource_list_table`, §21 registry). Visual reference: `docs/vi/design/k8x-ui-demo.html` (shell/table styling only — the demo markup is **not** an a11y reference, `ui-shell.md` §10). Frozen contract = headers of `ui/src/lib/discovery/view.ts` + `ui/src/components/ResourceTable.tsx` (`design.md` §Frozen interfaces); behaviour IDs B1–B34 refer to `feature.md` §3. **No new IPC command, event, payload field, command ID or keybinding is introduced** (`ipc-contract.md` §22; `design.md` §App wiring #3).

## 1. Placement

- **Where:** body of a `resources` activity tab in the **main zone** (`ui-shell.md` §2.2, §21). The shell (titlebar, tab strip, sidebars, statusbar) is unchanged. Tab title: `Resources · <gvrKey>` (e.g. `Resources · apps/v1/deployments`) — `ui/src/lib/shell/activity.ts` › `activityTitle`, rendered by `components/shell/TabStrip.tsx` (asserted in `App.resources.test.tsx` › stale-tab test).
- **How the user gets there (existing CS-16a surface only — approved deviation R2, `feature.md` §9):**
  1. `Ctrl+Shift+P` (palette) → `:deploy` / `:<kind>` → Enter. `:` jumps resolve via `resolveResource`/`searchKinds` (CS-13a-1) and dispatch **`view.showResource { gvr }`** (`ui/src/lib/commands/registry.ts`, `when: "clusterConnected"`, `cliEquivalent: ":<kind>"`; `ui-shell.md` §20.4).
  2. `Ctrl+P` (quick open) → type a kind (`no` → Node) → Enter → same command (`ui-shell.md` §20.3; `App.resources.test.tsx` › Ctrl+P test).
- **Pinning:** the activity pins the window's `clusterId` and `namespace` (arg ?? live pods tab ns ?? `defaultNamespace`; `"*"` for cluster-scoped kinds) — `design.md` fact #1, `ui-shell.md` §3. Duplicate opens focus the existing tab (§3 dedupe rule, unchanged).
- **Wiring:** `App.tsx` › `renderTabBody`, one branch **after** the stale branch and **before** paused workloads: `if (activity.kind === "resources") return <ResourceTable key={activity.id} activity={activity} />;` (`design.md` §App wiring). A tab pinned to another cluster renders the shell `stale-tab` panel instead — no IPC (§3; state S23 below).
- **Keys:** view-local only (`/`, `r`, `Esc`, arrows, row-action keys → hint) with `handledBy: "view"` (`ui-shell.md` §6.3, §21.5). Global bindings are CS-16a's, unchanged. The generic grid does **not** set `tableFocus` (Q5 default): `?` from this grid lists the Global section only, and the global `workbench.refresh` binding does not fire here — `r` is handled by the view (`design.md` facts #7–8).

## 2. Mockup

Main state — populated, `apps/v1/deployments` pinned to `checkout` (fixture data: `ui/src/lib/discovery/fixtures.ts` › `MOCK_TABLES["apps/v1/deployments"]`). Only the tab body is new; regions are labelled with the component/testid used in code (`ResourceTable.tsx` header §Layout, frozen DOM order).

```
┌─ MAIN AREA · tab strip (shell, unchanged) ─────────────────────────────────────┐
│ ▦ Workloads │ Resources · apps/v1/deployments ✕ │ +                            │
├────────────────────────────────────────────────────────────────────────────────┤
│ ResourceTable  (resource-view, class resource-view)                            │
│                                                                                │
│  apps/v1/deployments   namespace: checkout   updated 0s ago   [Wide] [Refresh] │
│  └ resource-title      └ resource-scope      └ resource-      └ resource-wide  │
│                                              freshness        (aria-pressed)   │
│                                                               └ resource-refresh│
│  FilterBar (reused, ariaLabel="Filter deployments")                            │
│  ┌──────────────────────────────────────────────────────────────────────────┐  │
│  │ /  Filter — text · !text · /regex/ · restarts>3 · -l app=web · …         │  │
│  └──────────────────────────────────────────────────────────────────────────┘  │
│    └ filter-input (aria-label "Filter deployments"; NO copy-kubectl button)    │
│    (placeholder text is the frozen pods one — additive prop changes only the   │
│     aria-label: design.md §FilterBar, FilterBar.tsx)                           │
│                                                                                │
│  resource-scroll  (role="grid", aria-label="deployments", tabIndex=0,          │
│                    class resource-grid, aria-activedescendant when selected)   │
│  ┌──────────────┬───────┬────────────┬───────────┬─────┐                       │
│  │ Name         │ Ready │ Up-to-date │ Available │ Age │ ← <th> server cols,   │
│  ├──────────────┼───────┼────────────┼───────────┼─────┤   priority 0 only;    │
│  │ checkout-api │ 3/3   │ 3          │ 3         │ 12d │   title=description   │
│  │ payments     │ 1/2   │ 2          │ 1         │ 3h  │ ← resource-row        │
│  └──────────────┴───────┴────────────┴───────────┴─────┘   (virtualized,       │
│                                                             row height 30)     │
│  2 rows                                                                        │
│  └ resource-count                                                              │
└────────────────────────────────────────────────────────────────────────────────┘
```

Optional notices render between the grid and the count, in frozen DOM order: `resource-page-error` → `resource-truncated` / `resource-truncated-columns` → `resource-load-more` (+ button) → `resource-count` (`ResourceTable.tsx` header §Layout).

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/components/ResourceTable.tsx` (new) | `activity: Activity`; `listTable?: ListTableFn` (default `listResourceTable` → existing IPC **`resource_list_table`**, `ipc-contract.md` §18/§22.1); `discover?: DiscoverFn` (default `discoverResources` → existing IPC **`resource_discover`**, only from the error action, §22.2); `viewportHeight?: number` (600); `now?: () => number` (`Date.now`) | Render + sequence requests (≤ 1 in flight, generation tokens); all states/keys of §4–5. No events consumed (snapshot, no watch). |
| `ui/src/lib/discovery/view.ts` (new, pure) | none (no I/O) — model over `FilterAst` + `TableState` | `resourceTargetOf`, `planResourceFilter`, `listArgsOf`, `filterResourceRows`, `missingFilterColumns`, `sortResourceRows`, `loadReducer`/`initialLoad`/`wantsAutoPage`/`loadMoreGate`, `describeResourceError`, texts (`design.md` §view.ts, frozen) |
| `ui/src/components/FilterBar.tsx` (additive prop only) | `appliedText`, `onApply`, `onClear`, `serverError` (= single line of a `selector` error view), `inputRef`, **`ariaLabel?: string`** (default `"Filter pods"`); **no `kubectlTarget`** | `/` input, Enter-apply/Esc-clear, syntax error (`filter-error`), server error (`filter-server-error`), applied chips with `server`/`local` badges — all frozen CS-06/06b behaviour; only the input's `aria-label` becomes `Filter <resource>` (`design.md` §FilterBar) |
| `ui/src/App.tsx` (1 import + 1 branch) | activity from shell state | `renderTabBody` branch after stale, `key={activity.id}` (remount on refocus, Q6) — `design.md` §App wiring |
| Consumed frozen libs (no edits) | `lib/discovery/table.ts` (`startTable`/`appendTablePage`/`shouldAutoLoad`/`visibleColumns`/`showNamespaceColumn`/`rowKey`/`cellText`; caps 50 000 rows / 32 cols), `lib/discovery/kinds.ts` (`parseGvrKey`/`isBuiltInGroup`), `lib/filter/parse.ts` (`parseFilter`/`parseDuration`/`compileSafeRegex`), `lib/table/rowKeys.ts` (`rowMoveForKey`/`rowActionForKey`/`notAvailableHint`), `lib/api.ts` (adapters) | CS-13a-1 / CS-06 / CS-08a contracts (`tasks.md` §FORBIDDEN) |

Wire args (`ListTableArgs`, `ui/src/lib/api.ts`): `{clusterId, group, version, resource, namespace, allNamespaces, labelSelector, fieldSelector, limit: 500, continueToken}` — exactly the fields of `resource_list_table` (`ipc-contract.md` §22.1); later pages repeat the params with the previous `continueToken`.

## 4. States (each with wireframe)

Common header for all states below (frozen DOM order): `resource-title` (= gvrKey) always; `resource-scope` only once a table exists; `resource-freshness` = `""` before the first page, then `updated Xs ago` (1 s interval); `[Wide]` (`aria-pressed`) and `[Refresh]` buttons. Skeleton appears **immediately** while `phase === "loading"` and no table is kept — the frozen contract specifies no delay threshold (`ResourceTable.tsx` header §Layout). All strings are exact (frozen `view.ts` header §Text; tests cited per state; full mapping in §8).

**S1 — loading (first page pending).** Test: `ResourceTable.test.tsx` › "shows a loading skeleton until the first page arrives".

```
│ apps/v1/deployments                            [Wide] [Refresh] │
│ / [ Filter deployments… ]                                     │
│ resource-loading (aria-busy="true")                           │
│   ░░░░░░░░░░░░  ░░░░░  ░░░░░░░░░░  ░░░░░░░  ░░░░              │
│   ░░░░░░░░░░░░  ░░░░░  ░░░░░░░░░░  ░░░░░░░  ░░░░   skeleton   │
│   ░░░░░░░░░░░░  ░░░░░  ░░░░░░░░░░  ░░░░░░░  ░░░░   rows       │
│ (no scope / freshness / count yet)                            │
```

**S2 — populated (main state).** Wireframe in §2. Tests: "lists one page with server columns (priority 0), no discovery call, exact args"; `view.test.ts` › first-page reducer. Count `<loaded> rows` (exactly `1 row` for one row).

**S3 — Wide on (button OR `-o wide`).** Local-only, no request. Test: "Wide toggles priority > 0 columns (kubectl -o wide)".

```
│ apps/v1/deployments  namespace: checkout  updated 0s ago [Wide•] [Refresh] │
│ / [ Filter deployments… ]                                                  │
│ ┌──────────────┬───────┬────────────┬───────────┬─────┬────────────┬──────────────────────┐
│ │ Name         │ Ready │ Up-to-date │ Available │ Age │ Containers │ Images               │
│ │ checkout-api │ 3/3   │ 3          │ 3         │ 12d │ api        │ acme/checkout:2.14.1 │
│ │ payments     │ 1/2   │ 2          │ 1         │ 3h  │ app        │ acme/payments:0.9.0  │
│ └──────────────┴───────┴────────────┴───────────┴─────┴────────────┴──────────────────────┘
│ 2 rows          ([Wide•] = aria-pressed="true"; priority>0 columns added)                  │
```

**S4 — all namespaces (namespaced kind).** `Namespace` column FIRST; scope `all namespaces`. Test: "all namespaces: Namespace column first, scope label, allNamespaces arg".

```
│ apps/v1/deployments   all namespaces   updated 0s ago   [Wide] [Refresh] │
│ / [ Filter deployments… ]                                              │
│ ┌───────────┬──────────────┬───────┬────────────┬───────────┬─────┐     │
│ │ Namespace │ Name         │ Ready │ Up-to-date │ Available │ Age │     │
│ │ checkout  │ checkout-api │ 3/3   │ 3          │ 3         │ 12d │     │
│ │ checkout  │ payments     │ 1/2   │ 2          │ 1         │ 3h  │     │
│ └───────────┴──────────────┴───────┴────────────┴───────────┴─────┘     │
│ 2 rows                                                                 │
```

**S5 — cluster-scoped kind (e.g. `v1/nodes`).** Never a `Namespace` column; scope `cluster-scoped`. Tests: "cluster-scoped kinds never show a Namespace column"; `App.resources.test.tsx` › Ctrl+P test.

```
│ v1/nodes   cluster-scoped   updated 0s ago   [Wide] [Refresh]      │
│ / [ Filter nodes… ]                                              │
│ ┌──────────────┬────────┬───────────────┬─────┬──────────┐        │
│ │ Name         │ Status │ Roles         │ Age │ Version  │        │
│ │ node-eu-1a-1 │ Ready  │ control-plane │ 90d │ v1.33.12 │        │
│ │ node-eu-1a-2 │ Ready  │ <none>        │ 90d │ v1.33.12 │        │
│ └──────────────┴────────┴───────────────┴─────┴──────────┘        │
│ 2 rows   (fixture v1/nodes; Internal-IP is priority 1 → Wide only)│
```

**S6 — empty.** Exact text per scope (`emptyText`); no call-to-action button in the frozen contract (`ui-shell.md` §21.4). Tests: "empty list → the §7 empty state naming resource and namespace"; `view.test.ts` › emptyText.

```
│ apps/v1/deployments   namespace: checkout   updated 0s ago [Wide] [Refresh] │
│ / [ Filter deployments… ]                                                 │
│ resource-empty                                                            │
│   No deployments in namespace checkout                                    │
│ 0 rows                                                                    │
```
Variants: `No deployments in any namespace` (namespaced, all-ns) · `No nodes` (cluster-scoped).

**S7 — no match (local filter hides all rows).** Test: "`/` focuses the filter labelled for the resource; local terms filter without a request".

```
│ / [ zzz-nothing ]   ← applied filter chips (FilterBar, server/local badges) │
│ resource-no-match                                                         │
│   No rows match the filter                                                │
│ 0 of 2 rows                                                               │
```

**S8 — filter plan error (unsupported sort / numeric compare / CRD field selector).** Previous filter stays applied; 0 requests. Tests: "an unsupported plan is an error under the filter and makes no request"; `view.test.ts` › plan tests.

```
│ / [ --sort-by=.spec.nodeName ]                                            │
│ resource-filter-error (role="alert")                                      │
│   ⚠ --sort-by=.spec.nodeName is not supported for deployments — use       │
│     .metadata.name, .metadata.namespace or .metadata.creationTimestamp    │
│ (previous filter still applied; grid unchanged)                           │
```
Other exact messages: `restarts> is not supported for deployments — use :, = or !=` · `--field-selector on cert-manager.io resources supports only metadata.name and metadata.namespace`.

**S9 — filter syntax error (FilterBar, frozen CS-06).** Typo never clears the table; `aria-invalid` + `aria-describedby` on the input. Source: `FilterBar.tsx` header/contract (unchanged).

```
│ / [ status: ]                                                             │
│ filter-error (role="alert")                                               │
│   ⚠ <parse message> (col <N>)                                             │
│ (grid unchanged; onApply NOT called)                                      │
```

**S10 — missing-column note.** Condition matches nothing (even negated). Tests: "a column the table does not have is called out"; `view.test.ts` › missing columns.

```
│ / [ node:worker-2 ]                                                       │
│ resource-filter-note (role="status")                                      │
│   ⓘ No column named node in this table — that condition matches nothing   │
│ (grid shows 0 matching rows; multiple names: "No column named node, ip …")│
```

**S11 — server-rejected selector (400/BadRequest).** Shown under the input AND as the error panel (no action button). Tests: "a server-rejected selector shows under the filter"; `view.test.ts` › selector mapping.

```
│ / [ -l app=web ]                                                          │
│ filter-server-error (role="alert")                                        │
│   ⚠ BadRequest — check the label selector syntax                          │
│ resource-error (role="alert")                                             │
│   The server rejected the filter                                          │
│   BadRequest — check the label selector syntax                            │
│   (no action button)                                                      │
```

**S12 — error: forbidden (403).** Tests: "403 names the verb/resource and the hint; Retry reloads"; spec scenario "Forbidden".

```
│ resource-error (role="alert")                                             │
│   Forbidden — cannot list deployments                                     │
│   Kubernetes API error 403 · Forbidden                                    │
│   RBAC: you cannot list deployments          ← server hint, verbatim      │
│   [Retry]  (resource-retry)                                               │
```

**S13 — error: resource type not found.** Tests: "resource type not found → Refresh resource list calls discover(id, true) once, then retries".

```
│ resource-error (role="alert")                                             │
│   Resource type apps/v1/deployments not found                             │
│   refresh the resource list                  ← server hint                │
│   [Refresh resource list]  (resource-refresh-discovery)                   │
│   → discover(clusterId, true) ONCE, then one new first page               │
```

**S14 — error: not connected.** No action (reconnect is the shell's banner/ContextPicker flow, `ui-shell.md` §4.2). Test: `view.test.ts` › notFound mapping.

```
│ resource-error (role="alert")                                             │
│   Cluster not connected                                                   │
│   cluster `x` is not connected                                            │
│   (no action button)                                                      │
```

**S15 — error: auth.** Test: `view.test.ts` › auth mapping.

```
│ resource-error (role="alert")                                             │
│   Authentication failed                                                   │
│   token expired                                                           │
│   Refresh your kubeconfig credentials (token/exec plugin), then try again.│
│   [Retry]                                                                 │
```

**S16 — error: other k8s / invalid / config / cancelled.** Test: `view.test.ts` › other-k8s + invalid mappings.

```
│ resource-error (role="alert")                                             │
│   Cannot list deployments                                                 │
│   Kubernetes API error 500 · http 500                                     │
│   h                                            ← hint                     │
│   [Retry]                                                                 │
```
`invalid`/`config`/`cancelled`: same title, line = the IpcError `message` (e.g. `labelSelector: bad`), **no** button.

**S17 — error: non-IpcError (never leaks the message).** Tests: "a non-IpcError failure never shows its message" (`SECRET-BODY`); `view.test.ts` › Error mapping.

```
│ resource-error (role="alert")                                             │
│   Cannot list deployments                                                 │
│   request failed                                                          │
│   [Retry]                                                                 │
```

**S18 — later-page error (410): rows kept + Reload.** Tests: "410 on a later page keeps the rows and offers Reload (new first page)"; spec scenario "Continue token expired".

```
│ ┌──────────────┬───────┬─────────────────────────┐                        │
│ │ Name         │ Ready │ …  (500 loaded rows stay)│                       │
│ │ r-0          │ 1/1   │ …                        │                       │
│ └──────────────┴───────┴─────────────────────────┘                        │
│ resource-page-error (role="alert")                                        │
│   The list changed while loading more rows                                │
│   reload the table                             ← hint                     │
│   [Reload]  (resource-reload → new first page, continueToken null)        │
│ 500 rows        (paging blocked until Reload)                             │
```

**S19 — truncated rows / columns.** Test: "truncated rows / columns are announced". Cap 50 000 rows (`table.ts`); > 32 columns dropped server-side.

```
│ (grid)                                                                    │
│ resource-truncated (role="status")                                        │
│   List truncated — showing the first 3 rows                               │
│ resource-truncated-columns (role="status")                                │
│   Some columns were dropped (more than 32)                                │
│ 3 rows                                                                    │
```

**S20 — load-more gate (> 2 000 rows).** One page per click; virtualized DOM. Tests: "auto-pages to 2 000 rows, then offers Load more (one page per click); DOM stays virtualized"; `view.test.ts` › UXR-10 gate + loadMoreText.

```
│ (grid — only the visible window of rows is in the DOM, < 100 <tr>)        │
│ resource-load-more (role="status")                                        │
│   Showing 2000 rows — about 500 more        [Load more]                   │
│                                             └ resource-load-more-button   │
│ 2000 rows                                                                 │
```
`remainingItemCount` null → `Showing 2500 rows — more available`. After the last page the gate disappears.

**S21 — row selected + action key hint (no generic row actions, Q1).** Test: "click selects, arrows move, action keys explain they are not available yet".

```
│ │ r-1 │ 1/1 │ … │  ← aria-selected="true"; grid aria-activedescendant=r-1 │
│ resource-row-hint (role="status")                                         │
│   Describe (d) is not available yet                                       │
│ (cleared by the next handled key or after ROW_HINT_MS = 4 s)              │
```
All six: `Inspector (Enter)` · `Describe (d)` · `Logs (l)` · `Shell (s)` · `YAML (y)` · `Port forward (Shift+F)` + ` is not available yet` (`rowKeys.ts`).

**S22 — invalid target.** Zero requests. Tests: "an invalid target renders an alert and makes zero requests"; `view.test.ts` › target rejection.

```
│ resource-invalid (role="alert")                                           │
│   Invalid resource type                                                   │
│ (nothing else; no request is ever sent)                                   │
```

**S23 — stale tab (shell-level, not ResourceTable).** The `resources` branch is after the stale branch; no IPC. Test: `App.resources.test.tsx` › "after a window context switch the resources tab is stale and never refetches"; `ui-shell.md` §3/§7.

```
│ stale-tab (rendered by App, shell contract)                               │
│   stale — pinned prod-eu-west ≠ window kind-k8x-test                      │
│   [shell actions: switch window back to the pinned context / close — §3]  │
│ (no resource-view in the DOM; no table request)                           │
```

**S24 — refreshing (Refresh / `r`, rows kept).** No skeleton; freshness keeps the old timestamp until the new first page. Tests: "`r` refreshes and keeps rows on screen while reloading"; `view.test.ts` › keep:true.

```
│ apps/v1/deployments  namespace: checkout  updated 12s ago [Wide] [Refresh] │
│ (current rows stay visible while the new first page is in flight)         │
│ ┌──────────────┬───────┬─────────────────────────┐                        │
│ │ r-0          │ 1/1   │ …                        │                       │
│ └──────────────┴───────┴─────────────────────────┘                        │
│ 2 rows      (late pages of the previous generation are dropped)           │
```

## 5. Interaction

**Mouse**
- Click a row → selects it (single selection) and focuses the grid (`resource-scroll`). Click `[Wide]` toggles wide columns (`aria-pressed`); `[Refresh]` reloads keeping rows; `[Load more]` loads one page; error actions `[Retry]` / `[Reload]` / `[Refresh resource list]` as in §4. FilterBar input: click to type, Enter to apply, Esc to clear (frozen).
- No row double-click action, no context menu on rows — the frozen contract defines none (row actions are unavailable, Q1). Tab context menu is the shell's, unchanged (`ui-shell.md` §3).

**Keyboard — view-local** (`ResourceTable.tsx` header §Keys; `ui-shell.md` §6.3 `handledBy: "view"`, §21.5). Root handler ignores events targeting `<input>`/`<textarea>`/`<select>` and events with Ctrl/Meta/Alt:
| Key | Where | Effect |
|---|---|---|
| `/` | view root | focus the filter input (preventDefault) |
| `r` | view root (not in an input) | Refresh — `start {keep:true}`, rows stay |
| `ArrowUp/Down`, `PageUp/Down`, `Home`, `End` | grid only | move selection (`rowMoveForKey`; Shift ignored, Ctrl/Meta/Alt → nothing) + scroll into view |
| `Esc` | grid only | clear the applied filter (as FilterBar's Esc) |
| `Enter`, `d`, `l`, `s`, `y`, `Shift+F` | grid only, row selected | **no action** — `resource-row-hint` = `notAvailableHint(action)` (Q1) |

**Keyboard — global (unchanged, CS-16a registry IDs):** `Ctrl+Shift+P` `workbench.showPalette`, `Ctrl+P` `workbench.quickOpen`, `?` `workbench.showKeybindings` (from this grid: **Global section only** — `focusFacts` frozen, Q5), `Alt+←/→` `workbench.navigateBack/Forward`, `Ctrl+Shift+K`/`Ctrl+Shift+N` context/ns switchers, `Ctrl+J` panel, etc. (`ui-shell.md` §20.3). `workbench.refresh` (palette) is **unchanged**: `unavailable "no live pods view"` when no live pods tab exists (Q7; `registry.test.ts`); the generic table refreshes via view-local `r`. No binding is added or modified by this change.

**Focus order:** DOM order — header buttons (`Wide`, `Refresh`) → filter input → grid (`tabIndex=0`, one tab stop; inner navigation via `aria-activedescendant`) → notice action buttons when present. `/` jumps straight to the filter; row click returns focus to the grid.

**Selection model:** single row, keyed by `rowKey` (`uid`, else `<ns>/<name>` — `table.ts`), reconciled when rows change (`reconcileSelection`); `aria-selected="true"` only on the selected row; id `resource-row-<index in displayed rows>`.

**Filter chips:** FilterBar renders the applied filter as chips with `server`/`local` badges (frozen CS-06/06b; `filterChips(appliedText)`), transparency of push-down vs local per `ui-shell.md` §5.3. No "Copy as kubectl" button on the generic table (no `kubectlTarget`; `toKubectl` is pods-only — `design.md` fact #4).

## 6. Accessibility

- **Roles/labels (frozen test contract):** grid `role="grid"` + `aria-label="<resource>"` + `aria-activedescendant`; rows `aria-selected`; header cells `<th>` with `title` = column description; `resource-loading` `aria-busy="true"`; `resource-wide` `aria-pressed`; filter input `aria-label="Filter <resource>"` (additive prop; default `"Filter pods"` keeps old tests green), `aria-invalid`/`aria-describedby` on syntax error (FilterBar frozen); alerts (`role="alert"`): `resource-invalid`, `resource-error`, `resource-filter-error`, `resource-page-error`, `filter-error`, `filter-server-error`; live status (`role="status"`): `resource-filter-note`, `resource-truncated`, `resource-truncated-columns`, `resource-load-more`, `resource-row-hint`.
- **Keyboard-only:** every action reachable by keyboard (100% — `tasks.md` §Constraints, `ui-shell.md` §10); focus ring from design tokens (C1); no keyboard trap; overlays keep CS-16a behaviour.
- **No colour-only status:** all states carry explicit text (titles/lines/notices); error vs status distinguished by role + wording, not colour alone (`ui-shell.md` §10 D3).
- **Themes/contrast:** colours only via tokens (`index.css`, eslint C1 — no hex); both built-in themes `k8x-dark` (default) and `k8x-light` (`ui-shell.md` §8); axe-core in CI, WCAG 2.2 AA target (§10). Density: row height 30 (compact, §5.3/§8).
- **Screen readers:** error panels announce via `role="alert"`; paging/truncation/hint updates via `role="status"`; freshness is plain text (`updated Xs ago`).

## 7. Untrusted content rendering

- Every cluster-sourced string — column names, descriptions, cells, object names, namespaces, error `reason`/`hint`/`message` — renders as **text only**; `dangerouslySetInnerHTML` is banned (ESLint) and no remote images load (CSP `img-src 'self' data: blob:`) — `ui-shell.md` §9.1–2; hostile tests at component + App level (S2/S6 data path, `EVIL = '<img src=x onerror="alert(1)">'`).
- Rust already sanitizes + caps Table strings (CS-13a-1/H1); the UI never re-interprets them. Null cells render kubectl's `<none>` (`cellText`, `table.ts`).
- Errors: IpcError strings shown verbatim **because** Rust sanitized them (CS-H1); any non-IpcError shows only `request failed` — `Error.message` is never read (test `SECRET-BODY`). No `console.*`, no logging of rows/selectors/continue tokens (`tasks.md` §Constraints).
- Secrets: only printer-column cells are fetched (Table API); full objects/Secret data are never read here — generic describe/YAML is out of scope (Zone B follow-up, UXR-21 masking would apply there; `ipc-contract.md` §22.4).
- Hostile `target` strings are validated by `parseGvrKey` before any request (S22); content from the cluster is DATA, never instructions (`docs/agent/00-rules.md`).

## 8. Test & evidence mapping

Acceptance tests (committed `e7eb0fe`, READ-ONLY): `ui/src/lib/discovery/view.test.ts` (25), `ui/src/components/ResourceTable.test.tsx` (26), `ui/src/App.resources.test.tsx` (4). Full B-item mapping: `feature.md` §3.

| State (§4) | Acceptance test(s) |
|---|---|
| S1 loading | RT › "shows a loading skeleton until the first page arrives" |
| S2 populated | RT › "lists one page with server columns (priority 0), no discovery call, exact args"; view › listArgsOf / first-page reducer / empty-plan pin |
| S3 wide | RT › "Wide toggles priority > 0 columns (kubectl -o wide)"; view › "-n / -A override the pin; … -o wide …" |
| S4 all namespaces | RT › "all namespaces: Namespace column first, scope label, allNamespaces arg"; view › scopeLabel |
| S5 cluster-scoped | RT › "cluster-scoped kinds never show a Namespace column"; App › Ctrl+P test |
| S6 empty | RT › "empty list → the §7 empty state naming resource and namespace"; view › emptyText |
| S7 no-match | RT › "`/` focuses the filter labelled for the resource; local terms filter without a request" |
| S8 plan error | RT › "an unsupported plan is an error under the filter and makes no request"; view › sort/compare/CRD-field-selector plan tests |
| S9 syntax error | FilterBar frozen tests (unchanged) — `FilterBar.test.tsx` |
| S10 missing column | RT › "a column the table does not have is called out"; view › absent-column test |
| S11 selector 400 | RT › "a server-rejected selector shows under the filter"; view › selector mapping |
| S12 forbidden | RT › "403 names the verb/resource and the hint; Retry reloads"; view › forbidden mapping |
| S13 gvrNotFound | RT › "resource type not found → Refresh resource list calls discover(id, true) once, then retries"; view › gvrNotFound mapping |
| S14–S17 other errors | view › "describeResourceError maps every IpcError kind and never reads Error.message"; RT › "a non-IpcError failure never shows its message" |
| S18 page error 410 | RT › "410 on a later page keeps the rows and offers Reload (new first page)"; view › next-page failure |
| S19 truncated | RT › "truncated rows / columns are announced" |
| S20 load-more | RT › "auto-pages to 2 000 rows, then offers Load more (one page per click); DOM stays virtualized" + "keeps at most one request in flight"; view › UXR-10 gate / loadMoreText |
| S21 row hint | RT › "click selects, arrows move, action keys explain they are not available yet" |
| S22 invalid target | RT › "an invalid target renders an alert and makes zero requests"; view › target tests |
| S23 stale | App › "after a window context switch the resources tab is stale and never refetches" |
| S24 refreshing | RT › "`r` refreshes and keeps rows on screen while reloading" + "Refresh during auto-paging drops the late page of the old generation"; view › generation/keep tests |
| keys / filter / freshness | RT › "`r` typed in the filter input does not refresh", "Escape on the grid clears an applied filter", "freshness follows the injected clock"; view › local filter/sort/texts |
| untrusted text | RT › "renders hostile column names, cells and names as text only"; App › "hostile cluster text renders as text only" |
| remount on refocus (B33) | no new test — **EVD-cs-13a-2-2** (manual, deferred) |

(RT = `ResourceTable.test.tsx`, view = `view.test.ts`, App = `App.resources.test.tsx`.)

**Evidence** (`design.md` §Evidence plan; DECISIONS #32):
- **EVD-cs-13a-2-1** (automatic log, mandatory): `just ui-check` + `BASE_REF=f60a1de just guard` (zoneA = 0, test-integrity OK) + `just check` (Rust unchanged, must stay green); all 55 new + 795 old UI tests green **without modifying any test** (`tasks.md` §Verification/DoD).
- **EVD-cs-13a-2-2** (GUI, **`deferred (pre-demo)`** — DECISIONS #32): on the kind test cluster — `:deploy`; `Ctrl+P` → a CRD (e.g. `certificates`) showing its `additionalPrinterColumns`; `-A` + Load more with > 2 000 objects; 403 with a narrow-RBAC user; `Wide`. Screenshots per state above in **light + dark** themes are captured together with this evidence before the demo / before any PR to `main` (no GUI evidence is produced in this docs-only gate step).

## 9. Out of scope / open questions

- Out of scope: exactly `feature.md` §8 (no generic row actions / live watch / header sort / typed numeric sort / Copy-as-kubectl / `tableFocus` + cheat-sheet Table section / persisted views / go-to object / `selectableFields` / per-tab cache / `workbench.refresh` wiring / any new entry, command, keybinding, IPC, Rust or dependency).
- Open questions: **none unresolved.** The two plan deviations (R1 — CRD field selectors limited to `metadata.name`/`metadata.namespace`; R2 — temporary entry dropped in favour of the existing CS-16a palette) are **RESOLVED, Claude-approved**, and Q1–Q7 follow the `design.md` defaults — recorded in `feature.md` §9. The frozen `FilterBar` placeholder keeps its pods wording by explicit design decision (additive `ariaLabel` prop only — `design.md` §FilterBar); it is not a conflict.
