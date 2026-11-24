# Security review — CS-37-2 safe cluster app wiring (Zone B)

## Round 0 (initial review)

Reviewer: `security-reviewer`. Scope: `git diff 83a5d35..6422e04` (ecbb309 app wiring, Sonnet; 6422e04 Zone A test-module follow-up, Opus).
Inputs: design.md §1/§3, tasks.md "## 37-2", design-review.md (A1-A10), review-37-1.md carry note.
zone-guard (base 83a5d35): 14 Zone B files + 1 Zone A file (`crates/k8x-config/src/safe_cluster.rs`, see I-5).

## Findings

### M-1 (Medium) — `refresh` stores a stale load AFTER releasing the settings lock (guard can be reopened on a just-flagged cluster)

`crates/k8x-app/src/safe_cluster.rs:82-96`. The owned `write_lock` guard is moved into the blocking closure (`let _held = guard;`, line 86) and dropped when the closure returns. `store_load(state, load.clone())` (line 94) then runs after the `.await`, outside the lock. The doc comment (line 78) says "a concurrent set can never be overwritten by a stale read". The code does not do that. `run_change` does it correctly: it calls `store_load` at line 275 and only then drops `held`.

Exploit or mistake scenario:
1. Window A calls `safe_cluster_list`. Every window re-runs it on each `SafeClusterChanged` event and on mount, and `cluster_connect` (`commands.rs:222`) calls `refresh` too. A's blocking task reads the OLD config (prod not safe) and releases the lock.
2. Window B's `safe_cluster_set {prod, safe: true}` takes the lock and writes. It stores the new index, tears down prod's shells and tickets, and returns.
3. Window A's `refresh` resumes and calls `store_load(old)`. The index now says "not safe".

Result: `require_writable` returns `Ok` for prod, so apply, delete, drain, helm, exec and terminal all go through. The UI shows the cluster as safe, because B's list and the next re-read come from the file. This lasts until the next refresh, which is also the next window event or connect, so it is reachable in normal multi-window use. The reverse interleaving only leaves a stale "safe" index, which fails closed.

Fix: return the guard from the closure (as in `run_change`/`config_set`) and call `store_load` before dropping it. An alternative is a monotonic generation in `SafeClusterIndex`, where `store_load` ignores a load older than the current one. Add a comment that `store_load` must happen under `write_lock`.

### M-2 (Medium) — open/teardown race leaves a live shell on a cluster that just became safe

- `crates/k8x-app/src/terminal.rs:99` (guard) .. `:187` (`sessions.insert`)
- `crates/k8x-app/src/pod_exec.rs:50` (guard) .. `:104` (`still_current`)

`terminal_open` and `pod_exec_open` check the guard, then await a long step: shell spawn or the exec websocket handshake. Only after that do they register the session. If `safe_cluster_set` / `safe_cluster_set_auto_detect` runs `teardown_context` during that window, then:
- `stop_cluster_terminals` (terminal.rs:373) does not see the session yet;
- `close_cluster` does not see the pod exec yet;
- the open then completes and returns a live, write-capable shell for the flagged cluster.

Design-review excludes only "in-flight mutations are not recalled". A shell is a persistent write channel, not an in-flight request. The threat-model row "Open shell keeps writing after flag-on" (design §3.4) covers exactly this case.

Why a re-check is enough: `run_change` publishes the new index (line 275) before teardown, and both sides use mutexes. So either teardown sees the registered session, or a guard re-check after registration sees the new flag.

Fix:
- `pod_exec_open`: add a `crate::safe_cluster::require_writable(...)` check with the resolved cluster id to the existing `still_current` check, which already closes the session and returns an error. Better: return the `SafeCluster` refusal so the UI shows the right copy.
- `terminal_open`: after the `sessions.insert` block (before publishing `id_slot`), call `require_writable` again on `owner_context`. On refusal, remove the owner, `manager.close(id)` in `spawn_blocking`, and return the refusal.

Tickets are not affected: a ticket created by a racing prepare cannot execute, because every execute is guarded.

### L-1 (Low) — teardown decision and guard use different kube cluster names

`crates/k8x-app/src/safe_cluster.rs:299` (`merge_pairs(kubeconfig_pairs(), known)`) and `:142`.
- `became_safe` (and `weakening`) are computed with the kube cluster names read from the kubeconfig now.
- For connected contexts, the guard uses the name recorded at connect.

If the kubeconfig changed after connect (for example, cluster renamed from `prod-eu` to `eu1`), turning auto-detect on can leave the guard refusing new writes while the teardown skips the context. Its open shells then stay alive.

Fix: merge `known` first (connected contexts evaluated with the names the guard uses), then the kubeconfig contexts. As a simpler belt-and-braces option, also tear down every connected context that is safe after the change.

### L-2 (Low) — kubeconfig read error at connect silently disables cluster-name detection

