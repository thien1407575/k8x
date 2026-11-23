# CS-29 design review (G1, DECISIONS #46). Scope: CS-29a

Reviewer: Opus 5.5 (interactive session 060af4bf), 2026-11-19.

## Maintainer design approval
- `mockup.html` and `ui-ux.md` (Nodes CPU/MEM columns, sortable usage, 29b/29c charts as context): maintainer approved 2026-11-19 "ok approve mockup". UI slices 29-3..29-5 may be armed once their red tests are committed (planner pass after 29-2 gen-types). The 29b/29c chart section is approved as a direction only; Q1-Q3 remain for the 29b G1.

## Technical rulings (Opus)
- The frozen Rust interfaces are accepted. They copy the CS-17 pattern: bounded `fetch_capped` (4 MiB / 5000 items), typed decode with no `serde_json::Value`, names re-validated, a metrics failure is `Ok` + `Unavailable` and never `Err`, and only a failing Node list is `Err`.
- Q4 accepted: % of allocatable, not of capacity, matching `kubectl top node`. Q5 accepted: `view.topNodes`/`view.topPods` stay `agentAllowed:false` while CS-20 is on hold.
- The 29-1 visibility change (`sample_state`, `decode_capped` → `pub(crate)`) is allowed, with no other edit to metrics.rs.
- 29-2 adds one IPC command, `resource_node_usage_list`. It is read-only, follows the `resource_pod_usage_list` shape, takes `resolve_cluster` window-binding authority, never auto-connects, and changes `bindings.ts` only through `just gen-types`.
- IA-29-a, the lifted CS-17 "no sort by usage" assertion in 29-5, is pre-acked. It is a semantic change required by the P2-2 scope (DECISIONS #42).
- Q1, Q2 and Q3 (29b charts, Prometheus target, range defaults) are NOT ruled here. They belong to the 29b G1. Current direction: no new dependency (hand-rolled SVG), and the kube API service proxy only, with no external URL.

## Security (design level, Zone B)
The input-trust table is correct. The metrics body is untrusted: it is capped, typed, never logged, and hints are static only. `clusterId` is checked against the window binding. There is no new capability, Tauri permission, outbound network or background task. `security-reviewer` must run on the 29-1/29-2 diff before merge.

## Conditions
- Red tests are at 5283689 (`node_metrics.rs`, `wire_node_metrics.rs`, read-only). Commits that only add tests (29-3 red tests) do not invalidate this approval.
- Any later edit to feature.md, ui-ux.md, design.md or specs/ invalidates this approval until the diff is re-reviewed. This includes edits made after the mockup approval.

VERDICT: APPROVED
Reviewed-Commit: b57b6ef
