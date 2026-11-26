# CS-43 — Design

Frozen by: `ui/src/lib/shell/namespaceScope.test.ts`, `shellStore.setNamespace.test.ts`, `tabTitle.cs43.test.ts`.

## 1. Reducer: `setNamespace` (in place)

```ts
| { type: "setNamespace"; id: string; namespace: string; route?: string }
```

- Valid target: `"*"` or a name accepted by `isValidLayoutNamespace` (reuse the existing checker).
- Applies to `workloads` and `resources` activities only. Unknown id, other kinds, invalid name, unchanged value → **same state reference**.
- The reducer does not know whether a gvr is namespaced. The **caller** must not dispatch it for a cluster-scoped tab (`scopeControlState` is disabled there).
- `route`: when given, replaces the activity's `route` (`""` removes the key); omitted keeps it. The caller passes `rescopedRoute(activity.route)` so a stale `ns=` in the filter never contradicts the pin (R-43-6).
- Never touches focus, recency, zones order, `pinned`, `columns`. The tab id is kept, so everything keyed by tab id (columns, split group) survives.
- **Dedupe collision** (another tab in the same zone has the new `dedupeKey`):
  - current tab unpinned → focus the existing tab, close the current one (net: scope changed, no duplicate);
  - current tab pinned → current tab unchanged, focus the existing one.
  Same result as clicking the existing tab; never two identical tabs.
- History: no new entry. The tab was already visited; the pin change is not a navigation.

## 2. Pure module `ui/src/lib/shell/namespaceScope.ts`

- `scopeTabOf(state, clusterId, isNamespaced)`: the focused activity when it is a namespaced list tab of `clusterId` (`workloads`, or `resources` with `isNamespaced(target)`); else the most recently active such tab (same walk as `stickyNamespace`); else `null`.
- `scopeControlState(state, clusterId, isNamespaced, kindLabelOf)`:

  | Focused activity | Control |
  |---|---|
  | no cluster | disabled, reason `Connect to a cluster first` |
  | namespaced list tab | enabled, label = ns (`All namespaces` for `*`), `targetId` = that tab. A tab whose filter holds a `-n a,b` subset is labelled `Namespaces (n)` by the caller. |
  | cluster-scoped list tab, or inspector `obj/<cluster-scoped gvr>@name` | disabled, label `n/a · cluster-scoped`, reason `<Kinds> are cluster-scoped, so the namespace scope does not apply.` |
  | pod inspector, logs, terminal, other tool tab | enabled when a scope tab exists (retargets it); else disabled, reason `Open a namespaced list to set the namespace scope` |

- `filterNamespaces(names, query)`: blank (after trim) → all names, input order; else case-insensitive substring. Pure, never mutates.
- `listHeader({kindLabel, namespaced, namespace, rowCount})` → `{title, scope, count}`; `scope` = `cluster-scoped` | `all namespaces` | name; `count` = rows shown.
- `rescopedRoute(route)`: decode with `routeToFilter`, drop the scope (`scope: null`), re-encode with `toRouteQuery`. Undecodable → `""` (never echo the input).

## 3. Cluster-scoped pins and titles

- `view.showResource` (and the sidebar open path through it): when the gvr is cluster-scoped (`isNamespaced(key) === false` with the kind index loaded), open with `namespace: "*"`. A Nodes tab is then one tab per window, not one per namespace. Unknown gvr (index not loaded yet) keeps today's behaviour.
- `tabTitleParts(activity, opts?: { namespaced: boolean })`: `namespaced === false` → `name` = `kindMetaOfGvr(target).label`. Omitted or `true` → unchanged (keeps `tabTitle.test.ts` green). `TabStrip.tsx` passes `namespaced: isNamespaced(activity.target)` for `resources` tabs.

## 4. Component `ui/src/components/NamespaceScope.tsx` (new test ids)

Props: `{ state: ScopeControl; names: readonly string[]; namesStatus: "loading" | "ok" | "truncated" | "error"; onChoose: (namespace: string) => void }`. Replaces `NamespacePicker` in the title bar; `NamespacePicker.tsx` stays on disk, unmounted (OQ-2).

