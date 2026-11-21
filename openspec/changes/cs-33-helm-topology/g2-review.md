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

## G2-33-2b — APPROVE-WITH-NITS (security-reviewer on Fable 5.2, 2026-11-21)

Round 1 (`ad3a092..1053ef7`): REQUEST-CHANGES — MED-1 reads never took a slot, so T4 (process cap) was not enforced.
Fix round (`1053ef7..dddda74`: 46cbd13, e84846b, ce9dfb7, ab85cf9, dddda74; Opus): separate read gate 4 app-wide / 2 per window (immediate `unavailable{busy}`, RAII release, independent of mutation slots) + `window_is_bound` re-check after `helm_reads.begin`; LOW-1 compact masked values + `tooLarge` cap; LOW-2 non-absolute `KUBECONFIG` fails closed before spawn; NIT-3 non-size split errors ⇒ `invalidOutput`. Design §1.2/T4 + tasks.md amended.
Round 2 verdict at dddda74: APPROVE-WITH-NITS. Gate covers every non-mutation spawn path (4 reads, 2 prepare reads, version probe); released on every exit path; no new leak surface. d2d296a (integrity-ack) does not weaken the assertion.
Coordinator re-ran at dddda74: `just check` 1782/1782 (1 leaky, pre-existing k8x-kube auth_wait) rc=0; `BASE_REF=ad3a092 just guard` zoneA=0, test-integrity OK; `just ui-check` 284 files / 2725 tests rc=0.

For 33-3 (UI): NIT-7 `HelmValuesResult` doc still says pretty-printed (now compact; fix Rust doc + regen); NIT-9 per-window read cap 2 — the release detail view must serialize helm reads per window or retry on `busy`, with a UI test for the busy state; NIT-5 render values keys as text only.
-> CS-H4: LOW-3 Windows HOME vs USERPROFILE kubeconfig divergence (unverified, R1 class); LOW-4 ticket issued just after reload hook dropped tickets (per-window generation); NIT-1 runner Io after grace reports a finished mutation as Failed; NIT-2 helm path cached for process lifetime; NIT-4 no `CREATE_NO_WINDOW`; NIT-6 dead `!value.is_object()`; NIT-8 misleading hint for relative KUBECONFIG; NIT-10 teardown hook order (unbind before cancel); execute consumes the ticket before LOW-2 / helm-resolution failure (fail-closed UX).
