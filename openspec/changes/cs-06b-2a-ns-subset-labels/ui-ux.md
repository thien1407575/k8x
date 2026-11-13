# cs-06b-2a-ns-subset-labels — UI/UX

Follows `docs/vi/design/ui-shell.md` §24 (this change) and `docs/vi/design/ipc-contract.md` §25. No IPC command, event or payload field is invented: the only additions are `includeLabels` on `resource_watch_pods` and `labels?` on pod upserts (design.md §Frozen interfaces). Statements marked **(proposal)** are the designer's layout suggestions where the frozen contract is silent; acceptance tests do not pin them (feature.md §9 A1).

## 1. Placement

- Surface: the existing **pods view** (live tab in the main zone, CS-06) and its **filter bar** (CS-06b-1). No new activity, view, tab type or panel; `shellStore` and the activity enum are untouched.
- How the user gets there: connect a context, open the Pods view, focus the filter bar (existing keybinding / click), type the new grammar, Enter. Examples: `-n web,api,jobs`, `-L app,tier`, `--show-labels`, `-n web,api --show-labels`, or paste `kubectl get pods -n web,api -L app`.
- New command IDs / default keybindings: **none**. Existing filter-bar commands and "Copy as kubectl" are reused.
- The titlebar multi-select namespace picker is CS-06b-2b; in 2a the subset is CLI-first (ui-shell.md §24.1).

## 2. Mockup

All wireframes are ASCII. Component names are the ones used in code (`App` pods view, `FilterBar`, `PodsUsageTable` -> `PodsTable`). Mockups are layout intent; exact pixel layout follows the existing pods view.

### 2.1 Main state - subset live, merged (`-n web,api,jobs`)

```
+--------------------------------------------------------------------------+
| [pods-scope] Pods · namespaces: web, api, jobs   [live-status] ● Live ·  |
|                                                   updated 3s ago         |
+--------------------------------------------------------------------------+
| FilterBar:  [-n web,api,jobs  x] chip(server)  [ nginx ] chip(local)     |
|             input: ____________________________   [Copy as kubectl]      |
|             [copy-kubectl-status]                                        |
+--------------------------------------------------------------------------+
| PodsTable (virtualized, sorted by namespace, name)                       |
| Status | Name        | Namespace | Ready | Restarts | Node | IP  | Age   |
| ------ + ----------- + --------- + ----- + -------- + ---- + --- + ----- |
|   ●    | api-7d9-x1  | api       | 1/1   | 0        | n1   | ... | 3h    |
|   ●    | jobs-run-4  | jobs      | 0/1   | 2        | n2   | ... | 12m   |
|   ●    | web-5f6-ab  | web       | 1/1   | 0        | n1   | ... | 2d    |
+--------------------------------------------------------------------------+
```

- `Namespace` column is present for a subset (after `Name`, same as the `-A` view). Usage columns (CS-17) are **not** shown in subset mode (feature.md B54).
- Rows are the de-duplicated union of the committed rows of every non-failed namespace.

### 2.2 Subset syncing (no namespace synced yet)

```
| [pods-scope] Pods · namespaces: web, api   [live-status] ◌ Syncing…      |
| FilterBar: [-n web,api x]                                                |
| TableSkeleton (existing)                                                 |
```

On a re-apply on the same cluster, rows of retained namespaces stay visible with the existing stale styling (opacity 60%) until their own resync completes (feature.md B23).

### 2.3 Partial failure - one namespace forbidden (`ns-failures`)

```
| [pods-scope] Pods · namespaces: web, jobs, api    ● Live · updated 1s ago|
| FilterBar: [-n web,jobs,api x]                                           |
+--------------------------------------------------------------------------+
| [ns-failures] role="status"   (proposal: directly above the table)       |
|  ✕ jobs: check RBAC: your user needs `watch` on `pods` in `jobs`         |
+--------------------------------------------------------------------------+
| PodsTable: rows of web and api only (jobs rows removed)                  |
```

- One line per failed namespace: `<namespace>: <sanitized hint>`. Text only. Status stays `Live`; `filter-server-error` is **not** shown.
- A synchronous rejection (per-cluster cap) renders the same way with the message, e.g. `jobs: too many live subscriptions for this cluster (max 8)`; the whole-view `error-state` is not shown (feature.md B15).

