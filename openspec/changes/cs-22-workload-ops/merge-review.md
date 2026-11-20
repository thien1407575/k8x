# CS-22 merge into p1-integration — security review (Zone A)

Date: 2026-11-20. Merger: Opus (conflict resolution). Reviewer: security-reviewer (Fable 5.2), read-only.

## Verdict: APPROVE-WITH-NITS (0 BLOCKER / HIGH / MED)

Hand resolutions reviewed:
- `docs/agent/03-security.md` (Zone A): union — HEAD CSP (CS-H2-3) + CS-28 ClusterScopeProof line kept; CS-22 "writes only via capped senders, Confirm-only after dry-run (DECISIONS #50)" added. No rule lost.
- `docs/vi/DECISIONS.md`: #50 = CS-22 Confirm-only ops; CS-28 protected list renumbered #51 (was committed as #50 in 35594d9).
- `crates/k8x-app/src/mutation.rs`: G2 M1 — only `namespace.is_none() && Delete` takes the CS-28 cluster path; everything else goes through `request.validate()` (fails closed on missing namespace except cordon/uncordon on core v1/nodes). Execute path builds `/api/v1/nodes/<name>` via `collection_path()`.
- `window_f1_guard.rs`: union, 31 names; all 5 CS-22 commands resolve the window binding first.
- UI: `MutationDialog` `clusterScope = ops === undefined && ns-less` (CS-22 ops shell never shows cluster-delete copy); cluster delete always needs typed `delete`. App cluster rows render CS-28 cluster Delete + CS-22 NodeActions.
- 5c8c2ac (headless 22-3 fix): test-only, no assertion changes.

## Deferred to CS-H2
- L1: pin the M1 routing invariant (source-lint in k8x-core/tests + kube unit tests: validate() refuses ForceDelete/Scale/Restart/Undo × namespace None, cordon on non-node GVR).
- L2: compute the cluster-delete phrase from the actual action (or narrow `MutationDialogOps.action` to undo|cordon|uncordon).
- N1: add `".drains."` to `LOOKUP_MARKERS` in window_f1_guard.rs.
- N2: update doc comments in k8x-app/src/mutation.rs (ns-less cordon uses the namespaced prepare path).
- N3: note "formerly #50" on DECISIONS #51.

## IA-22-merge-a — registry.top.test.ts tail pin (integrity ack)

Semantic merge conflict: CS-29a `registry.top.test.ts:35` pinned the workbench trio as the last 3 ids, while
cs-22 (D12, IA-22-4-e) appends 4 workload ids last. RULING (Fable 5.2 security-reviewer, delegated by maintainer
2026-11-20): option (a) — pin the trio as `ids.slice(-7, -4)`; header comment lines 11-12 updated to match. No
change to `registry.ts` or any other test. Order carries no safety invariant (agent refusal is per-descriptor
`agentAllowed`/`mutating` in dispatch; keybindings resolve by id). The CS-22 block stays pinned as the last 4 by
registry.workload.test.ts / newWindow.test.ts. Escalate if any other assertion must change or `just guard` refuses.
