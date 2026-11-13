# cs-16b-resource-goto — UI/UX

Follows `docs/vi/design/ui-shell.md` (§2.2 titlebar, §5.1 UXR-26/27, §6.3 keys, §9 untrusted content, §10 a11y, §20 CS-16a palette, §21 CS-13a-2 table, **§22 this change**) and `docs/vi/design/ipc-contract.md` (**§23 this change**, §18 `resource_list_table`, §21 registry). Visual reference: `docs/vi/design/k8x-ui-demo.html` (styling only — not an a11y reference, `ui-shell.md` §10). Frozen contract = headers of `ui/src/lib/commands/{goto,recent,breadcrumb,jump,palette,registry,schema}.ts`, `ui/src/components/shell/Breadcrumb.tsx`, `ui/src/components/palette/CommandPalette.tsx`, `ui/src/components/ResourceTable.tsx` (`design.md` §Frozen interfaces). Behaviour IDs B1–B122 refer to `feature.md` §3. **No new IPC command, event, payload field, command ID, keybinding, `when` clause or hint-line text is introduced** (`ipc-contract.md` §23; `design.md` §Impact). Wireframes are ASCII; characters such as `▸`, `·`, `…`, `—` inside quotes are the literal UI strings.

## 1. Placement

- **Palette (object search, pasted paths, recent / pinned):** the existing command palette overlay (`CommandPalette`, `ui-shell.md` §20) — no new surface.
  - `Ctrl+P` (`workbench.quickOpen`) → kinds mode; type a name, `<kind> <name>`, `-n <ns>` / `-A`, a pasted `kind/name` or `ctx/ns/kind/name`. Empty text shows pinned + recent.
  - `Ctrl+Shift+P` (`workbench.showPalette`) → `:` jump; `:<kind> <name>`, `:<kind> -n <ns> [name]`, `:<kind>/<name>`, `:<ctx>/<ns>/<kind>/<name>`.
  - Breadcrumb levels reopen the palette through `workbench.showPalette {text?, namespace?, gvr?}` (scope).
- **Breadcrumb:** the **titlebar's left cell, after `titlebar-logo`** and before the context-picker cell in DOM / tab order (`ui-shell.md` §2.2, §22.4; `design.md` §App wiring 7). Content = the **active tab of zone `main`**. A tab pinned to another cluster (stale) shows only the cluster crumb.
- **Selected row:** inside the existing `resources` tab body (`ResourceTable`, CS-13a-2) — `resource-scroll` grid; the note `resource-select-missing` goes right before the grid body (`ResourceTable.tsx` header §Go-to select).
- **Keys:** only what CS-16a already owns (`Ctrl+P`, `Ctrl+Shift+P`, `↑/↓`, `Enter`, `Esc`) plus **`Ctrl+Enter` / `Cmd+Enter` inside the palette** (pin toggle, Q3). It is palette-local (not a registry binding, no `when` clause) and stops propagation, so no global chord sees it (B74).
- **Not reachable here:** no sidebar entry, no menu item, no button for go-to; the spec has none.

## 2. Mockup

Main state: a deployment hit opened from `Ctrl+P` on `prod-eu-west`, namespace `checkout`, after typing `payments`. Top: titlebar with the breadcrumb; middle: palette overlay; the tab body below is the previous view.

```
+----------------------------------------------------------------------------------+
| TITLEBAR  titlebar-logo   Breadcrumb (nav, data-testid="breadcrumb")      [ctx v]|
|  k8x       [prod-eu-west] ▸ [checkout] ▸ [pods]                   ContextPicker  |
|            breadcrumb-cluster / -namespace / -kind (buttons)                     |
+----------------------------------------------------------------------------------+
| tab strip: Workloads | ...                                                       |
+----------------------------------------------------------------------------------+
|   CommandPalette (role=dialog, aria-label="Command palette")                     |
|   +--------------------------------------------------------------------------+   |
|   | palette-input (combobox)  [ payments                                   ] |   |
|   +--------------------------------------------------------------------------+   |
|   | palette-list (listbox)                                                   |   |
|   |  (resource-type hits, if any, come first - none match this text)         |   |
|   |  palette-item* payments              Deployment · checkout · 1/2         |   |
|   |  palette-item  payments-6c7d8f9b-xk2l4  Pod · checkout · ContainerCreat. |   |
|   |  palette-item  Searching objects…    (inert, aria-disabled)              |   |
|   |  * = active item (aria-selected="true")                                  |   |
|   +--------------------------------------------------------------------------+   |
|   | palette-hint   > commands · : jump · Esc close      (frozen, unchanged)  |   |
|   +--------------------------------------------------------------------------+   |
+----------------------------------------------------------------------------------+
| main zone body ... (after Enter: ResourceTable, "payments" row selected+focused) |
+----------------------------------------------------------------------------------+
```

