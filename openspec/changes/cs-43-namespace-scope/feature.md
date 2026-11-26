# CS-43 — Feature: namespace scope for every kind

## User story
As someone browsing a cluster, I pick a namespace once in the title bar and every namespaced list I open uses it. I can also pick "All namespaces". The list I am looking at changes in place; I never end up with a pile of near-identical tabs.

## Behaviour
1. **Control.** Title bar, label `Namespace · <current>`. Enabled on Pods and every namespaced kind.
2. **Open it.** The full list is there at once (cached names first, the rest as soon as the cluster answers), `All namespaces` on top, a filter box focused.
3. **Choose.** The focused list tab switches namespace. Same tab, same position, same columns and sort. Its stored filter loses any `-n`/`-A` so header and rows agree.
4. **Next tab.** A kind opened from the sidebar or the palette uses the same namespace (already true since CS-27). Cluster-scoped kinds open once, pinned to all, and their tab label is just the kind.
5. **Cluster-scoped view.** On Nodes, Namespaces, ClusterRoles and similar, the control is greyed with `n/a · cluster-scoped` and says why. The same on the inspector of such an object.
6. **Inspector / logs / terminal of a pod.** The control stays usable and changes the Pods list behind it.
7. **Palette.** `:ns` shows `All namespaces` and the namespaces before you type. Choosing one changes the focused list in place.
8. **Header.** `<Kind> · <scope> · <count>`; the count is the rows shown, after any filter.
9. **Restart.** The namespace comes back with the restored tabs.

## Not in this change
Per-namespace counts in the dropdown; multi-select in the control (use `-n a,b` in the filter bar); a "Use as scope" action on a Namespace object (CS-48).

## Rules kept
#34 (no cluster or context ever travels with a namespace choice, agents included), #36 (no new dependency), #57 (icon buttons: aria-label, tooltip, ≥ 24px, focus ring), #55 (read-only: the scope is a read, allowed on a safe cluster).
