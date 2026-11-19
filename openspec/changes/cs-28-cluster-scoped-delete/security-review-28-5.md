# CS-28 slice 28-5 — Fable 5.2 security review (DECISIONS #41)

Reviewer: `security-reviewer` subagent, model Fable 5.2, 2026-11-19. Read-only, doc-vs-code accuracy check.

- Pass 1 on f80a902: CHANGES_REQUESTED. Medium: the protected list omitted the system RBAC objects
  (`cluster-admin`, `system:*` clusterroles/clusterrolebindings, `k8x-kube/src/mutation.rs:349-362`). Low: "live
  discovery" overstated freshness (cache, `DISCOVERY_TTL` 300 s). Low: cite `k8x-kube/src/mutation.rs` too.
- Pass 2 on fix-forward 1359a21: **APPROVE**, no findings.
- Non-blocking note: the cluster-scoped RBAC preflight reports `Access::Unknown` on SSAR error/timeout
  (`k8x-kube/src/mutation.rs:453-457`); the API server still enforces on dry-run and DELETE.

VERDICT: APPROVE