Row format: `label` = object name (untrusted text), `detail` = `<Kind> · <namespace> · <status>` (status only when non-empty; cluster-scoped kinds omit the namespace). Resource-type hits (at most 5) come first, then object hits (at most 30), then inert status rows (B36, B37, B39). Pods always read `Pod`, other kinds use the discovery label (B36).

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/components/shell/Breadcrumb.tsx` (new) | `crumbs: readonly Crumb[]`, `onRun(request)`; no IPC, no events | `<nav aria-label="Breadcrumb" data-testid="breadcrumb">` → `<ol>` → one `<li>` per crumb with one `<button type="button" data-testid="breadcrumb-<level>" aria-label="Change <level>: <text>">`; `▸` separators `aria-hidden="true"` inside the later `<li>`; `null` when no crumbs. Click / Enter / Space → `onRun(crumb.request)`; no other keys. Text only, colours via tokens. |
| `ui/src/lib/commands/breadcrumb.ts` (new, pure) | `breadcrumbOf(activity \| null, windowContext \| null)` | The crumb model per tab kind (B78–B84). Every request is an existing registry command; none carries a cluster / context (DECISIONS #34). |
| `ui/src/components/palette/CommandPalette.tsx` (optional props added) | `loadObjects?(request) => Promise<ObjectList>` (App: pods cache or ONE `resource_list_table` page — existing IPC, `ipc-contract.md` §18/§23.1), `recent?: RecentView`, `scope?: PaletteScope \| null`, `onTogglePin?(request)` | Debounced (150 ms) bounded fan-out of object lists, error → state (`reason` / `request failed`), `Ctrl/Cmd+Enter` pin key, pass-through of `recent` / `scope` / `objectsCapped` to `paletteItems`. Without the props: CS-16a (B58, B75). |
| `ui/src/lib/commands/palette.ts` (additive) | `objects?`, `objectsCapped?`, `recent?`, `scope?` on `PaletteInput`; `objectQueryOf`, `objectWanted` | Items: object hits, status rows, pasted-path items, recent / pinned, scope (B33–B57). Items are data only; text-only rendering by the component. |
| `ui/src/lib/commands/goto.ts` (new, pure) | none (no I/O) | `parseGoto`, `isGvrLike`, `objectRequests`, `nextObjectLoads`, `objectsFromTablePage`, `objectsFromPods` (B1–B32). |
| `ui/src/lib/commands/recent.ts` (new, pure) | none | `recentEntryOf`, `recordRecent`, `togglePinned`, `recentFor` (in-session, per cluster — B65–B72). |
| `ui/src/lib/commands/jump.ts` (additive) | none | `JumpAst` gains `{kind:"object"; query}` (B13–B16). |
| `ui/src/lib/commands/registry.ts` + `schema.ts` (additive args, **already frozen in `[red]`**) | `view.showResource {select?}`, `workbench.showPalette {namespace?, gvr?}`, `OBJECT_NAME_PATTERN` | Closed schemas; 18 IDs and `agentAllowed` unchanged (B99–B102). |
| `ui/src/components/ResourceTable.tsx` (optional prop added) | `select?: TableSelect \| null` = `{namespace: string \| null, name, token}` | Select + scroll into view + focus the named row once listed; `resource-select-missing` when settled without it (B92–B98). |
| `ui/src/App.tsx` (wiring only, `design.md` §App wiring 1–8) | `recentState`, `tableSelect`, overlay `scope`, `loadObjects`, `<Breadcrumb … />` in the titlebar | Connects the pieces; dispatches breadcrumb requests with source `menu`; no new listener (B77, B89–B91, B103–B111, B116–B122). |

Wire args of an object list (existing `ListTableArgs`, no new IPC): `{clusterId, group, version, resource, namespace, allNamespaces, labelSelector: null, fieldSelector: null, limit: 200, continueToken: null}` (B103). Pods: no request when a live Pods tab of the same cluster covers the scope (B119).

## 4. States (each with a wireframe)

Test ids: `command-palette`, `palette-input`, `palette-list`, `palette-item` (+ `data-key`), `palette-item-label`, `palette-item-detail`, `palette-hint`, `breadcrumb`, `breadcrumb-cluster|namespace|kind|name`, `resource-scroll`, `resource-select-missing`. Row = `palette-item`; "(inert)" rows carry `aria-disabled="true"`, are never active and never run. No spinner or skeleton is defined: loading is the inert text row, shown **immediately** (the 150 ms debounce delays the requests, not the row). Number formats: none beyond the server's status strings. Rows are capped: 30 object hits, 50 palette items in total (B42).

### 4.1 Palette — rows

**P1 — empty text, nothing recorded (CS-16a).** The kinds list. Unchanged. Test: `CommandPalette.test.tsx` (CS-16a, unchanged).

**P2 — empty text with pinned and recent (B54, B55, B73, B77).** Connected, `recent` given. Pinned first (pin order), then recent (newest first, pinned entries removed), then the CS-16a kinds list. Only on empty text; only when connected.

```
| palette-input  [                                                  ] |
| palette-item*  payments        pinned · deployments · checkout      |  key pin:<key>
| palette-item   configmaps      checkout                             |  key recent:<key>
| palette-item   Pod             v1 · namespaced                      |  CS-16a kinds
| palette-item   ...                                                  |
```

Entry label / detail per `recentEntryOf`: `payments` / `deployments · checkout`; `nodes` / `all namespaces`; `Pods` / `current namespace` or the namespace; `<pod>` / `pods · <namespace>`; `<namespace>` or `All namespaces` / `namespace` (B65). Pinned state is shown **only** by the `pinned · ` detail prefix (Gap 6).

**P3 — objects loading (B39, B59).** Name ≥ 2 characters, any wanted list loading or not yet started. Already-landed hits are shown above the row.

```
| palette-input  [ pay                                              ] |
| palette-item*  payments-5b7c9d-crash   Pod · checkout · CrashLoopBackOff |  (landed first: pods from the cache)
| palette-item   Searching objects…          (inert)                  |
```

**P4 — objects ok (B36, B37, B42, B44).** Kind hits (≤ 5) first, then object hits ordered by match score, `wanted` order, namespace, name.

```
| palette-input  [ payments                                         ] |
| palette-item*  payments        Deployment · checkout · 1/2          |  obj:["apps/v1/deployments","checkout","payments"]
| palette-item   payments-5b7c9d-crash   Pod · checkout · CrashLoopBackOff |
```

With a shorter text such as `es` (test PG › "kind hits stay first but are capped when object search runs") up to 5 resource-type rows come first, then e.g. `es-proxy` · `Service · checkout`:

```
| palette-input  [ es                                               ] |
| palette-item   <resource-type hit>   <group/version> · <scope>      |  key kind:<gvr>, at most 5
| palette-item   es-proxy        Service · checkout                   |  first obj: row
```

**P5 — no match (B39).** Every list settled, 0 hits (`kinds:none` is dropped when object search is on).

```
| palette-input  [ zzzz                                             ] |
| palette-item   No object matches            (inert, last row)       |
```

**P6 — one list failed (B39, B62).** Other kinds still produce hits; only the reason is shown.

```
| palette-input  [ zz                                               ] |
| palette-item   Can't list services — request failed     (inert)     |  objects:error:v1/services
| palette-item   Can't list configmaps — forbidden        (inert)     |  objects:error:v1/configmaps
```

**P7 — lists cut (B39).** An ok list is truncated (more than 200 rows, `continue` not followed).

```
| palette-item   payments        Deployment · checkout · 1/2          |
| palette-item   Some lists are cut at 200 rows — narrow with -n or a kind   (inert)
```

**P8 — search limit reached (B40, B61).** 18 lists started in this opening; never-started lists are not searched.

```
| palette-item   Search limit reached — reopen the palette to search more    (inert)
```

**P9 — object search off (B46).** `loadObjects` absent (CS-16a configuration) and a kind-qualified query such as `:po nginx`.

```
| palette-item   Object search is not available    (inert)            |
```

**P10 — grammar error (B47).** One inert row, the message is a fixed string (never the input): `expected a namespace after -n`, `not a valid namespace name`, `conflicting namespace flags`, `unknown flag`, `expected [kind] name`, `expected kind/name or context/namespace/kind/name`, `invalid character`, `query too long`.

```
| palette-input  [ api -n                                           ] |
| palette-item   expected a namespace after -n    (inert)             |  key "error"
```

**P11 — kinds not ready (B45, B50).** `kinds:loading` "Loading resource types…", `kinds:error` "Can't load resource types — <reason>" (B115, no test), `kinds:none` "No resource type matches". A pasted pod path does not wait for discovery (B48).

```
| palette-input  [ deploy/api                                       ] |
| palette-item   Loading resource types…          (inert)             |
```

**P12 — no namespace for the query (B113, B114, B50; no test for B113/B114).**

```
| palette-item   Add -n <namespace>               (inert)  objects:ns / goto:ns (non-pod)
| palette-item   Add -n <namespace> to open a pod (inert)  goto:ns (pod, e.g. `pod/x -A`)
```

`<namespace>` is literal text.

**P13 — pasted path, direct item (B48, B49, B51).** Exactly one item, no list request.

```
| palette-input  [ deployment.apps/payments -n checkout             ] |
| palette-item*  payments        Deployment · checkout               |  key goto:apps/v1/deployments
| palette-input  [ pod/nginx-abc -n web                             ] |
| palette-item*  nginx-abc       Pod · web                           |  key goto:v1/pods
| palette-input  [ no/node-eu-1a-1                                  ] |
| palette-item*  node-eu-1a-1    Node · cluster                      |  cluster-scoped, namespace "*"
```

**P14 — pasted path on another context (B52, DECISIONS #34).** Only a user action; never chained.

```
| palette-input  [ kind-k8x-test/default/pod/x                      ] |
| palette-item*  Switch to context kind-k8x-test   then paste again   |  key ctx:kind-k8x-test
| palette-input  [ nope/web/pod/nginx-abc                           ] |
| palette-item   Unknown context                  (inert)             |  key goto:context
```

**P15 — invalid pod name (B112; no test).**

```
| palette-input  [ pod/Bad_Name -n web                              ] |
| palette-item   Not a valid pod name             (inert)             |  key goto:invalid
```

**P16 — not connected (B53, B55).** `connect` "Connect to a cluster first" (inert) is the only row; recent / pinned are hidden.

### 4.2 Breadcrumb states

Texts are cluster data (context, namespace, resource, pod name) shown as text only. A level that is the current choice is still a button.

**BC0 — no window context (B78).** Nothing is rendered (`null`); the titlebar shows only the logo and the picker.

**BC1 — cluster only (B79).** No main tab, a stale tab (another cluster), or a tab kind without levels (e.g. `settings`).

```
| k8x   [prod-eu-west]                                 [ ContextPicker ] |
```

**BC2 — Pods tab (B80).** Namespace `*` reads `all namespaces`.

```
| k8x   [prod-eu-west] ▸ [checkout] ▸ [pods]                              |
| k8x   [prod-eu-west] ▸ [all namespaces] ▸ [pods]                        |
```

**BC3 — `resources` tab (B81, B89, B90).** Resource segment of the gvr; cluster-scoped kinds (ns `*`) read `all namespaces` (Q8, Gap 7).

```
| k8x   [prod-eu-west] ▸ [checkout] ▸ [deployments]                       |
| k8x   [prod-eu-west] ▸ [all namespaces] ▸ [certificates]                |
```

**BC4 — inspector / logs of a pod in zone `main` (B82).** Four levels; the `name` level opens object search among that namespace's pods. (Only when the tab is the active tab of zone `main`; an inspector in the right zone does not change the breadcrumb.)

```
| k8x   [prod-eu-west] ▸ [web] ▸ [pods] ▸ [nginx-abc]                     |
```

### 4.3 Table row selection (ResourceTable)

**T1 — row selected and focused (B92–B93, B104, B109).** After a go-to Enter the tab body is the CS-16a/CS-13a-2 table; the named row is the selected row (`aria-selected="true"`, `aria-activedescendant="resource-row-<displayed index>"`), scrolled into view, grid focused.

```
| resource-view                                                          |
|  apps/v1/deployments   namespace: checkout   updated 0s ago [Wide] [Refresh] |
|  resource-scroll (role=grid, FOCUSED)                                  |
|  | Name          | Ready | Up-to-date | Available | Age |              |
|  | checkout-api  | 3/3   | 3          | 3         | 12d |              |
|  |>payments      | 1/2   | 2          | 1         | 3h  |  <- selected, aria-activedescendant="resource-row-1"
```

**T2 — row not in the loaded rows (B94).** Loading has settled (`phase === "ready"`, nothing pending, no auto-page wanted) and the requested name is not among the loaded rows (UXR-10 stops at 2 000). Nothing is selected, the grid is not focused by the request. The note disappears when **Load more** / **Refresh** brings the row (it is then selected) or when `select` changes.

```
|  resource-select-missing (role="status")                               |
|    r-2100 is not in the loaded rows                                    |
|  resource-scroll ...                                                   |
|  resource-load-more:  Showing 2000 rows — about 300 more   [Load more] |
```

**T3 — no `select` (B97).** Exactly CS-13a-2: no note, no focus steal, no selection.

### 4.4 Disconnected, context switched, permission denied, long data

- **Disconnected / not connected:** palette shows `connect` (B53/B55); breadcrumb absent (BC0); object lists of a window that lost its cluster are dropped (`stale response`, B118).
- **Context switched:** recent / pinned of the old cluster never show (B71, B77); stale tabs show only the cluster crumb (BC1); old object results are dropped at resolve time (B118); no ns / kind is carried over (Q2).
- **Permission denied (403):** that kind's list shows `Can't list <resource> — forbidden` (P6); other kinds still answer. No "open by name" fallback (Q5): the user pastes `pod/name -n ns` (P13).
- **Long data:** at most 200 rows per list, 30 object hits, 50 palette items; the palette list is the existing `palette-list` (no virtualization defined by the contract); the table keeps CS-13a-2's virtualization (< 100 `<tr>` for 2 000 rows).