- Trigger: text button, visible label `Namespace · <label>` + chevron `<Icon>`; `aria-haspopup="listbox"`, `aria-expanded`. Disabled → `aria-disabled="true"` (still focusable so the reason is reachable), `title` = reason, and the reason is also visible text next to it (existing `ns-picker-reason` pattern).
- Popover (inline, no portal, like the old picker): filter input (`aria-label="Filter namespaces"`, focused on open), then `role="listbox"` with an **All namespaces** option first, a separator, then the filtered names. The current choice has `aria-selected="true"` + a check icon. Arrow keys move, Enter chooses, Esc closes and returns focus to the trigger.
- Loading: cached names show at once; a `Loading namespaces…` row sits below them. Error: `Can't list namespaces — <reason>` + type-a-name hint. Truncated: `List truncated — type a name to use any namespace`.
- A typed valid DNS-1123 name not in the list adds a `Use namespace <name>` row (UXR-3, no permission to list).
- Choosing calls `onChoose` once and closes. Names are cluster data: text nodes only.
- Test ids: `ns-scope-trigger`, `ns-scope-reason`, `ns-scope-panel`, `ns-scope-filter`, `ns-scope-option-all`, `ns-scope-option-<name>`, `ns-scope-status`.

## 5. App wiring (slice 43-3, `App.tsx` hot file — rebase first)

- `names`: one loader shared with the palette (`listResourceTable` for `v1/namespaces`, `loadNamespaces` at `App.tsx` ~6838) merged with `collectNamespaces(rows, pins)`; loaded once per cluster when the popover first opens (no request at mount). Never persisted.
- `onChoose(ns)`: `dispatchShell({ type: "setNamespace", id: state.targetId, namespace: ns, route: rescopedRoute(tab.route) })`. The existing effects re-run because the pin changed (workloads watch keys on `liveActivity.namespace`; the resources table re-fetches on its `namespace` prop; `tableSelect` is keyed by `dedupeKey`, so a pending go-to for the old key is dropped).
- `workbench.switchNamespace {namespace}` handler (G1 B-1): branch on `scopeControlState(...)`, not on `scopeTabOf` alone. Enabled → `setNamespace` on its `targetId` (same validation, same fixed error message, same `{ namespace }` result). Disabled (no scope tab, or a cluster-scoped tab/inspector is focused) → today's `open` of a Pods tab, so the change is always visible and never silently retargets a background tab. Without `namespace` it still opens the palette `:ns `.
- Palette `:ns` items always emit `workbench.switchNamespace` (drops the `view.showResource` re-target; the breadcrumb `gvr` scope only identifies the tab being clicked, which is focused). `recent.ts` already labels that command.
- Header: the Pods header (`pods-scope`) and the resource-list header (`resource-scope` / `resource-count` in `ResourceTable.tsx`) call `listHeader`; count = rows displayed after the filter. G1 B-2: when a `-n a,b` subset is applied, the Pods header keeps today's subset label (`Pods · namespaces: web, api, jobs`, frozen by `App.subset.test.tsx`, which must stay green — it is not an Integrity-ack).
- Empty list (G1 B-3, ui-ux "Empty list"): `No <kind> in <scope>` + text button `Show all namespaces` that dispatches `setNamespace` to `*` on that tab (with `rescopedRoute`). Only on a namespaced list pinned to a single namespace.
- `onNavOpen` unchanged (sticky namespace; `*` for cluster-scoped via §3).

## 6. Persistence (R-43-7)

The pin is on the activity; `snapshotContextLayout` already writes `namespace` per tab and `restoreContextLayout` re-validates it. The window scope is `stickyNamespace` = the pin of the most recent namespaced list tab, so it survives restart with **no new key and no `LAYOUT_VERSION` bump**. It is never keyed by agent or session (#34). Limits: with zero namespaced tabs the scope falls back to the context default; layout is per context, not per window (two windows on one context share it). Both are OQ-3.

## 7. Alternatives rejected

- A window-level `scope` field in `ShellState` that all list tabs follow: silently re-means existing tabs (UXR-1) and needs a layout version bump.
- Keeping the picker's multi-select + Apply: the mockup is single choice; subsets stay in the filter bar.
- Retargeting every namespaced tab on choose: surprising in split view; the sticky rule already carries the choice to the next tab.

## 8. Risks

- `App.tsx` is a hot file; 43-3 only adds the control mount, the handler branch and the header call.
- Existing tests that assert the old behaviour (see `tasks.md` Integrity-ack list) will fail in 43-3 and need Opus-decided replacements.
