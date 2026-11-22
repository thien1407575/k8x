# Spec delta — cs-h5-findings

Only behaviour that changes. Ids refer to `design.md` section 1.

## ADDED / MODIFIED requirements

### Helm (CS-33, `k8x-helm` / `k8x-app`)
- **R-H5-1 (H5-1)** The helm ticket store keeps per-window state only for live windows: destroying a window drops its tickets and frees its epoch entry,
  so the store does not grow with the number of windows ever opened. A reload keeps the entry. The H4-3 compare is preserved: an epoch read before a window
  was destroyed never equals one read after, so a mutation prepared while the window was destroyed is still revoked.
- **R-H5-2 (H5-2)** A `KUBECONFIG` with no non-empty path (empty, or only path separators) is treated as unset: the child env gets the pinned absolute default
  kubeconfig. If no default can be pinned, a separator-only `KUBECONFIG` is refused before spawning (never passed to helm), with the existing static hint.
  A `KUBECONFIG` with at least one non-empty path is unchanged, whatever else it contains.

### Pinned, no behaviour change
- **R-H5-3 (H5-3, H5-4)** Comments state what the code does: the cached helm path is re-checked for existence only; `run_helm`'s `KUBECONFIG` check is a backstop of `helm_preflight`.