## 5. Interaction

**Mouse.** Click a palette item → runs its request (`onClose` then `onRun`); click the backdrop → close (CS-16a). Click a breadcrumb button → `onRun(crumb.request)` → dispatched with source `menu`. Clicking a table row selects it (CS-13a-2). There is no context menu and no hover-only action.

**Keyboard — palette (CS-16a, plus the pin key).** Every key the palette consumes calls `stopPropagation`.

| Key | Where | Effect |
|---|---|---|
| `Ctrl+P` / `Ctrl+Shift+P` | global (CS-16a `workbench.quickOpen` / `workbench.showPalette`) | open the palette in kinds / jump mode; the opening starts a fresh set of object-list budgets (18, B61) |
| typing | palette input | name-only edits filter locally with **no** request; a changed list set (`-n` / `-A` / kind token) restarts the 150 ms debounce (B59–B61) |
| `ArrowDown` / `ArrowUp` | palette input | move among actionable items (wrapping); inert rows are skipped |
| `Enter` | palette input | run the active item: `onClose()` then `onRun(request)`; a `fill` item fills the input; inert → nothing |
| `Ctrl+Enter` / `Cmd+Enter` | palette input, with `onTogglePin` | toggle the pin of the active item **that has a `request`**; palette stays open, nothing runs, no `onClose`, event does not reach `window` (B74). Without `onTogglePin` it is `Enter` (B75). On an item that cannot be recorded (context / picker items) it is a silent no-op (Gap 5). |
| `Esc` | palette input | close; pending timers and late results are dropped (B63) |
| `Tab` / `Shift+Tab` | palette input | swallowed — focus stays in the input (modal) |

