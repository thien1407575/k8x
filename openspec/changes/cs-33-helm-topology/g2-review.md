# cs-33-helm-topology — G2 reviews

## G2-33-1 (commits c543a0d red, ce38b59 green) — VERDICT: APPROVE-WITH-NITS

Reviewer: security-reviewer agent (Zone B), 2026-11-21. Suites re-run green: multidoc 33, topology 19, topology_net 14. Scope = Allowed files only; READ-ONLY tests untouched; A9 and A10 hold; Secrets refused; wire types carry no label/spec values; 16 MiB / limit=500 / per-kind timeout caps; no unwrap/panic/unsafe; no logging.

Carried into 33-2 (binding; the 33-2 planner adds red tests):
- **F1 LOW/MED (perf, tenant-triggerable)** `build_topology`: health scan is O(N·E) and the cap loop calls `edges.retain` per dropped node; 500 Services × 500 Pods ≈ 250k edges → seconds of sync CPU on a tokio worker. Fix: children adjacency built once (O(N+E)), batch victim drop + single edge filter; 33-2 glue runs `build_topology` in `spawn_blocking`. Test: 500 svc × 500 pod fixture completes under a generous bound.
- **F2 LOW** cap loop also drops non-root non-pod nodes once pods are exhausted — record in design.md §4 rule 7 (`omitted` counts pods only).
- **N1** unavailable root kind → `K8s { code: Unknown }`; document, prefer `Forbidden` on 403.
- **N2** `Graph::id` uses `{:?}` of `TopoKind`; switch to explicit `as_str()`.
- **N3** bare `\r` not treated as line end in multidoc (outside CRLF contract) — accepted.

## G2-33-2a — APPROVE-WITH-NITS (security-reviewer, Opus 2026-11-21)

Reviewed: `001a4d0..68411d4` (b478e78, cacb6b7, 071aff1, 68411d4). Zone B only (zone-guard zoneA=0); no READ-ONLY test changed.
Verified: resolve_cluster first in all 3 commands; A8 batch gate + single-use window/cluster/connection-bound tickets, dropped on teardown (68411d4); Secrets refused at 3 layers; caps (2 MiB text, 50 docs, 200 nodes/600 edges); no unwrap/panic/unsafe; static errors; F1 O(N+E) under spawn_blocking; F2/N1/N2 fixed.

Findings (non-blocking, -> CS-H4 sweep; CS-H2 is already merged):
- LOW-1 `multidoc.rs` apply re-resolve falls back to namespace `default` for a body without namespace if a CRD changed scope between dry-run and apply -> fail closed (`Failed { unresolved }`).
- NIT-1 session uses `request.cluster_id` instead of the resolved id (identical today; pass the resolved id).
- NIT-2 `manifest.rs` `get_fetch_error` made `pub(crate)` beyond the allowed extraction (behaviour unchanged; accepted).
- NIT-3 EVD-cs-33-helm-topology-2a.txt note says stop_*_multidoc_tickets not wired; 68411d4 wired them (note stale).
- NIT-4 `fail_reason` string matching; dry-run not cancelled on window close (bounded, revalidated); mid-file `import type` in api.ts.
