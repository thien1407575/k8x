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

## Post-implementation — security review (Claude, 2026-11-12)

`security-reviewer` on `8403175..8f26b94`: **MERGE-BLOCKED on H1**, everything else Low/Info. Fixed red → green (red `76acf34`):

- **H1 (HIGH)** — ReDoS in log search: `compileSafeRegex` (CS-06, sized for ≤ 253-char names) still allows two unbounded quantifiers; on cluster-controlled 16 KiB lines `.*a.*b` is cubic (measured 18 s at 4 KiB) and `findMatches` re-ran over the whole ring on every batch, so the window never recovered. Now: regex mode matches only the first `MAX_REGEX_SUBJECT` = 512 chars of a line; `advanceSearch` is incremental (stable line numbers `n`, only appended lines are scanned) and bounded by `SEARCH_BUDGET_MS` = 50 ms per run; a run over budget stops that query for good and shows `search stopped: this pattern is too slow on these lines — simplify it`. Tests: `ui/src/lib/logs/search.hardening.test.ts` (6).
- **L1** — literal search rescanned the full ring per batch → fixed by the same incremental scan.
- **L2** — `flush_if_credit` recorded sent bytes after `Channel::send`; an ack winning the lock race was clamped away and credit leaked. `record_sent` now happens under the lock before the send (k8x-app has no test target — review only).

Follow-ups (not blocking):
- Regex search in a Web Worker with a hard timeout (would lift the 512-char regex prefix cap) — with the regex-Worker follow-up from CS-06.
- **L3** — lossy UTF-8 decode after the 16 KiB byte chunking can triple a line (≤ ~48 KiB; queue bound ~12 MiB) and splits multibyte chars at chunk edges; decode first, then chunk on a char boundary.
- **L4** — a `logs_start` in flight across a page reload can leave an un-acked orphan session holding cap slots and an apiserver stream until reconnect/window close; add a no-ack idle timeout.
- **I1** — owner check, per-window cap, credit/batch loop and teardown in `k8x-app` have no automated tests; move the pure parts to `k8x-core`.
- **I2** — reconnect-replace stops sessions another window opened on the new connection in the gap (same as watches).
- **I3** — a stop between `reg.insert` and the open signal can end a session without `ended {stopped}` (UI stays "starting"); make the first `select!` `biased` or send `ended` in the `Err` branch.
- **I4** — `SubscriptionRegistry::get` (beyond the allowed scope) reviewed: safe.
