# cs-27-ns-sticky-breadcrumb — keep the namespace when switching resource; show the cluster once

Zone C, UI only. Bugfix, one vertical slice. Implementer: cheap OpenCode worker (ui lane).

## Maintainer report (2026-11-19, verbatim)

"tao muốn khi đổi resouce thì namespace phải giữ nguyên không tự động chuyển về default ns. trong phần thanh path resource đang hiển thị 2 lần tên cluster"

## Problems

- BUG-1: picking a namespace (say `kube-system`) on Deployments, then clicking another kind in the sidebar opens it in the context's default namespace. Cause: `App.tsx` resolves the "current namespace" from `liveActivity` = the active **Pods** tab only (`liveWorkloadsId`, `shellStore.ts:543`); on any `resources` tab it falls back to `pinned.defaultNamespace`. Same fallback in `onNavOpen`, `view.showWorkloads`, `view.showResource`, `workbench.toggleTerminal`, `openExtraTerminal`.
- BUG-2: the titlebar shows the cluster name twice: `ClusterBanner` (CS-23-4) followed by `Breadcrumb` whose first crumb is always the cluster (`breadcrumbOf`, CS-16b).

## Rulings (provisional, architect; recorded for maintainer integrity-ack)

- R-27-a: the window has a sticky "current namespace" = the namespace of the most recently active NAMESPACED list tab (`workloads`, or `resources` of a namespaced gvr) of the window's bound cluster. All-namespaces (`"*"`) counts. Cluster-scoped list tabs and non-list tabs never change it. An explicit namespace switch updates it (it opens a tab, which becomes the most recent). The default namespace is used only when no namespaced list tab exists.
- R-27-b: keep `ClusterBanner` (PROD accent, "No cluster"), drop the cluster crumb. The banner becomes a native button `Change cluster: <name>` (bound only) that dispatches `workbench.switchContext {}` with source `menu`, so "editable at every level" (UXR-27) holds.

## Out of scope

Rust, `bindings.ts`, Zone A, `docs/vi/TASKS.md`, changing what `workbench.switchContext` does, persisting the sticky namespace after its tabs close (it is derived from open tabs; closing every namespaced list tab falls back to the default namespace — accepted).