### 2.4 All namespaces failed

```
| [pods-scope] Pods · namespaces: web, jobs        [live-status] ✕ Failed  |
| FilterBar: [-n web,jobs x]   filter-server-error: <first failure hint>   |
| Existing failed view (describeViewError + Retry + focus picker)          |
```

Identical to a single failed watch (first part's error). `ns-failures` is not shown in this state (it appears only when not every namespace failed, design.md §App wiring 6).

### 2.5 Too large over the merged set (UXR-10)

```
| [pods-scope] Pods · namespaces: web, api                                 |
| FilterBar: [-n web,api x]                                                |
| +----------------------------------------------------------------------+ |
| | [large-list-warning] role="status"                                   | |
| | ⚠ Too many pods — this scope has 2001 pods, above the safe limit     | |
| | of 2000.                                                             | |
| | Narrow it with -n <namespace>, -l <label-selector> or                | |
| | --field-selector … , or load everything (may be slow).               | |
| |                                              [ Load anyway ]         | |
| +----------------------------------------------------------------------+ |
```

Every subset watch is closed while this is shown. `Load anyway` reopens **every** namespace with `allowLarge: true`, in input order (none are open at that point). After "Load anyway" the merged ceiling is 50 000 rows; beyond it the same warning shows `limit 50000` (feature.md A2).

### 2.6 Label columns - `-L app,tier --show-labels` (single namespace or subset)

```
| FilterBar: [-L app,tier] chip(local)  [--show-labels] chip(local)        |
+--------------------------------------------------------------------------+
| PodsTable                                                                |
| Status | Name       | Ready | ... | Age | app      | tier | Labels      |
|        |            |       |     |     | (title:  | (t:  |             |
|        |            |       |     |     | label app| label|             |
|        |            |       |     |     |          | tier)|             |
| ------ + ---------- + ----- + --- + --- + -------- + ---- + ----------- |
|   ●    | web-5f6-ab | 1/1   | ... | 2d  | checkout | web  | app=checkout|
|        |            |       |     |     |          |      | ,tier=web   |
|   ●    | bare-1     | 1/1   | ... | 1h  |          |      | <none>      |
|   ◌    | new-2      | 0/1   | ... | 3s  | —        | —    | —           |
|   ●    | big-3      | 1/1   | ... | 1d  | x        | y    | a=1,b=2,…   |
|                              ... ... | Actions (CS-15) last column       |
+--------------------------------------------------------------------------+
```

- Column order: frozen columns, `Age`, one column per `-L` key (input order, header text = key as typed, header `title` = `label <key>`), then `Labels` (`--show-labels`), then the CS-15 `Actions` column.
- Cell markers: `—` labels not (yet) known for the row (e.g. just after the resubscribe, before the pod's upsert with labels arrives); empty cell: labels known but the key is absent; `<none>`: `Labels` of a pod with no labels; trailing `,…`: Rust dropped labels (count/byte cap); redacted values appear as `***REDACTED***`.
- Label cells truncate visually like other cells; the full text is in `title`.

### 2.7 Copy as kubectl with a subset (refused)

```
| FilterBar: [-n web,api x]   [Copy as kubectl]                            |
|   [copy-kubectl-status] ✕ <refusal naming "namespace", never "-A">       |
```

Nothing is written to the clipboard. Exact wording is not specified by the frozen contract; it must contain `namespace` and must not contain `-A`. Existing refusal messages follow `cannot build a kubectl command — <reason>`; the new one should follow the same pattern (proposal).

### 2.8 Filter errors (inline, existing `filter-error` surface of `FilterBar`)

```
| FilterBar: [-n a,b,c,d,e,f,g_____]                                       |
|   ✕ <error containing "6">          (no watch change)                    |
| FilterBar: [-n web,,api]   ✕ <error containing "empty">                  |
| FilterBar: [-L app,,tier]  ✕ <error containing "empty" / "-L">          |
```

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `lib/filter/parse.ts` | filter text -> `FilterAst` (`scope.kind: "namespaces"`, `labelColumns?`, `showLabels?`); `needsLabels(ast)`, `scopeNamespaces(scope)` | Grammar, caps (6 namespaces, 10 keys), chips |
| `lib/filter/kubectl.ts` | `FilterAst` + target | Refuse subset; emit `-L` / `--show-labels` after `-o wide` |
| `lib/filter/route.ts` (doc only) | route query | `ns=a,b,c` subset decoded through the same checks |
| `lib/api.ts` `watchPods` | `WatchPodsArgs.includeLabels?` -> `resource_watch_pods` request `includeLabels`; event `watch-batch` | Opt-in labels transport; mock labels only when asked |
| `lib/liveStore.ts` | pod `upsert` delta `labels?` | Additive `PodEntry.labels?` (absent when not delivered) |
| `lib/liveMulti.ts` | `subscribeMulti`, `applyMultiBatch`, `multiView` over N CS-06 `LiveState`s | Per-namespace parts, merge + dedupe, failure isolation, merged UXR-10 aggregate |
| `lib/table/labels.ts` | `PodLabels` | `labelValue`, `labelsText`, `labelIndex`, markers |
| `components/PodsTable.tsx` | prop `labels?: PodsLabelColumns { keys, showAll, index }` | Render `-L` and `Labels` columns (text + `title` only); frozen columns/test ids unchanged |
| `App.tsx` (pods view) | `appliedAst`; N `watchPods` subscriptions; `onBatch` | Serialized N-watch open/close, multi reducer, `pods-scope` label, `Namespace` column, `ns-failures`, label props, `usageArgs = null` for subsets, `liveRef` = merged view |
| `components/FilterBar.tsx` | unchanged (FORBIDDEN to edit) | Renders chips/errors/copy status from the AST and builder messages |

Test ids: `ns-failures`, `pod-label-<pod name>-<key>`, `pod-labels-<pod name>`; existing: `pods-scope`, `live-status`, `large-list-warning`, `load-anyway`, `filter-server-error`, `error-state`, `copy-kubectl`, `copy-kubectl-status`.

## 4. States

- **loading:** subset syncing = `TableSkeleton` / `Syncing…` (no new delay; CS-06 rules). Per-namespace progress is not shown separately. Label columns while loading: cells show `—`.
- **empty:** unchanged pods-view empty state; a subset where every namespace synced with 0 pods shows it (no subset-specific text; not specified by the frozen contract).
- **populated:** columns as in §2.1/§2.6; rows sorted by namespace then name (existing `rowsOf` order); duplicates by `uid` collapsed (first namespace in input order wins); `-L`/`Labels` cells truncated visually, full text in `title`; ages/numbers as CS-06.
- **error:**
  - per namespace (partial): `ns-failures` line `<namespace>: <hint>` where hint = `hint` (k8s), `path: message` (config) or `message` (invalid/other); retry = re-apply the filter or the existing refresh path (no per-namespace retry button; not specified by the frozen contract).
  - all failed: existing failed view with the first failure; its Retry (`retry`) re-runs the whole subset.
  - filter parse errors (cap `6`, `empty`, invalid element, `-L`/`10`): inline in the filter bar, no watch change.
- **disconnected / reconnecting:** aggregate `Reconnecting… (retry N)` (max attempt over non-failed parts); rows stay with stale styling. Context switch / unmount closes every subset subscription.
- **permission denied:** a namespace with 403 is the partial-failure case; the RBAC hint comes from Rust. A user with RBAC only in `web` and `api` can still run `-n web,api,secret-ns` and see two namespaces plus a notice for the third.
- **long data:** merged threshold 2000 (`large-list-warning`, all watches closed); "Load anyway" up to 50 000 merged rows; the table itself is virtualized as in CS-06. Label cells add no rows; per pod <= 32 labels / 4 KiB.
- **context switched:** `subscribeMulti` keeps nothing from another cluster.
- **mock mode (`pnpm -C ui dev`):** fixtures ignore scope; each namespace returns the same pods, de-duplicated by `uid`; `-L app` shows `app` = pod name minus its last two `-` segments (feature.md A5).

## 5. Interaction

- Mouse/keyboard: only the existing filter-bar interactions - type, Enter applies, Esc clears/cancels, chips remove their term, `Copy as kubectl` button, `Load anyway` button, table row selection / open inspector / logs. **No new commands or shortcuts.**
- All actions reachable by keyboard: the filter input (focus via existing command), the `Copy as kubectl` and `Load anyway` buttons are native `<button>`s in tab order.
- Focus order (unchanged): filter bar -> chips -> copy button -> `ns-failures` (not focusable, `role="status"`) -> table. A notice appearing never steals focus.
- Applying a subset or `-L` does not move focus; the live region announces via `role="status"` elements.
- Selection model: unchanged (row keyed by `namespace/name`; in a subset the same pod name in two namespaces is two rows).
- Context menu / row actions (CS-15 `Actions` column): unchanged, still the last column after label columns.
- Resubscribe rules the user can observe: toggling `-L`/`--show-labels` on or off causes one brief resync; changing which keys while labels remain needed does not.

## 6. Accessibility

- `ns-failures` is `role="status"`; each failed namespace is plain text (`<namespace>: <hint>`); the leading `✕` glyph is `aria-hidden` and the failure is conveyed by text, not colour alone (proposal).
- `large-list-warning` keeps its existing `role="status"`; `Load anyway` is a labelled button.
- Label column headers are `columnheader`s whose accessible name is the key as typed (`getByRole("columnheader", { name: "app" })`); `title="label <key>"` adds context; the `Labels` header text is `Labels`.
- Missing/empty/none markers: `—` (labels not yet known), empty (key absent), `<none>`; the cell `title` equals the cell text, so screen-reader users get the same string; no colour-only meaning.
- Focus visibility, contrast and light/dark themes use existing design tokens only (eslint rule C1: no raw colours); notice text uses the existing `text-err` / `text-warn` / `text-muted` token classes (proposal).
- `live-status` keeps `aria-live="off"` (existing); status text and glyph as CS-06.

## 7. Untrusted content rendering

- Everything cluster-sourced here is untrusted text: pod names/namespaces, label keys and values, API error hints. All render as **React text nodes** only; `dangerouslySetInnerHTML` is forbidden (tasks.md FORBIDDEN). Proven by `PodsTable.labels.test.tsx` (an `<img src=x onerror=alert(1)>` label value shows as text, no `img` element, `title` equals the text).
- The namespace list in the filter bar is user input, re-validated per element (RFC 1123, <= 6, no empty) and again in Rust; error messages echo only the offending element name already typed by the user.
- Label values are sanitized and capped in Rust before reaching the UI (bidi/control -> U+FFFD, 32 labels, key 317 / value 63 chars, 4 KiB per pod, `truncated` flag shown as `…`); values of secret-looking keys arrive as `***REDACTED***` and are shown as delivered. The UI never logs labels or namespace lists (`console.*` forbidden for them).
- Cell truncation is visual only (CSS); the `title` carries the delivered text, never raw markup.
- `ns-failures` text is `<namespace>: <hint>` from `sanitizedHint`; never a response body.
- "Copy as kubectl" quotes `-L` keys like every emitted value and refuses control characters; a subset is refused so no misleading command reaches a shell.

## 8. Test & evidence mapping

Rust (R1-R3) and UI tests per state/behaviour (names `file › describe › it`; B-ids refer to `feature.md` §3).

| State / behaviour | Test | B |
|---|---|---|
| subset opens N watches in order, after closing the old one; scope label; `Namespace` column; Live | `App.subset.test.tsx` › "App - namespace subset (UXR-12)" › "opens one watch per namespace, in order, only after the previous watch is closed" | B13 |
| partial failure (403) | `App.subset.test.tsx` › "a 403 in one namespace is isolated: the others keep their rows and stay live"; `liveMulti.test.ts` › "a 403 in one namespace never breaks the others" | B14 |
| partial failure (sync cap rejection) | `App.subset.test.tsx` › "a synchronous rejection (per-cluster cap) is isolated the same way"; `liveMulti.test.ts` › "a namespace whose watch was rejected synchronously (cap) is a failed part" | B15 |
| all failed | `App.subset.test.tsx` › "every namespace failed -> the view fails like a single watch"; `liveMulti.test.ts` › "every namespace failed -> the first failure is the view status" | B16 |
| too large over merged set, Load anyway | `App.subset.test.tsx` › "UXR-10 over the merged set: warn, close every watch; Load anyway reopens all with allowLarge"; `liveMulti.test.ts` › "defaults mirror Rust", "merged rows above the threshold -> tooLarge (each part alone is below it)", "a part that tripped Rust's gate makes the view tooLarge with a merged count" | B17 |
| leaving the subset | `App.subset.test.tsx` › "back to one namespace closes every subset watch and opens exactly one" | B18 |
| rapid filter change, no leak | `App.subset.test.tsx` › "a filter change while the subset is still opening never leaks a watch" | B19 |
| merge, route, dedupe, stale keep, later failure, reconnect | `liveMulti.test.ts` › "one syncing part per namespace, in order; nothing merged before a resync", "routes each batch to its own part and merges sorted by (namespace, name)", "ignores batches of an unknown subscription or another cluster (same reference)", "de-duplicates rows by uid across parts (first part wins)", "a resubscribe on the same cluster keeps each namespace's rows until its new resync", "rows of a namespace that fails later are dropped from the merge", "aggregates reconnecting with the max attempt" | B20-B25 |
| label columns resubscribe rules | `App.subset.test.tsx` › "App - label columns (-L / --show-labels)" › "-L resubscribes once with includeLabels; other key sets do not; dropping it resubscribes without" | B48 |
| subset + labels | `App.subset.test.tsx` › "a subset with -L asks every namespace watch for labels" | B49 |
| columns rendering | `PodsTable.labels.test.tsx` › "absent or empty `labels` -> frozen columns only", "-L keys -> one column each after Age, header = key, title names the label", "--show-labels -> one Labels column after the -L columns", "label columns sit before the CS-15 actions column" | B44-B47 |
| cell text helpers | `labels.test.ts` › "constants", "labelValue: value, empty for an absent key, missing marker when unknown", "labelsText: kubectl k=v list, <none>, truncation marker, missing marker", "labelIndex keys by namespace/name and skips entries without labels" | B40-B43 |
| store + adapter | `liveStore.labels.test.ts` (2), `api.watch.labels.test.ts` › "Tauri: sends includeLabels false by default and true when asked", "fixture mode: labels only with includeLabels, app = name without its last two segments" | B37-B39 |
| grammar / chips / paste / errors | `parse.subset.test.ts` (13 tests, feature.md B1-B12) | B1-B12 |
| Copy as kubectl + route | `kubectl.subset.test.ts` (4 tests) | B50-B52 |
| Rust label policy + wire | `pod_labels.rs` (9), `wire_watch_labels.rs` (2), `pod_table_labels_watch.rs` (1, kind) | B26-B36 |
| not covered by an acceptance test (review items) | usage columns hidden in subset, `liveRef` = merged view, merged rows > 50 000, all-sync-rejected path, `--show-labels=value` error | B54-B59 |

Evidence (DECISIONS #32 - GUI evidence deferred until the first demo; docs/agent/04-evidence.md):
- **EVD-cs-06b-2a-1** (GUI screenshot/video per state, light + dark: merged subset, partial failure with `ns-failures`, `-L component --show-labels`, Load anyway over 2000 merged rows on kind with an RBAC-denied namespace) - status **`deferred (pre-demo)`**.
- **EVD-cs-06b-2a-2** - real log of `just kind-up && just it pod_table_labels_watch` (labels on every upsert when opted in, none otherwise).
- **EVD-cs-06b-2a-3** - real logs of `just check`, `just ui-check`, `BASE_REF=25be880 just guard`.
Automatic gate logs (EVD-2, EVD-3) are the merge evidence now; the GUI screenshots are produced at the first demo.

## 9. Out of scope / open questions

Out of scope (see feature.md §8): titlebar multi-select picker, resize/hide columns, header-click or descending sort, autocomplete, named views, route params for `-L`/`--show-labels`, per-namespace selectors, per-namespace usage columns, `--show-labels=value`, upper-cased `-L` headers, one-command-per-namespace copy, label filtering/sorting on label columns.

Open questions: none blocking. All design.md Q1-Q9 are RESOLVED (feature.md §9). Recorded for follow-up:
- Known gap (cs-06b-2b): `route.ts` `q` guard does not yet reject `labelColumns` / `showLabels` from a deep link; `route.ts` is not in 2a's allowed files.
- Security-review follow-up: transient staging memory after "Load anyway" (merged hard cap counts committed rows only, Q9).
- Placement and styling of `ns-failures`, and the exact Copy-refusal wording, are proposals here and not pinned by the frozen contract (feature.md §9 A1).
