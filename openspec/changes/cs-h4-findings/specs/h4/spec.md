# Spec delta — cs-h4-findings

Only behaviour that changes. Ids refer to `design.md` section 1.

## ADDED / MODIFIED requirements

### Multi-document apply (CS-33, `k8x-kube` / `k8x-app`)
- **R-H4-1 (H4-1)** At apply time a document whose body carries no `metadata.namespace` is never applied into a guessed namespace: if its kind now resolves
  as namespaced it is reported `Failed { unresolved }` and zero requests are sent for it. Documents that carry a namespace (all namespaced ones, since dry-run
  injects the resolved namespace) are unaffected.
- **R-H4-2 (H4-2)** The apply session is handed the cluster id resolved from the window binding (DECISIONS #34), never the raw IPC value.

### Helm (CS-33, `k8x-helm` / `k8x-app`)
- **R-H4-3 (H4-3)** A helm mutation ticket is never left usable in a window whose tickets were dropped (reload) while the plan was being prepared:
  the prepare command compares a per-window epoch taken before its first helm read and, on a change, revokes the new ticket and answers `invalid` ("window reloaded — review again").
- **R-H4-4 (H4-4, H4-5)** A helm mutation execute checks everything that can fail without touching the cluster (cwd, helm located and version-checked, `KUBECONFIG` entries absolute)
  **before** the single-use ticket is consumed, without spawning any process (the first-use `helm version` probe still runs after `consume`, under the mutation slot); such a failure
  returns `failed{reason, hint}` and the ticket stays valid until its TTL. A relative `KUBECONFIG` yields a static hint that names the fix, on the existing `failed` reason (no new wire value).
- **R-H4-5 (H4-6)** When a MUTATION's helm exits 0 but a pipe reader had to be abandoned after the grace period, it is reported `succeeded`. Reads still fail on an abandoned reader
  (an empty stdout must never feed the rollback/uninstall risk summary). A non-zero exit is never hidden.
- **R-H4-6 (H4-7, H4-8)** On Windows the helm child is started without a console window. A cached helm path is re-validated (`is_file`) on each use and re-located / re-version-checked if it vanished.

### UI error surfaces (CS-32 / CS-33)
- **R-H4-7 (H4-13)** The topology, multi-document and helm hooks and the rollback dialog never render a rejected IPC value's free text (`message`, `path`, `reason`): the displayed string is chosen by
  `kind` (and numeric `code` for `k8s`) from static copy (`design.md` section 3); unknown shapes show "Request failed." (helm: "Helm request failed."). Rust-provided static `hint`s of `k8s` errors may be appended.
- **R-H4-8 (H4-14..H4-16)** The metrics history panel: `copyQuery` never updates state after unmount; at most 8 series are drawn and listed; an out-of-range timestamp renders `—`, never "Invalid Date".

### Pinned invariant (no behaviour change)
- **R-H4-9 (H4-12)** Every `hint` string the Prometheus history/discovery code puts on the wire comes from the static `prom_hint` table (guard `prometheus_hint_pin.rs`);
  the UI therefore keeps rendering `state.hint` verbatim.