**Keyboard — breadcrumb.** Each level is a native `<button>`: `Tab` / `Shift+Tab` move between levels (and to the context picker), `Enter` / `Space` activate (`onRun`). No arrow-key roving, no other keys handled (frozen header). Activation opens the palette (namespace, kind, name levels) or the context picker (cluster level, `:ctx `); the palette then follows the table above.

**Focus order.** Titlebar (DOM order): `titlebar-logo` → breadcrumb buttons (cluster, namespace, kind, name) → context picker → main zone → bottom → right (App zone DOM order, CS-16a; the breadcrumb is inserted after the logo). Palette: focus is in the input on mount and stays there (modal). After `Enter` on a go-to hit: the palette closes, then the target view takes focus — for a non-pod hit **`resource-scroll` (the grid) holds focus** (asserted: `document.activeElement` is the grid — B104), not whatever the palette would otherwise restore; for a pod hit the inspector opens as in CS-16a.

**Selection model.** Palette: one active item, reset to the first actionable item whenever the list changes (CS-16a). Table: single row keyed by `rowKey`, id `resource-row-<displayed index>`; a go-to `select` request carries a `token` and is applied at most once per mount per token (B96).

**Command IDs reached (no new ones):** `resource.openInspector` (pod hits), `view.showResource {gvr, namespace, select}` (other hits, pasted kinds, recent entries), `view.showWorkloads`, `workbench.switchNamespace`, `workbench.showPalette {text?, namespace?, gvr?}` (breadcrumb), `workbench.switchContext {}` (breadcrumb cluster level, picker only) / `{context}` (the paste item, user only).

