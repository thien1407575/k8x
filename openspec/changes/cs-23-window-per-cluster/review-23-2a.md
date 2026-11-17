# CS-23 slice 23-2a review (Zone B)

Diff: 90550b4..8efc994 (green 03d9754, evidence 8efc994). Guard vs ai/cc/p1-integration: exit 0 (test-integrity OK).
Reviewer: security-reviewer (Opus), ratified by Opus (interactive 060af4bf), 2026-11-17.

## Verdict: APPROVE

Verified:
- Every touched file is on the allowed list; only the 3 RED STUB bodies changed in k8x-core/src/window.rs.
- Tests not weakened: `git diff e177141..8efc994 -- crates/k8x-core/tests/` is empty. just check 884/884.
- F1: all 23 commands call `resolve_cluster` before any lookup and use the resolved id afterwards; terminal_open uses the binding, not `contextName`; cluster_disconnect uses atomic `disconnect_window` (a foreign id fails closed).
- port_forward_list is owner-only; resource_unwatch gained an owner check.
- Fixed error messages, no new tracing, Mutex poisoning maps to IpcError::Invalid, guard never held across .await, no unwrap/unsafe/new deps.

## Binding requirements for 23-2b (MUST close before 23-3 creates cw-* windows)

1. MAJOR-1 (commands.rs:226-245, cluster_disconnect): the orphan decision and the teardown are not atomic. A concurrent cluster_connect of another window to the same cluster can be torn down (shared-connection kill / DoS, violates review-23-1 (c)). Fix: hold `pending_connects` from before `disconnect_window` through `connections.remove`, or re-check "no window bound" under the `connections` lock before removing.
2. MAJOR-2 (commands.rs:165-169, cluster_connect): `shares_cluster` is evaluated after `drop(pending)`. Compute it right after `bind_window`, inside the commit section, and use `replaced.is_some() && !shared`.
3. MINOR-1 (commands.rs:155): `BindOutcome` is discarded. On rebind A->B: stop old-cluster sessions before the new binding takes effect (OQ-10) and drop A if orphaned (it otherwise leaks with exec-plugin credentials). Add `#[must_use]` to `BindOutcome`.
4. MINOR-2 (cluster_list, commands.rs:275): returns all windows' connections. Filter to the caller's binding (23-2b or 23-3) or record the exposure as accepted.
5. OQ-7 reuse / OQ-2a-5: under `pending_connects`, check for an existing live connection held by another bound window BEFORE `ClusterConnection::connect_with`.

## Nits (fold into 23-2b)
- NIT-1 state.rs:99-103 + window.rs header: document `windows` as a leaf lock (never held while acquiring another lock) instead of the stated order.
- NIT-2 resource_unwatch: return the same result for foreign and unknown ids (no existence oracle).
- NIT-3 debug logs in manifest.rs, mutation.rs, pod_exec.rs, port_forward.rs log `request.cluster_id`; switch to the resolved id.
