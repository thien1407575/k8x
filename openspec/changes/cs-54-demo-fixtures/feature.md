# CS-54 — Feature: a demo you can review

**Who:** the maintainer and the agents that review Phase 4 slices in the browser (`VITE_K8X_DEMO=1`, `vite preview`). Not end users of the desktop app.

## Behaviour
1. **Open the demo on any day** — every "Age" in a table equals "Created" in the inspector, for every kind.
2. **Open a pod** — the list says `1/2`, the inspector shows `api` (not ready, OOMKilled last state), `istio-proxy` (ready) and the `migrate` init container; Raw JSON and Environment show the same containers and IP.
3. **Open Deployment `payments-gateway`** — it is degraded (1/3, `ProgressDeadlineExceeded`, Warning events), its Topology shows Service → Deployment → ReplicaSet → three Pods, two of them red.
4. **Browse every kind** — Role with rules, Binding with subjects, Ingress with hosts/paths, a failing Certificate `pay-tls`, a cordoned Node `node-c`, three nodes, a Job and a CronJob, PV/PVC pairs, ServiceAccount, Namespaces with counts.
5. **Helm** — a deployed and a failed release with history and masked values.
6. **Try the write flows** — Scale/Restart/Delete (type `delete`), Cordon/Uncordon/Drain (the drain dialog lists evicted pods and a PDB-blocked pod), YAML dry-run → apply, port-forward (a chip with `127.0.0.1:<port>`), terminal (a banner saying it is simulated). Each ends in the real "success" UI. Nothing changes in the tables afterwards; the product says so ("Demo data — changes are simulated").
7. **Context** is `kiri-dev`: not a safe cluster, so writes are enabled (#55 untouched).

## Not in this change
Real clusters, real IPC, a stateful demo, new UI beyond one strip.

## Invariants
- Demo mode never reaches a real build: a Tauri window with the flag still talks to the backend.
- No secret-looking data, ever.
- Pinned CS-13a/16/21 fixtures and their tests are not edited.
