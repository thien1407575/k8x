# CS-53 — Design

Requirements: R-53-1 tab kind, R-53-2 sidebar parity, R-53-3 breadcrumb, R-53-4 empty state.

## 1. `helm` activity kind (R-53-1)
- `ui/src/lib/shell/activity.ts`: add `"helm"` to `ACTIVITY_KINDS`, label `"Helm"` in `KIND_LABELS`. The ui-shell kind table gets the row ("Adding a kind = edit ui-shell.md first").
- Target: `""` = release list; `release/<namespace>/<name>` = list with that release selected (inspector open). `namespace` field = scope (`"*"` = all).
- `tabTitle.ts`: `kindShort "helm"`, main line = release name when target is a release, else the scope text (`all namespaces` / namespace); colour `--color-group-neutral` (tool tab).
- Dedupe key: `(kind, clusterId, namespace)`; selecting a release changes the target of the same tab, it does not open a tab.
- Not a session kind, no close confirm; becomes `stale` like data tabs when the window cluster differs (#34: the tab stays pinned to its cluster; the panel never switches context).
- `App.tsx` (hot file): remove the `helmOpen` state and cover branch; `renderZone` renders `<HelmPanel>` for a `helm` activity; "Back to tabs" button deleted. Commands `helm.releases.open | helm.release.rollback | helm.release.uninstall` open/activate a helm tab (as `onNavOpen` does) instead of `setHelmOpen(true)`.
- `HelmPanel`: selection is controlled by the tab target (`selected` + `onSelect(ref | null)` props); the internal selection `useState` goes. The banner line `Helm releases — <context>` is dropped (cluster is shown once, in the titlebar — CS-27).

## 2. Sidebar row (R-53-2)
- `Sidebar.tsx`: label "Helm releases", trailing `<Icon name="chevron-right">` (aria-hidden). `helm.onOpen(opts?: { newTab?: boolean })`; Ctrl/Cmd+click and `auxclick` button 1 pass `{ newTab: true }`; click/Enter/Space unchanged (preview). Existing `Sidebar.helm.test.tsx` stays green (`nav-helm` id and `helm.onOpen` unchanged).

## 3. Breadcrumb (R-53-3)
- `breadcrumb.ts`: branch for `activity.kind === "helm"` → `namespace` crumb (`workbench.switchNamespace {}`), `kind` crumb text `Helm releases` (`workbench.showPalette {text: "", namespace}`), and for `release/<ns>/<name>` a `name` crumb (text = name, same request as the kind crumb; no new palette syntax). No request names a cluster (#34). Texts are data, rendered as text.
- Stale rule unchanged (`clusterId !== windowContext` → `[]`).

## 4. Empty state (R-53-4)
- `ReleasesTable.tsx`, available + empty: keep `data-testid="helm-empty"`; icon (existing `Icon` glyph only, #36), title `No Helm releases in <scope>`, one hint line `Only releases stored as Secrets (Helm's default driver) are listed.`; when scoped, a text CTA `Show all namespaces` calling `onAllNamespaces(true)` (empty-state CTAs keep text, #57). Total text ≤ 110 chars. Existing `ReleasesTable.test.tsx` assertions keep passing.

## Security
No Zone A/B surface. Release strings stay text-only.
