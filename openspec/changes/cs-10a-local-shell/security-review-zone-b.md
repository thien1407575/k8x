# cs-10a — Security review, Zone B (security-reviewer subagent, 2026-11-14)

- **Round 1** (`a2bf730...9181d06`): CHANGES REQUIRED. Z1–Z7 were already satisfied.
  - MEDIUM M1: on Unix, a background job that holds the pty blocks the reader forever, so `Exit` is never sent, cap slots leak and the overlay stays.
  - MEDIUM M2: no regression test for the fix that stops `KubeconfigError` Display (with its file snippet) from leaking.
  - LOW: L1 (SIGHUP only; a recycled PID could be signalled), L2 (a failed spawn orphans the child), L3 (race on the cap of 16), L4, L5, L6 (relative `powershell.exe`), L7.
- **Round 2** (`e187205` + `2c39d79`): **APPROVE.** M1, M2, L1, L2, L3 and L6 are fixed.

Conditions and follow-ups (none block the merge):
1. **New LOW:** in the waiter, an error from `try_wait()` is treated as "reaped". Retry, or call a blocking `wait()`, before setting `reaped`.
2. **Linux/macOS CI must run** `background_job_holding_pty_does_not_block_exit` along with every Zone A `cfg(unix)` test.
3. **Open follow-ups:**
   - L4: an open racing a window stop can orphan a shell.
   - L5: `terminal_write` can block a pool thread when pty input is full.
   - L7: the exited-session sets are never pruned.
   - The same Zone A Display leak exists in `crates/k8x-kube/src/kubeconfig/mod.rs:101-106` and `crates/k8x-kube/src/client.rs:93-103`; reuse `kubeconfig_load`'s static mapping. Claude does this on a Claude branch.
4. **A1 is non-blocking for 10a.** Gate before CS-19/CS-20: `terminal_open`, `terminal_write` and `terminal_resize` must never be reachable from MCP, ACP or agent paths, or from a non-first-party webview. That means an explicit capability or `app_manifest` allowlist.
