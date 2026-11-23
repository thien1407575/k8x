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

## G2 round 2 — wiring pass 28-3w (7a82970..4b462d7), 2026-11-20
Reviewer: Sonnet security-reviewer (headless tick). VERDICT: APPROVE-WITH-NITS (0 BLOCKER/HIGH/MED).
- scope="cluster" only when namespace is null/""; namespaced targets keep registry.dispatch with namespace; clusterActionsFor = delete only.
- One MutationDialog (dry-run + typed confirm); registry `resource.delete` still requires namespace (Q4 palette closed); protected refusal enforced by backend (D4), UI check is a hint.
- L2 fixed: `ipcTarget` (mutation.ts) rewrites only namespace === "" to null; real namespaces pass through; applied to access + prepare.
- Q3 pin reset via registry `workbench.switchNamespace` `*` (source menu) only when the deleted namespace equals the pin.
- Only new test files (App.clusterDelete.test.tsx, mutation.normalize.test.tsx); vitest 27/27 on those files.
NITs -> CS-H2: (1) openMutation treats missing namespace as a cluster claim — add a pin that the backend refuses a namespaced kind with "" (mock mode shows Delete); (2) inspector cluster-scope button shows for any null-namespace target (backend is the gate, matches D1); (3) EVD-6 is a text transcript (EVD deferred, #32).
L4 (DECISIONS entry for the protected list) is added on integration at merge time.
