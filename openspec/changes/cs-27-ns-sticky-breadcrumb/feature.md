# Feature — cs-27-ns-sticky-breadcrumb

## User need (maintainer report 2026-11-19, verbatim)

"tao muốn khi đổi resouce thì namespace phải giữ nguyên không tự động chuyển về default ns. trong phần thanh path resource đang hiển thị 2 lần tên cluster"

## Behaviour

1. Sticky namespace (R-27-a). The window remembers the namespace of the most recently active namespaced list tab (Pods/workloads or a namespaced resource list) of its bound cluster. Opening another kind from the sidebar, the command palette or "Go to" opens it in that namespace. All-namespaces counts as a namespace. Cluster-scoped lists (Nodes, Namespaces, CRDs) and non-list tabs do not change it. The context default namespace is used only when no namespaced list tab is open.
2. Cluster shown once (R-27-b). The titlebar shows the cluster only in the cluster banner. The breadcrumb starts at the namespace. The banner becomes a button `Change cluster: <name>` that opens the existing context picker (`workbench.switchContext`), so every level stays editable.

## Out of scope

Persisting the sticky namespace after all its tabs close; Rust; settings; changing what `workbench.switchContext` does.

## Acceptance

See `specs/titlebar-navigation/spec.md` and the red tests listed in `tasks.md`.