## 6. Accessibility

- **Roles / labels (frozen test contract):** palette = CS-16a dialog + combobox + listbox + options (`aria-selected`, inert options `aria-disabled="true"`); breadcrumb = `<nav aria-label="Breadcrumb">` → `<ol>` → `<li>` → `<button type="button" aria-label="Change <level>: <text>">` (e.g. "Change namespace: checkout"), separators `aria-hidden="true"`; grid = `role="grid"` + `aria-activedescendant` (CS-13a-2); `resource-select-missing` `role="status"`.
- **Keyboard-only:** go-to, pasted paths, recent / pin and every breadcrumb level are operable without a mouse (100% — `tasks.md` §Constraints, `ui-shell.md` §10); focus is never trapped (the palette is a modal with an Esc exit).
- **Focus visible:** native buttons and the grid use the design-token focus ring (eslint C1: no hex; `index.css` token additions only if truly needed).
- **No colour-only status:** loading, error, cut, capped, none, missing are explicit text rows / notes; error vs status is distinguished by wording, not colour alone. Pinned state is a text prefix (`pinned · `), not a colour or an icon.
- **Screen readers:** the list is announced by the combobox pattern; the inert status rows are options with `aria-disabled`; `resource-select-missing` is a polite status. The breadcrumb's `aria-label` includes the level, so "namespace: checkout" is announced even though the visible text is only `checkout`. Whether live-region announcements are made for objects arriving in the palette is **not specified by the frozen contract**.
- **Themes / contrast:** colours via tokens only; both built-in themes `k8x-dark` (default) and `k8x-light` (`ui-shell.md` §8); WCAG 2.2 AA target (§10, axe-core in CI).
- **Pin discoverability:** the palette hint line is frozen (`> commands · : jump · Esc close`, CS-16a test) and `cheatsheet.ts` is out of the allowed file list, so **no** on-screen hint for `Ctrl/Cmd+Enter` is added; this is a recorded gap (`feature.md` §9 Gap 6), not a design choice to invent text.

