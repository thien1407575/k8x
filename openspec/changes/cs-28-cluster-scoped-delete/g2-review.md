# G2 review — CS-28 cluster-scoped delete (8b5df4b..838ed7d)

Reviewer: security-reviewer subagent (Zone B checklist DEV-WORKFLOW §4.2–4.3), 2026-11-19. Gate owner: Opus (self-approve per maintainer 2026-11-19).

VERDICT: APPROVE-WITH-NITS — merge into ai/cc/p1-integration (backend + components; fails closed, no UI surface reaches the cluster path yet).

Verified: ClusterScopeProof scoping (namespaced kinds refused, discovery-exact GVR, delete verb, protected list), Delete-only cluster path,
D6 response namespace check, name/path injection guards, static errors, caps/timeouts, no unwrap/expect/panic/unsafe, test integrity
(CS-12 tests untouched; ca2c727 format-only), e2e 28-4 on Kiri PASS, just check 1041/1041.

Follow-ups:
- M1 (merge-semantic with cs-22, blocks whichever lands second = cs-22): k8x-app/src/mutation.rs routes every `namespace.is_none()`
  request to the Delete-only cluster path, which refuses cs-22 node cordon/uncordon. Fix in cs-22 at its merge: take the cluster
  branch only when `namespace.is_none() && action == Delete`. MutationDialog.tsx textual conflict: keep the CS-28 rule (typed phrase only
  for clusterScope && delete); cordon/undo stay Confirm-only. Check clusterActionsFor/ResourceActions scope="cluster" do not hide cs-22 node buttons.
- L2: UI treats namespace "" as cluster-scoped, backend refuses Some("") -> normalize "" to null before IPC in the wiring pass.
- L3: Wiring pass (tasks.md 28-3) still open -> queued as slice 28-3w; gets its own G2 look.
- L4: protected-list policy (Q1) has no docs/vi/DECISIONS.md entry -> add with the wiring pass merge.
Info (accepted, CS-12 trust model): typed confirm UI-only; no read-only gate / audit sink on mutation path (pre-existing).
