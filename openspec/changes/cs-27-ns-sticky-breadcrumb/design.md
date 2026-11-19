# Design — cs-27-ns-sticky-breadcrumb

Zone: **C** (files under `ui/` plus this change dir). Implementer: cheap OpenCode worker via the queue (ui lane); Zone-C review only. Mini threat model: nothing new. No new command, no new IPC, no command carries a cluster (DECISIONS #34 unchanged; `workbench.switchContext` stays `agentAllowed: false` and the banner dispatches it with source `menu`). Banner/crumb texts are cluster data: text only, tokens only.

## Interfaces (frozen)

### `ui/src/lib/shell/stickyNamespace.ts` (new; stub committed red)

```ts
export function stickyNamespace(
  state: ShellState,
  windowClusterId: string | null,
  isNamespaced: (gvr: string) => boolean,
): string | null;
```

Semantics (tests: `stickyNamespace.test.ts`): `null` if `windowClusterId === null` or no candidate. Candidates = activities of ALL zones with `clusterId === windowClusterId` and (`kind === "workloads"`, or `kind === "resources"` and `isNamespaced(activity.target)`). Result = `namespace` of the candidate that is last in `state.recency` (most recently focused); `"*"` is a valid result. Other kinds and unknown gvr are ignored. Pure; no React.

### `ClusterBanner` (`ui/src/components/shell/ClusterBanner.tsx`)

Prop added (already in the stub type): `onChange?: () => void`. If `cluster !== null && onChange` render `<button type="button" data-testid="cluster-banner" aria-label={"Change cluster: " + cluster} onClick={onChange}>` with the same text, truncate/`title` and accent classes (add hover/focus token classes like `Breadcrumb`). Otherwise keep the existing `<span data-testid="cluster-banner">` ("No cluster" is never interactive).

### Breadcrumb model

`breadcrumbOf` no longer emits a `cluster` crumb: `windowContext === null` → `[]`; no activity / stale tab / other kind / invalid gvr → `[]`; otherwise the same crumbs minus the first. Remove `"cluster"` from `CrumbLevel`; update the doc comments of `breadcrumb.ts` and `Breadcrumb.tsx` (`namespace ▸ kind ▸ name`). `Breadcrumb` component logic is unchanged.

### App wiring (`ui/src/App.tsx`)

1. `currentNamespace = stickyNamespace(shell, pinned?.id ?? null, isNamespaced) ?? pinned?.defaultNamespace ?? ""`, mirrored into a ref for command handlers (like `liveActivityRef`). `isNamespaced(gvr)` comes from the discovery data already loaded for the sidebar (`NavItem.namespaced` / the discovery index); the implementer finds the existing source, no new IPC. Unknown gvr → `false`.
2. Replace the `liveActivity?.namespace ?? cluster.defaultNamespace` fallbacks that choose the namespace of a NEW tab with `currentNamespace`: `onNavOpen` (`liveNamespace`, ~3091), `view.showWorkloads` and `view.showResource` (only when `args.namespace` is absent), `workbench.toggleTerminal`, `openExtraTerminal`. The NamespacePicker `currentNamespace` prop (~4270) uses it too.
3. KEEP `liveActivity`-based logic that really belongs to the live Pods tab (scope label, `showNamespace`, columns, statusline, subscription). Only "namespace of a new tab" changes.
4. Titlebar: `<ClusterBanner … onChange={() => registry.dispatch({ id: "workbench.switchContext", args: {}, source: "menu" }, whenContextOf(document.activeElement))} />`.

## Existing tests changed (integrity-ack IA-27-a)

Reason for all: "R-27-b ruling (maintainer report 2026-11-19)". Only assertions about the cluster crumb were changed. Exact list in `tasks.md`.