## 7. Untrusted content rendering

- Object names, namespaces, context names, resource labels and status strings are cluster data: rendered as **text only** — no `dangerouslySetInnerHTML` (ESLint-banned), no HTML parsing, no remote images (CSP `img-src 'self' data: blob:`), never fed to a regex builder (`ui-shell.md` §9). Hostile tests at every surface: palette (`<img src=x onerror="alert(1)">` as an object name — B64, B42), breadcrumb (B84, B88), `resource-select-missing` (B98).
- Rust already sanitizes and caps table strings (CS-H1); the UI never re-interprets them. Long names are shown as the server gave them; visual truncation is CSS only (no extra rule is specified).
- The typed query is never echoed in an error: grammar messages are fixed strings (B6, B11, B16, P10). The object name in `<name> is not in the loaded rows` is the one deliberate echo (text-only, user-typed / cluster-listed — B94, B98).
- **Secrets:** a Secret hit shows `name` + namespace only (`Secret · checkout`); the Secret table's cells are never read, so no value, status or data can appear (B28, B41, B107). Secrets are never in the default search (B1, B17).
- Loader failures show the IpcError `reason` or `request failed`, never `Error.message` (B62).
- **No cluster change from content:** a path in the palette text can never switch the context by itself (B52) and no flag can carry a context (B6).

