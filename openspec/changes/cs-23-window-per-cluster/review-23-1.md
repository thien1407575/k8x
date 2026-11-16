# Review 23-1 — WindowManager (Zone B)

Pipeline PASS 23:55 (worker exit=0, 650a7d9 green + 49ec1be evidence; just check 862/862; guard zoneA=0).
security-reviewer (Opus): **APPROVE** — tests untouched, 17/17, no unwrap/panic/unsafe/logging, fail-closed resolve
(NotBound / UnknownWindow / ClusterMismatch, no default-cluster path), labels Rust-allocated only, bounded counter.

Fixed by Opus in this commit: MINOR-1 doc comment (no `windows.maxParallel` setting); MINOR-2 `new()` clamps to MAX_WINDOWS.
Verifier MINOR (TASKS.md edit outside allowed files): accepted — master tracker sync is a workflow artifact.

## Binding requirements carried into 23-2a (spec + review MUST check)
- (a) Every cluster-bound command gets its cluster ONLY via one `resolve_cluster(&window, claimed)` helper calling
  `WindowManager::resolve(window.label(), claimed)`. `cluster_of()` is banned on command paths (no `unwrap_or`/claimed fallback);
  `window_f1_guard.rs` must assert this.
- (b) Lock: `lock().map_err(..)` → static error; copy `&str` with `to_owned()` before dropping the guard; never hold across `.await`.
- (c) Disconnect decision made under the same lock (or re-check `windows_bound_to(c).is_empty()` before teardown) — no race killing a shared connection.
- (d) Destroyed/reload hook runs `stop_window_*` even when `remove_window` returns `Released::default()` (unknown label).
- NIT-1 `InvalidLabel` may be used when `WebviewWindow` label fails `is_valid_window_label`.
- NIT-2 (23-3): strip Unicode Cf (bidi/zero-width) chars when building the window title.
