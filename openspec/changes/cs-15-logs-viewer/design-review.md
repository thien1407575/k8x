# cs-15-logs-viewer — Design review (Claude, 2026-11-12)

Reviewed: `feature.md` + `ui-ux.md` (commit `6e2166e`), against `proposal.md`/`design.md`/`tasks.md`/`specs/` (commits `38a3910` + `8f1a9ae`), the committed acceptance tests, `ui-shell.md` §3/§9/§13.3/§14 and `ipc-contract.md` §7.2/§11.7/§15.
Reviewer: Claude (architect), per DECISIONS #28. Implementer: OpenCode (Zone B+C).

## Assessment

- Every committed test is indexed to B1–B14 (feature §3.1, names only — concise as requested). Untested parts (scroll-driven follow, Rust pump batching/RSS, reload/disconnect cleanup, confirm screenshots) map to EVD-cs-15-2/3/4.
- Security posture is right: DNS-1123 validation before any request (0-request tests), caps 8/cluster + 16/window, ack clamped by `CreditWindow`, foreign-window ids are no-ops, bounded memory (credit 256 KiB + 256-line queue per session), Channel delivery is webview-scoped (fixes CS-18b LOW-3 for logs), ANSI/OSC/C0/C1/bidi sanitized in linear time, text-only rendering, `PodContainers` carries only name/kind/restartCount, no log content in errors or tracing, regex only through `compileSafeRegex`.
- Rulings Q1–Q7 recorded verbatim (feature §9.1). The Q7 Zone A amendment is merged (`c365c70`, docs/agent/02-conventions.md interim window-scoped rule).

## Notes the implementer MUST follow

1. N1 (feature §9.2): the tasks.md test-count table is wrong (log_stream.rs has 18 tests; Rust total 209). Correct it when ticking; the committed tests are authoritative.
2. The new IPC line pump lives in `log_stream.rs`/`k8x-app/src/logs.rs` — do **not** reuse CS-04 `pump_lines`/`emit_line`, and do not change CS-04 `stream_logs`/`LogRequest` bodies.
3. Ack accounting: credit is released only by `logs_ack` from the owning window; never trust `bytes` beyond what is outstanding; stop reading (do not buffer or drop) when the window is exhausted.
4. `stop_window_logs` on both PageLoad Started and Destroyed, `stop_cluster_logs` on disconnect and on reconnect-replace — same pattern as CS-06 `stop_window_watches`.
5. `crates/k8x-kube/src/client.rs` is now Zone A (`zones.toml`): do not touch it.

VERDICT: APPROVED
Reviewed-Commit: 6e2166e9ec90d5152fa2f5ed48d16e39ca242087