## 8. Test & evidence mapping

UI acceptance tests (vitest / Testing Library), all `[red]` in `04eef41`, READ-ONLY: GT 28, RC 8, BC 7, JG 4, PG 25, RG 4, CP 11, BR 4, RS 7, AP 13 = **111**, plus S1 / S2. Full B-item mapping: `feature.md` §3 (aliases GT/RC/BC/JG/PG/RG/CP/BR/RS/AP defined there).

| State (§4) | Acceptance test(s) |
|---|---|
| P1 empty, nothing recorded | `CommandPalette.test.tsx` (CS-16a, unchanged); PG › "recent + pinned (empty text)" › "only on empty text and only when connected" |
| P2 pinned + recent | PG › "recent + pinned (empty text)" › "pinned, then recent, then the CS-16a kinds list"; CP › "recent entries come first on empty text and run on Enter"; AP › "opened objects show first on an empty palette; Ctrl+Enter pins; another cluster sees none"; RC (all 8) |
| pin key | CP › "Ctrl/Cmd+Enter toggles the pin of the active item and keeps the palette open"; CP › "without onTogglePin, Ctrl+Enter runs as before" |
| P3 loading | CP › "fans out after the debounce, ≤ 3 in flight, in kind order, ≤ 1 per kind"; PG › "status rows: searching, per-kind error (reason only), truncated, none" |
| P4 ok / mixed hits | PG › "mixes kinds: name · kind · namespace · status; Enter opens inspector or the selected row", "kind hits stay first but are capped when object search runs", "hostile names stay plain strings; keys stay unique across namespaces; lists are capped", "a kind with no name lists its objects; -n picks the namespace", ":po nginx narrows to pods (superseding the CS-16a error)", "Secrets: name and namespace only"; CP › "typing another name never starts a request; Enter opens the hit"; AP › all of "App — go-to object" |
| P5 / P7 none, cut | PG › "status rows: searching, per-kind error (reason only), truncated, none" |
| P6 list error | PG › same; CP › "errors show the IpcError reason or a generic text — never Error.message" |
| P8 capped | PG › "the per-opening request cap is reported instead of searching forever"; CP › "a new -n scope loads that namespace; requests stay ≤ GOTO_MAX_LISTS per opening" |
| P9 search off | PG › "object search off ⇒ one inert row for kind-qualified queries"; PG › "object search off ⇒ a bare word is exactly CS-16a"; CP › "without loadObjects nothing changes (CS-16a)" |
| P10 grammar error | PG › "grammar errors are one inert row"; GT/JG error tests (B6, B10, B11, B16) |
| P11 kinds not ready | PG › "unknown or loading kinds say so", "explains what is missing" |
| P12 needs a namespace | PG › "explains what is missing" (`goto:ns`, pod); `objects:ns` and non-pod `goto:ns` = **no test** (B113, B114) |
| P13 pasted path | PG › "pod/nginx-abc -n web → inspector, even before discovery", "kind.group/name → the table with the row selected, in the current namespace", "ctx/ns/kind/name on the window's context opens directly"; AP › "App — pasted paths" › "kind.group/name -n ns opens …", "pod/name opens the inspector" |
| P14 other context | PG › "another context: only offer the user's context switch (never chained, DECISIONS #34)"; AP › "a path on another context only offers the user's context switch" |
| P15 invalid pod name | **no test** (B112) — reviewer checks by hand |
| P16 not connected | PG › "needs a connected cluster"; PG › "only on empty text and only when connected" |
| BC0–BC4 | BC › all 7; BR › "renders nothing without crumbs", "is a labelled nav with one button per level, in order, separated by ▸", "each level runs its request", "hostile cluster names render as text only"; AP › "App — titlebar breadcrumb" (3 tests) |
| T1 selected + focused | RS › "selects the named row on the first page and focuses the grid", "selects a row that arrives on a later auto-page", "matches the namespace in an all-namespaces table; null namespace = first by name", "a new token selects again after the user moved away"; AP › "Enter on a non-pod hit opens its table with the row selected and focused" |
| T2 not loaded | RS › "says so when the row is not loaded, and selects it once Load more brings it", "the requested name renders as text only" |
| T3 no select | RS › "without select nothing changes (no note, no focus steal)" |
| registry args / agent rule | RG › all 4 |
| untrusted text | CP › "hostile object names render as text only"; PG › hostile test; BR › hostile test; BC › "hostile names are carried as plain text"; RS › text-only test |
| Secrets | GT › "Secrets: names only — cells are never read (UXR-21)"; PG › "Secrets: name and namespace only"; AP › "Secrets are searchable by name only — cell values never reach the UI" |
| supersedes | S1 `jump.test.ts` › "parseJump" › "object names after a kind are object jumps (CS-16b)"; S2 `palette.test.ts` › "jump mode" › "parser errors become one inert item" |
| focus after Enter | AP › "Enter on a non-pod hit opens its table with the row selected and focused" (most likely escalation point — `feature.md` §9 Gap 8) |
| App-wiring branches without a test (B116–B122) | no test — reviewer checks by hand against `design.md` §App wiring |

