# CS-22 workload ops - G2 whole-change security review

Reviewer: security-reviewer (G2, DECISIONS #46). Range `6f39b5d..015517d` (Rust src read fully; tests/UI skimmed).
Verdict: **APPROVE-WITH-NITS** (no BLOCKER, no HIGH).

## Checked, no finding
- F1 binding: all 5 cluster-scoped commands call `resolve_cluster` after `validate()` and before any lock/network (`workload.rs:59,93,134,175,244`); `node_drain_cancel` is window-label owner-only (`drain.rs:596`). `window_f1_guard.rs` inventory updated (RESOLVED 29 / OWNER_ONLY). No context switching: connection is `state.connections[resolved id]`, never kubeconfig current-context.
- Approval: undo/cordon/uncordon go through the CS-12 prepare -> server dry-run -> single-use confirm ticket path; drain is ticket-gated (`blocked_count == 0` only). Ticket binding = window + cluster + `Weak::ptr_eq` conn + epochs + TTL 300s + caps (2/window, 8 total); unknown/foreign/expired give one static refusal. `docs/agent/03-security.md` records "Confirm-only" (DECISIONS #50). Not reachable by MCP/ACP.
- Drain safety: uses `policy/v1` Eviction (PDB enforced by the API server, no DELETE, no re-list); uid precondition per pod; DaemonSet / mirror / terminating skipped; unmanaged and emptyDir blocked unless explicit options; 429 retried with doubling backoff, bounded by overall deadline <= 1800s, per-request 15s, cancel polled <= 50 ms; 403 aborts; pod cap 200, list cap 16 MiB; one running drain per cluster+node; cancel/close_window/close_cluster set the flag; node stays cordoned (documented).
- Undo: revision resolved only from history objects whose `ownerReferences.uid` equals the workload uid; ControllerRevision `data` must be exactly `{spec:{template}}`; `$`-key anywhere refused, `$patch` / `pod-template-hash` stripped, 256 KiB cap, equal-to-current refused, paused refused; patch built with `serde_json::json!` (no string concat) with `test /metadata/uid` guard; content-type overridden to json-patch.
- Input validation: node name / pod identities validated as path segments; cluster-sourced pod ns/name/uid fail closed; `timeoutSecs` 1..=1800; revision >= 1; scale <= 1000; cordon target must be exactly `v1/nodes` without namespace.
- Logging: tracing carries ids / names / counts / enum tokens only; no bodies, annotations, messages; narrow decodes drain annotation VALUES via `IgnoredAny`; error `message` never decoded; manual `Debug` for `DrainSession`. No `unsafe`; no unwrap/expect/panic in the new production paths (mutex poison recovered).
- Tauri/UI: no new capability, no `dangerouslySetInnerHTML` in `ui/src/components/workload`.

## Commit 5c8c2ac (IA-22-3-a) - does not weaken assertions
- `conn_for` `default_retry = false` is test-support only and now mirrors production (`auth/mod.rs:229`, pinned by `tests/no_default_retry.rs`). It makes fake-server sequences and always-429 routes observed exactly once, i.e. stricter and more faithful. No assertion changed.
- `drain_fake` defaults now fill only unscripted keys. Before, a scripted key was merged with the default as a second sequence entry, so the dry-run saw the script and the real eviction saw the default (masking real-eviction failures). Now the scripted reply/sequence is seen by both dry-run and execute (last repeats). Residual: a test that scripts a 429 solely for the dry-run now also sees 429 at execute; only matters if such a test then calls `execute` and expects success. Spot check (`drain.rs:642` prepare-only) fine. No weakening found.

## Findings

### LOW-1 - prepare dry-runs may exceed the 30 s budget on a full node
`crates/k8x-kube/src/drain.rs:376-481`: up to 200 sequential dry-run evictions share one `DRAIN_PREPARE_TIMEOUT` (30 s). On a slow API a 200-pod node returns `timeout` (fail-safe, nothing written, but unusable). Fix: raise budget to scale with pod count (e.g. `max(30s, 0.5s * pods)` capped at 120 s) or run dry-runs with small bounded concurrency.

### LOW-2 - undo "revision not found" is ambiguous when history is truncated
`crates/k8x-kube/src/mutation.rs` `undo_reviewed` / `rollout.rs:454-480`: LIST uses `limit=500` and ignores `metadata.continue`; in a namespace with >500 ReplicaSets/ControllerRevisions an owned revision beyond page 1 yields `revision_not_found()`. Fail-closed (safe) but misleading. Fix: surface a "history truncated" error when `continue` is present, or add a `labelSelector` from the workload selector (keep the owner-uid check).

### LOW-3 - field selector built from a loosely validated node name
`drain.rs:395-397` (`spec.nodeName={node}`) with `validate_node_name` allowing `,` `=` `!`. `ListParams::fields` is URL-encoded, and the preceding node GET 404s for any non-existent name, and real node names are DNS-1123, so no exploit; a name like `n1,metadata.namespace=x` could only narrow (AND) the pod set. Fix (hardening): additionally reject `,` `=` `!` `(` `)` in `validate_node_name`, or enforce DNS-1123 subdomain.

### NIT-1 - DaemonSet skip trusts controller `kind` only
`drain.rs:184`: a pod with controller kind `DaemonSet` is always skipped even if the DaemonSet is gone (kubectl only skips when it exists). Conservative direction (skips, never over-evicts); mention in docs.

### NIT-2 - `drainId` capability logged at debug
`workload.rs:208,263`: ticket ids are logged at debug, same precedent as CS-12 `confirm_id` (`mutation.rs:132`). Ticket is process-local, single-use, window-bound; acceptable, consider dropping in a future logging sweep.

### NIT-3 - cancel is not observed during an in-flight request
`drain.rs:757-761`: cancel is checked before each request and in backoff sleeps, not during a request (<= 15 s). Acceptable; document in the UI ("cancelling...").

### NIT-4 - rival execute consumes its ticket
`drain.rs:564-573`: a second execute for the same node consumes its single-use ticket before the `already_running` refusal; documented, user must re-preview. Consider checking `running` before removing the ticket.

## Security acceptance tests
Present: `tests/{drain,rollout,workload_ops}.rs` cover validation-before-request, ticket binding/expiry/single-use, uid-guarded bodies, dry-run flag in query+body, PDB 429 retry/timeout/cancel, `$`-directive/oversize/foreign-owner refusals, no-body-echo (MARKER) and F1 inventory in `window_f1_guard.rs`.
