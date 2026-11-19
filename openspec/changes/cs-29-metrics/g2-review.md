# CS-29 G2 review (whole change 8b5df4b9..261502f)

Reviewer: security-reviewer subagent (Sonnet), headless ops tick 2026-11-20; Opus accepts.
Verification: EVD-cs-29-metrics-5 (51/51 slice tests, ui-check 1952/1952, guard OK).

## Zone B Rust (29-1/29-2) — clean
- No unwrap/expect/panic/unsafe in prod paths; no new deps; no body/secret logging.
- Metrics fetch via `decode_capped` (4 MiB frame cap, 5000-item cap, `USAGE_TIMEOUT`).
- Node names validated (`is_dns1123_subdomain`) on both sides; UI renders as text.
- Command: `clusterId` validated -> `resolve_cluster` (window binding) -> `connected()`; no auto-connect, no context switch; read-only. `view.topNodes`/`view.topPods` are user-only.
- Metrics API failure degrades to `state: unavailable`, rows still listed.

## App wiring vs OQ3 — matches
`NodesUsageTable` mounts only for `v1/nodes`; poller stops on unmount; `openOutcome` pre-check; usage sort scoped by `usageScopeKey`.

## Backlog (CS-H2)
1. LOW `node_metrics.rs node_usage_list`: no continue-token follow on `nodes.list` limit(5000); set `truncated` when `continue_` is present; no byte cap on Node list.
2. LOW `join_node_usage`: O(N*M) `find`; use a HashMap by name.
3. NIT `NoSample` -> `MetricsApiUnavailable` remap undocumented.
4. NIT `NodesUsageTable` rebuilds `extraColumns` per render.
5. NIT node copy reuses pod "no sample" text; no App wiring test (known follow-ups).

VERDICT: APPROVE-WITH-NITS