**Evidence** (`design.md` §Evidence plan; DECISIONS #28, #32):

- **EVD-cs-16b-1** (automatic gate log, mandatory): `just ui-check` + `BASE_REF=4cfccc3 just guard` (zoneA = 0, zoneB = 0, test-integrity OK) + `just check` (Rust unchanged, must stay green); all **111** new tests and the **850** old UI tests green **without modifying any test** (S1 / S2 are the only supersedes, already committed in `[red]`).
- **EVD-cs-16b-2** (GUI, **`deferred (pre-demo)`** — DECISIONS #32): on the kind test cluster — `Ctrl+P` type a pod / deployment name → Enter opens the inspector / the table with the row selected; paste `pod/x -n y` and `deployment.apps/x`; breadcrumb: change the namespace on a Deployments tab keeping the kind; recent + pin (`Ctrl+Enter`); large cluster with `-A` showing the cut-list row. Screenshots per state above (P2–P16, BC1–BC4, T1–T2) in **light and dark** themes are captured together with this evidence before the demo / before any PR to `main`; no GUI evidence is produced in this docs-only gate step.

## 9. Out of scope / open questions

- Out of scope: exactly `feature.md` §8 (no watch of non-pod kinds, no cross-opening cache, no open-after-connect, no describe / YAML for generic kinds, no frequency ordering / persistence, no `g *` chords, no lazy counts, no `name` level for `resources` tabs, no hint-line / cheat-sheet change, no new command, keybinding, IPC, Rust or dependency).
- Open questions: **none unresolved.** Plan deviations D1–D10 and questions Q1–Q11 are **RESOLVED — accepted by Claude, `design.md` defaults binding**, and the supersedes S1 / S2 are intentional — all recorded in `feature.md` §9. The ten items under "Gaps — not specified by the frozen contract" in `feature.md` §9 are not conflicts: the implementer follows the stub headers literally and does not invent UI for them (pin discoverability, live-region announcements in the palette, and where a failed pod `select` dispatch is shown are explicitly **not specified by the frozen contract**).
