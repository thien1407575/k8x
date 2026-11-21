# cs-33-helm-topology — G2 reviews

## G2-33-1 (commits c543a0d red, ce38b59 green) — VERDICT: APPROVE-WITH-NITS

Reviewer: security-reviewer agent (Zone B), 2026-11-21. Suites re-run green: multidoc 33, topology 19, topology_net 14. Scope = Allowed files only; READ-ONLY tests untouched; A9 and A10 hold; Secrets refused; wire types carry no label/spec values; 16 MiB / limit=500 / per-kind timeout caps; no unwrap/panic/unsafe; no logging.

Carried into 33-2 (binding; the 33-2 planner adds red tests):
- **F1 LOW/MED (perf, tenant-triggerable)** `build_topology`: health scan is O(N·E) and the cap loop calls `edges.retain` per dropped node; 500 Services × 500 Pods ≈ 250k edges → seconds of sync CPU on a tokio worker. Fix: children adjacency built once (O(N+E)), batch victim drop + single edge filter; 33-2 glue runs `build_topology` in `spawn_blocking`. Test: 500 svc × 500 pod fixture completes under a generous bound.
- **F2 LOW** cap loop also drops non-root non-pod nodes once pods are exhausted — record in design.md §4 rule 7 (`omitted` counts pods only).
- **N1** unavailable root kind → `K8s { code: Unknown }`; document, prefer `Forbidden` on 403.
- **N2** `Graph::id` uses `{:?}` of `TopoKind`; switch to explicit `as_str()`.
- **N3** bare `\r` not treated as line end in multidoc (outside CRLF contract) — accepted.
