# cs-33-helm-topology — P2-5 Helm releases + topology + multi-document YAML

P2-5 of DECISIONS #42 (TASKS.md row "P2-5 Helm + topology + multi-doc YAML", currently "chưa tạo" — Opus edits that file). Rules this builds on: #31 (capped reads/decodes), #34 (agents never pick cluster/context; every window is pinned), #29 (product code never writes the user's kubeconfig; a credential-bearing temp kubeconfig is Zone A), #46 (two gates), #52 (Opus self-approves designs; the maintainer approves principles only), UXR-10 (topology never loads a whole cluster: a namespace is required, nodes are capped).

## What already exists (merged)

| Part | Where | Status |
|---|---|---|
| Single-object YAML view / SSA dry-run / single-use apply tickets, Secret masking, per-window ticket caps | CS-09 / CS-09b (`k8x-kube::manifest`) | merged |
| Mutation approval UX (prepare → confirm id → execute, typed-name confirm for destructive) | CS-12 / CS-22 / CS-28 | merged |
| Describe with controlling owner (`controlled_by`) | CS-08a (`k8x-kube::describe`) | merged |
| `k8x-helm` crate | — | empty P0 stub (`lib.rs` is a doc comment only) |
| Helm, topology, multi-document YAML | — | **this change** |

## Gaps this change closes

1. No Helm view: users cannot see which releases are installed, their values, rendered manifest or revision history without leaving k8x for a terminal, and cannot roll back from the UI.
2. No relationship view: "which pods back this Service / which Ingress reaches this Deployment / what owns this pod" needs several clicks and `kubectl` knowledge.
3. The YAML editor handles exactly one document; pasting a `---`-separated file (the normal shape of Helm output, `kustomize build`, vendor install manifests) is rejected.

## Scope

- **(a) Helm releases** for the window's pinned context: list, inspect (values, manifest, history), and — behind the existing approval UX — rollback (Mutating) and uninstall (Destructive, typed release name). Implementation: spawn the `helm` binary with fixed argv (design §1 explains why not release Secrets).
- **(b) Topology** of one namespace around a root (workload, Service, Ingress or Pod): `Ingress → Service → Pod`, `Deployment → ReplicaSet → Pod`, `CronJob → Job → Pod`. Pure graph builder in Rust; hand-laid-out layered SVG in the UI — **no graph dependency** (React Flow is not installed; Open question Q3).
- **(c) Multi-document YAML**: split a pasted/typed multi-document text, validate each document, dry-run all, show a per-document result, then apply — documents are applied one by one (no cross-document transaction) and every result is reported per document. Secrets stay view-only (refused).

## Non-goals

`helm install` / `upgrade` / chart repos / OCI / template rendering from chart sources; reading release Secrets directly (Q1); a user-configurable `helm` path (Zone A `k8x-config`, Q5); non-Secret Helm storage drivers (ConfigMap / SQL show an "unsupported storage" state); raw (unmasked) release values (never); file open / drag-drop of YAML (needs a Tauri capability, Zone A — Q9); topology over a whole cluster / across namespaces; EndpointSlice / Gateway API nodes (Q7); agent/MCP access to anything here (CS-19/20 are on hold; all new commands are `agentAllowed: false`); `docs/vi/*`, `bindings.ts` by hand, new dependencies of any kind.