`crates/k8x-app/src/safe_cluster.rs:105-116`, `commands.rs:223-224`. `kube_cluster_name` returns `None` both for "no cluster name" and for "kubeconfig unreadable / task failed". Detection then falls back to the context name only. That is fail-open for clusters that are only recognisable by their cluster name. In practice the connect itself read the same kubeconfig moments before, so this is unlikely.

Fix (optional): have `kubeconfig_pairs`/`kube_cluster_name` return a `Result`, and on error skip `record_connected`. The guard then refuses with `unavailable` until a reconnect, or until the next `refresh` re-reads and records the name.

## Info

- I-1 Carry note from 37-1 (transient `Empty` during `write_atomic(backup)`): satisfied in-process.
  - Every `settings.json` writer holds `settings.write_lock` across the write: `config_set` and `config_reset` (settings.rs:230/268) and the safe set path (`run_change`).
  - Every safe-cluster reader runs `load_safe_cluster` under the same lock: `refresh` and `apply_change`.
  - `windows_shell_setting` and `config_get` are plain reads and do not touch the index.
  - A second app instance writing the same file is not covered (cross-process). Accepted as Info; a user with file access can edit the flag anyway (design §3.4 residual).
- I-2 `run_change`: if the blocking task's join fails after the setter has written (line 264), the function returns `task_failed` with no `store_load` and no teardown. Practically unreachable: `apply_change` contains no panicking calls. The index stays on the old load until the next refresh. Consider calling `refresh` on that path.
- I-3 `known` (connected contexts) is snapshotted before `write_lock` is acquired (line 253). A context connected in between is not part of `became_safe`. That context's `cluster_connect` then runs `refresh` after the set, and M-1's fix makes that refresh correct.
- I-4 `SafeClusterIndex.clusters` entries are never removed on disconnect. This is harmless: writes also need a live connection, and a reconnect overwrites the entry.
- I-5 6422e04 touches Zone A (`crates/k8x-config/src/safe_cluster.rs`). It only removes the clippy `#[allow(unwrap_used, expect_used, panic)]` from the `#[cfg(test)]` module. The commit is Opus co-authored, and clippy `--all-targets -D warnings` stays clean. It has no production effect. Opus should note it in the 37-1 record (#41).

## Checklist results

1. **Guard first / fail closed.**
   - All 12 GUARDED commands call `crate::safe_cluster::require_writable(...)?` with the resolved id, on the line right after `resolve_cluster(`. Nothing comes before it except pure boundary validation and the window-binding lock. That covers manifest dry-run/apply, mutation prepare/execute, drain prepare/execute, multidoc dry-run/apply, helm prepare/execute, `pod_exec_open` and `terminal_open`.
   - The guard is sync, with no I/O. It fails closed in each case:
     - poisoned lock: `unavailable`
     - missing context entry: `unavailable`
     - index not loaded: `unavailable`
     - `Invalid`: `configInvalid`
     - refresh task failure: `Invalid`
     - no settings directory: defaults (auto-detect on; no overrides can exist).
   - Whole command surface checked (83 tauri commands). The unguarded commands that can write or affect state, each by design:
     - `port_forward_start` / `service_port_forward_start` / `port_forward_stop`: port-forward is allowed (design-review).
     - `pod_exec_write` / `resize` / `ack` / `close` and `terminal_write` / `resize` / `ack` / `close`: session-scoped; the sessions are torn down by D-6, subject to M-2.
     - `node_drain_cancel`: only stops a drain.
     - `config_set` / `config_reset`: cannot touch `safeCluster.*` (D-1).
     - `layout_*`, `window_*`, `cluster_connect` / `disconnect` / `cancel`, `logs_*`, `resource_unwatch`: local or session state.
     - `resource_mutation_access` / `workload_ops_access`: SSAR, not a write.
     - `secret_reveal`: a read under CS-24 rules.
   - No write command is missing. `safe_cluster_guard.rs` pins the partition and the guard order.
2. **Lock vs reader:** see I-1. The new defect in the same area is M-1.
3. **`IpcError::SafeCluster`** carries only `contextName` (the kube context, not a secret per design §3.2) and a typed `reason`. It has no server URL, kubeconfig path, credential or body. New tracing is outcome/count only:
   - `safe_cluster_list` / `safe_cluster_set` at debug;
   - the audit-failure and emit-failure warnings are static strings;
   - `stop_cluster_terminals` logs a count at debug.

   The audit line is the 37-1 `json_line` (serde_json, context name only).
4. **Agent reachability.**
   - `safe_cluster_list` / `set` / `set_auto_detect` are settings-only: no `resolve_cluster`, no connection, no network. They are reachable only through the Tauri IPC of the app's own webviews.
   - `capabilities/default.json` (Zone A) grants only event listen/unlisten to `main` and `cw-*`.
   - `k8x-mcp` / `k8x-acp` are stubs (CS-19/20 on hold), so no agent surface exists today.
   - D-8 carry-forward still applies: when those surfaces land, set/auto-detect must be `agentAllowed:false` and absent from tool lists, and 37-3a must register `cluster.toggleSafe` with `agentAllowed:false`.
5. **Teardown:**
   - `stop_cluster_terminals` collects and removes owners under the session lock, then closes them in `spawn_blocking`. It is idempotent; a later `terminal_close` simply finds nothing.
   - Ticket stores are revoked.
   - Race issues: M-2 and L-1.
6. **`pub(crate)` on `SettingsState::handle`, `SettingsHandle`, `SettingsHandle::store`:** crate-internal only. The fields stay private, nothing is exported to IPC/specta, and the new callers follow the documented blocking-task rule. No widening of the attack surface.
7. **No unwrap / expect / panic / unsafe** in the new production code. Poison is handled with `unwrap_or_else(PoisonError::into_inner)` in the index writers and as `unavailable` in the guard. No new dependency (no Cargo.toml / Cargo.lock change). `bindings.ts` is generated.

## Tests run

- `CARGO_BUILD_JOBS=2 cargo clippy -p k8x-app -p k8x-core -p k8x-config --all-targets -- -D warnings`: exit 0, clean.
- `CARGO_BUILD_JOBS=2 cargo nextest run -p k8x-config -p k8x-core`: 660 run, 660 passed. This includes `safe_cluster_guard.rs` (partition, guard-first, no guard in NOT_GUARDED, sync header) and `window_f1_guard.rs`.
- Not run: optional `just it safe_cluster` on Kiri.
- Coverage gap: no test covers M-1 or M-2. k8x-app has no test target. If feasible, add a pure helper or a static source test, e.g. assert in `safe_cluster_guard.rs` that `refresh` calls `store_load` before the guard drop, and that the open commands re-check the guard after registration. Otherwise cover it with an e2e test.

Round-0 verdict: CHANGES_REQUESTED (Reviewed-Commit: 6422e04)

## Fix round 1 and re-review (Opus, Zone B)

Fix commits: fb20314 (app: M-1, M-2, L-1, L-2), 1f65cb2 + a978e3f (static pins in `crates/k8x-core/tests/safe_cluster_race_pins.rs`), plus the re-review pin commit that follows this file.

| ID | Status |
|---|---|
| M-1 | Fixed. `refresh` returns the `write_lock` guard from the blocking task and calls `store_load` before `drop(held)`; join failure stores `Invalid` (fail closed). Pinned: `refresh_stores_the_index_under_the_settings_lock`. |
| M-2 | Fixed. `terminal_open` / `pod_exec_open` re-check the guard after the session is registered and before the id is published; on refusal the session is unregistered/closed and the typed `SafeCluster` refusal is returned. Pinned: `terminal_open_rechecks_after_registration`, `pod_exec_open_rechecks_after_registration`. |
| L-1 | Fixed. Effective-change decisions merge the connected contexts first (`merge_pairs(known.to_vec(), &kube)`); the returned list keeps kubeconfig order. |
| L-2 | Fixed. `kube_cluster_name` returns `Result`; on error `cluster_connect` calls `forget_connected`, so the guard refuses (`unavailable`) until a reconnect. |

Deviations from the round-0 fix suggestions (both ratified by Opus):
1. The pins live in a new Zone B test file (`k8x-core/tests/safe_cluster_race_pins.rs`), not in `safe_cluster_guard.rs`, because that file is Zone A and a Zone B fix round must not edit it.
2. The M-2 re-check goes through `safe_cluster::recheck_writable_after_register`, a one-line delegate to `require_writable` (pinned by `recheck_helper_delegates_to_the_guard`), so the re-check site is greppable and distinct from the guard-first line.

Re-review findings (0 High, 0 Medium, 3 Low), all resolved in this round:
- LOW-1: the delegate is a name the Zone A negative inventory in `safe_cluster_guard.rs` does not know, so a future call from a NOT_GUARDED command would not be caught there. Mitigated in Zone B by `recheck_helper_has_exactly_two_callers` (only `pod_exec.rs` and `terminal.rs`, plus the definition). **Zone A follow-up (CS-H2):** teach `safe_cluster_guard.rs` the post-register re-check and drop the alias.
- LOW-2: L-1/L-2 fixes had no pins. Added `cluster_connect_forgets_the_context_on_kube_read_error` and `apply_change_merges_known_pairs_first`.
- LOW-3: `safe_cluster_race_pins.rs` was missing from the 37-2 file list in tasks.md. Added.

Tests: `CARGO_BUILD_JOBS=2 cargo test -p k8x-core --test safe_cluster_race_pins`: 7 passed. `cargo fmt --check` clean. The earlier `just check` failure on this branch was the cargo-deny advisory RUSTSEC-2026-0594 (cookie), fixed on `ai/cc/p1-integration` by 54f8412; not touched by these commits.

VERDICT: APPROVE
Reviewed-Commit: a978e3f7c271cbc81b90482c576a9ec260ba9abc
