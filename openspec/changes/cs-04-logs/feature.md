# cs-04-logs — Feature description

- **Surfaces:** CLI only (`k8x logs`). No `ui/` file is in this change's Allowed files (`tasks.md`), so no `ui-ux.md` is required.
- **Depends on:** CS-02 (`ClusterConnection::connect`, `default_namespace`, `map_kube_error`, exit-code contract — `design.md:3`), CS-03 (`tokio::select!` + `ctrl_c` cancel pattern reused for `-f` — `commands.rs::run_logs`).
- **Source of truth:** `proposal.md`, `design.md` (frozen interfaces + error table + threat model), `tasks.md` (Allowed files, DoD, Claude review notes), and the **committed tests** listed below. No spec deltas: `openspec/changes/cs-04-logs/specs/` does not exist and `openspec/specs/` is empty.
- **Baseline for this doc:** `HEAD = 699f4f0` ("test(k8x-kube,k8x-cli): CS-04 security review regression tests + stubs [red]", 13 failing tests) on branch `ai/oc/cs-04-logs`. The fix-round **implementation is in flight in the worktree** (uncommitted edits to `crates/k8x-kube/src/logs.rs` and `crates/k8x-cli/src/commands.rs`), therefore code references to those two files use **symbol names, not line numbers**; line numbers are used only for files the fix round does not touch.
- **Committed tests:** `crates/k8x-kube/src/logs.rs` (`#[cfg(test)] mod tests` — 16 unit tests), `crates/k8x-kube/tests/logs.rs` (2 integration tests, `K8X_E2E` gate, lines 12-66), `crates/k8x-cli/src/commands.rs` (`#[cfg(test)] mod tests` — 6 CS-04 unit tests + the dispatch test `planned_commands_report_not_implemented`).
- **Evidence:** `evidence/EVD-cs-04-1.txt` (kind run: tail, 404, usage, follow), `evidence/EVD-cs-04-2.txt` (`just check`, `just it logs`, `just guard`).
- **Template:** `docs/agent/templates/feature.md` — introduced by commit `52016f1` on branch `ai/cc/design-gate`, which is **not** an ancestor of this branch (`git merge-base --is-ancestor 52016f1 HEAD` → NO); read via `git show 52016f1:docs/agent/templates/feature.md`.
- **Status:** no further code until Claude approves this doc. A **security fix round** (Claude `security-reviewer`, CS-04) is agreed and its regression tests are already committed: findings **M1, M2, L1, L2, L3, L4**, implemented inside the Allowed files (`logs.rs`, tests, `commands.rs`) in a separate `fix(k8x-kube,k8x-cli): …` commit, one test per finding, frozen signature `stream_logs(conn, req, on_line: FnMut(&str))` unchanged, no new dependency. **L5 is deferred** to a follow-up entry in `tasks.md`. Items tagged `[pending fix round — <id>]` describe the **target** behaviour: the test is committed and currently red, the implementation is not yet committed. Where today's shipped behaviour differs, the difference is stated.

## 1. Goal (1–3 sentences)

A cluster operator can stream a pod's logs from the k8x CLI — `k8x logs POD` with tail / follow / previous / timestamps / since / container / namespace / context options — and gets raw log lines on stdout plus actionable error messages (what broke + why + next step, PRINCIPLES D7) instead of raw apiserver bodies. Names supplied by the user are validated before they reach the API URL, and hostile or malformed log bytes can neither kill the stream nor exhaust memory. The same `stream_logs` becomes the reusable log primitive for the later UI Logs activity and MCP `get_logs` tool (`proposal.md:5`), without this change shipping either.

## 2. Users & entry points

- **Who:** cluster operator / developer in a terminal. Later (not here): AI agent via MCP `get_logs` (`docs/vi/PLAN.md:452`) and UI Logs activity (`proposal.md:5`), both reusing `stream_logs`.
- **Library entry point (frozen — `design.md:27-36`, `logs.rs::stream_logs`, `logs.rs::log_params`):**
  ```rust
  pub async fn stream_logs<F>(conn: &ClusterConnection, req: &LogRequest, mut on_line: F)
      -> Result<(), k8x_core::K8xError> where F: FnMut(&str);
  pub fn log_params(req: &LogRequest) -> kube::api::LogParams;   // pure mapping
  ```
  `LogRequest` fields: `namespace`, `pod`, `container: Option<String>`, `tail: Option<u32>` (`None` = all), `follow`, `previous`, `since_secs: Option<i64>`, `timestamps` (`logs.rs::LogRequest`, `design.md:11-20`).
  Internal (not frozen, added by the fix round): `validate_log_request`, `is_dns1123_subdomain`, `is_dns1123_label`, `pump_lines<R: AsyncBufRead + Unpin, F: FnMut(&str)>`, `stream_interrupted`, `MAX_LINE_BYTES`.
- **CLI entry point (`design.md:40`, dispatch `commands.rs::run`, help text `commands.rs::print_help`):**
  ```
  k8x logs POD [-n NS] [-c C] [--tail N] [-f/--follow] [--previous] [--timestamps] [--since SECS] [--context CTX]
  ```
  Flags accepted by `commands.rs::parse_logs_args`: `-n|--namespace`, `-c|--container`, `--tail`, `--since`, `-f|--follow`, `--previous`, `--timestamps`, `--context`. Any other `-…` token is a usage error; exactly one positional (the pod name) is allowed.
- **Exit codes (`commands.rs::EXIT_OK/EXIT_USAGE/EXIT_NOT_IMPLEMENTED/EXIT_RUNTIME`, `design.md:41`):** `0` ok · `1` usage (bad flags, and — post-fix — invalid names / non-positive `--since`) · `2` not-implemented (no longer applies to `logs`) · `3` runtime (cluster/API/IO failures).
- **No IPC command, no keybinding, no setting** is introduced by this change.

## 3. Behaviour (numbered, testable)

Tag legend: `[now]` = shipped in the committed implementation · `[pending fix round — X]` = security finding X: regression test committed (red at `699f4f0`), implementation not yet committed.

### Input handling & dispatch

- **B1.** Given argv for `logs`, when the flags are parsed, then pod/namespace/container/tail/follow/previous/timestamps/since/context are captured, `--tail` must parse as `u32`, `--since` as `i64` seconds, and a missing value / unknown option / second positional / missing pod name is a usage error (exit 1) whose message names the offending token and prints the full usage line. → test: `commands::tests::logs_args_parses_pod_and_all_flags`, `commands::tests::logs_args_defaults_to_plain_tail`, `commands::tests::logs_args_rejects_bad_input`. `[now]`
- **B2.** Given `k8x logs …`, when the command is dispatched, then `logs` runs (it left the not-implemented list `apply|doctor|mcp|acp`), while `k8x apply` / `k8x mcp` still exit 2. → test: `commands::tests::planned_commands_report_not_implemented` (the CS-04 edit `logs`→`apply` is recorded as legitimate in `tasks.md:40`). `[now]`
- **B3.** Given no `-n/--namespace`, when the request is built, then the namespace is the connection's default namespace from kubeconfig (`conn.default_namespace()`), i.e. kubectl semantics. → test: none; evidence: `EVD-cs-04-1.txt:19-21` (`k8x logs no-such-pod-xyz` → the error names ns `"default"`). `[now]`
- **B4.** Given no `--tail`, when the request is mapped, then `tail_lines` stays `None` (all lines) — never `0`; `follow`/`previous`/`timestamps` stay false, `since_seconds`/`container` stay `None`. → test: `logs::tests::log_params_default`, `commands::tests::logs_args_defaults_to_plain_tail`. `[now]`
- **B5.** Given a fully populated `LogRequest`, when `log_params` maps it, then `container`, `follow`, `previous`, `since_seconds`, `tail_lines` (as `i64`) and `timestamps` are all carried over; `limit_bytes`/`pretty`/`since_time` stay default because they are not part of the frozen request (`logs.rs::log_params`). → test: `logs::tests::log_params_mapping`. `[now]`
- **B15.** Given a `LogRequest`, when `stream_logs` starts, then `validate_log_request` runs **before** `Api::namespaced` / `log_stream`, i.e. before any URL is built: `pod` must be a DNS-1123 **subdomain** (≤ 253 bytes, dot-separated DNS-1123 labels — no empty label, no leading/trailing dot), and `namespace` plus `container` (when present) must be DNS-1123 **labels** (≤ 63 bytes, `[a-z0-9-]`, first/last char alphanumeric). Rejected: `"../x"`, `"a/b"`, `"a?b"`, `"a#b"`, `"a%2F"`, `""`, `"UPPER"`, `"a b"`, a 254-char pod name, a 64-char namespace/container. Accepted: `"a.b-c9"`, a 63-char label, a 253-char dot-separated subdomain, `"api-1"`. On rejection `stream_logs` returns `K8xError::Config` whose message names the offending field and the DNS-1123 rule, and the CLI exits **1** (usage). Rationale: `pod`/`namespace` are interpolated into the URL path and kube-core does **not** percent-encode, so a crafted name could inject path segments or query parameters (`?container=a&previous=true&`, `../`). Validation also covers the namespace inherited from kubeconfig (B3). Today (shipped `9f61056`) there is **no** validation. → test: `logs::tests::validation_rejects_injection_pod_names`, `logs::tests::validation_rejects_bad_namespace_and_container`, `logs::tests::validation_accepts_legal_names`, `logs::tests::validation_error_is_usage_class_and_actionable`, `commands::tests::logs_exit_code_maps_validation_to_usage`. See **Q1** for the taxonomy wording. `[pending fix round — M1]`
- **B19.** Given `--since 0` or a negative value, when the CLI parses flags, then it is a **usage error (exit 1)** ("needs a positive number of seconds") and no request is sent; `--since 1` is accepted. Today any `i64` is forwarded to the apiserver (`commands.rs::parse_logs_args`). → test: `commands::tests::logs_args_rejects_non_positive_since`. `[pending fix round — L3]`

### Streaming

- **B6.** Given a running pod and `tail: Some(5)`, when the stream completes, then `on_line` is called at most 5 times (the apiserver does the tailing). → test: `k8x-kube::logs::tails_apiserver_pod_logs` (integration, kind, `K8X_E2E`). `[now]`
- **B7.** Given `follow: false`, when the log stream reaches EOF, then `stream_logs` returns `Ok(())` and the CLI exits 0; each line is written to stdout verbatim, one line per `on_line` call, terminator stripped. → test: `tails_apiserver_pod_logs`; evidence: `EVD-cs-04-1.txt:8-17` (`exit=0`). `[now]`
- **B8.** Given `follow: true`, when the user presses Ctrl+C, then the pinned `stream_logs` future is dropped by `select!` (clean stop, no spawned task), the CLI prints "log stream stopped" (preceded by `\n` so it clears the shell's `^C` echo) and exits **0**; post-fix that line goes to **stderr** so stdout stays pure log data for pipes (B20). If the Ctrl+C listener itself fails, the CLI prints "cannot listen for Ctrl+C: <err>" and exits 3. → test: none automated (bash on Windows cannot deliver Ctrl+C to a console app); evidence: `EVD-cs-04-1.txt:27-34` (`timeout 6` → exit 124, recorded as "manual check needed"), code path identical to the reviewed CS-03 pattern (`tasks.md:34`, `tasks.md:39`). `[now]` + stderr move `[pending fix round — L4]`
- **B16.** Given a stream containing bytes that are not valid UTF-8, when lines are decoded, then `pump_lines` reads bytes up to `\n`, decodes with `String::from_utf8_lossy` (invalid bytes become U+FFFD), strips a trailing `\n` or `\r\n`, emits a final line that has no terminator, and **keeps the stream alive** (`Ok(())`). Fixture contract: `b"plain\n" + [0xFF,0xFE,'\n'] + b"crlf\r\n" + b"no-newline-at-eof"` → exactly 4 lines: `"plain"`, `"\u{FFFD}\u{FFFD}"`, `"crlf"`, `"no-newline-at-eof"`. Today `AsyncBufReadExt::lines()` aborts the whole stream on the first invalid byte and misreports it as `log stream interrupted: … connection dropped mid-stream` (`logs.rs::pump_lines` stub). The read loop lives in `pump_lines<R: AsyncBufRead + Unpin, …>` so it is unit-testable from byte fixtures; the frozen `stream_logs` signature is unchanged. → test: `logs::tests::pump_lines_is_lossy_and_strips_crlf`. `[pending fix round — M2]`
- **B17.** Given a physical line longer than `MAX_LINE_BYTES` (1 MiB = 1024 × 1024 bytes), when it is read, then the per-line read itself is bounded (a huge line without `\n` cannot exhaust memory) and the line is delivered as **consecutive capped chunks**: every emitted line carries at most 1 MiB of content plus the suffix " …[truncated]" (space + U+2026 + `[truncated]`), no content is silently dropped, and the stream continues normally after the terminator. Fixture contract: `MAX_LINE_BYTES + 500` `x` bytes + `\n` + `b"after\n"` → the first line ends with " …[truncated]", the total number of `x` characters across all emitted lines equals `MAX_LINE_BYTES + 500`, the last line is `"after"`, and every emitted line is ≤ `MAX_LINE_BYTES + len(" …[truncated]")` chars. Consequence of truncating raw bytes before decoding: a multi-byte UTF-8 sequence cut at the cap decodes to U+FFFD at the boundary (not covered by a test — ASCII fixtures only). Today there is **no** cap (`tasks.md:41` records this as the Medium follow-up). → test: `logs::tests::pump_lines_caps_huge_line`. See **Q3** — the in-flight implementation edits this committed test. `[pending fix round — M2]`
- **B22.** Given a slow consumer, when lines arrive, then backpressure is natural: `on_line` is synchronous, so `stream_logs` holds at most the single current line and never queues unconsumed lines (design hard limit: never buffer more than 10 000 lines — `design.md:25-26`, `logs.rs` module docs). `stream_logs` does **not** cap the number of lines; the caller decides (CLI prints all, kubectl parity; the future UI/agent cap of 50k lines is out of scope — `design.md:58`). → test: none dedicated (the per-line bound is asserted inside `pump_lines_caps_huge_line`); otherwise grounded in code + `design.md` → gap **G2**. `[now]`

### Errors

- **B9.** Given a pod that does not exist (apiserver 404), when the stream is opened, then the error is `K8xError::K8s { code: NotFound }` whose rendering names the pod and the namespace, contains "not found", ends with the next step `k8x get pods -n <ns>`, and does **not** echo `status.message`; the CLI prints "k8x logs failed: <error>" on stderr and exits **3**. → test: `logs::tests::not_found_error_is_actionable` (unit), `k8x-kube::logs::missing_pod_is_actionable_error` (integration); evidence: `EVD-cs-04-1.txt:19-21`. `[now]`
- **B10.** Given a multi-container pod and no `-c` (apiserver 400 containing `choose one of: [api sidecar]`), when the stream is opened, then the message reports the container **count** and the container **names only**, and tells the user to re-run with `-c <name>`; the rest of the apiserver body is never echoed. Exit 3. → test: `logs::tests::multi_container_error_lists_names_and_dash_c`. `[now]`
- **B18.** Given that 400 message, when `parse_container_choices` extracts names, then it accepts only tokens that are valid DNS-1123 labels and at most **32** of them (`MAX_CONTAINER_CHOICES`); an empty list, any invalid token (`a/b`, `UP`, `../../etc`, `INJECT`) or more than 32 names yields `None`, so mapping falls back to the generic CS-02 hint (B13) and no untrusted text reaches the user. Today every whitespace-separated token inside `[ … ]` is echoed unchanged. → test: `logs::tests::container_choices_only_valid_labels_max_32`, `logs::tests::multi_container_with_suspicious_names_falls_back_generic`. `[pending fix round — L2]`
- **B11.** Given 401/403 on `pods/log`, when the stream is opened, then the message shows the HTTP code, names the missing permission `pods/log` and the namespace, and says to ask the admin for RBAC; `status.message` is never echoed. Exit 3. → test: `logs::tests::forbidden_mentions_pods_log_rbac`; evidence: not demoable on a default kind cluster (`EVD-cs-04-1.txt:36-40`). `[now]`
- **B12.** Given a 400 whose `status.message` contains "previous terminated container", when the stream is opened, then: (a) **only if** `req.previous == true` the error uses the **fixed** reason "previous terminated container not found" plus the hint "--previous requires a restarted container — check RESTARTS in `k8x get pods`"; (b) `status.message` is classified but **never echoed** (no marker text, no trailing "for container api"); (c) if `req.previous == false`, that branch does not apply and mapping falls back to B13 (no `--previous` hint). Today the branch ignores `req.previous` and keeps the first 160 chars of `status.message` as the reason (`logs.rs::map_log_error`), which `design.md:51` currently mandates → **Q2**. → test: `logs::tests::previous_error_adds_restarted_container_hint` (strengthened by `699f4f0`: marker must not leak), `logs::tests::previous_hint_requires_previous_flag`. `[pending fix round — L1]`
- **B13.** Given any other apiserver error (5xx, unmapped codes, and the L1/L2 fallback cases), when the stream is opened, then mapping falls back to the CS-02 taxonomy via `map_kube_error(err, "logs", "pods/log", Some(ns))` (`k8x-kube/src/error.rs:11-62`): the code is the mapped `K8sErrorCode`, the reason is the standard `status.reason` token only, the hint is never empty (D7), and the body never leaks. Exit 3. → test: `logs::tests::other_api_errors_fall_back_to_cs02_mapping`, `logs::tests::multi_container_with_suspicious_names_falls_back_generic`, `logs::tests::previous_hint_requires_previous_flag`. `[now]`
- **B14.** Given the connection breaks **mid-stream** (apiserver closes the follow connection, network blip), when a read fails, then `stream_logs` returns `K8xError::K8s { code: Unknown }` with reason "log stream interrupted: <io::Error display>" and hint "connection dropped mid-stream — re-run `k8x logs` (add -f to keep following)" (`logs.rs::stream_interrupted`); only the I/O error is rendered, never log content. The CLI exits 3. After M2 this path is reached only by real transport failures — invalid UTF-8 no longer triggers it (B16). No automatic retry/reconnect in this change. → test: none; evidence: none → gap **G1**. `[now]`
- **B23.** Given kubeconfig/connect problems (bad `--context`, unreadable kubeconfig, unreachable cluster, TLS failure), when `ClusterConnection::connect` fails, then the CLI prints "connect failed: <K8xError>" on stderr and exits **3** — no log request is attempted. → test: none in CS-04 (CS-02 owns connect); evidence: none in `EVD-cs-04-*` → gap **G2**. `[now]`

### Output & process behaviour

- **B20.** Given a log line must be printed, when the write to stdout fails, then `emit_log_line` classifies the `io::ErrorKind` via `stdout_error_exit_code`: `BrokenPipe` (reader went away, e.g. `k8x logs POD | head -1`) → silent, exit **0** (conventional CLI EPIPE behaviour); **any other** kind (`PermissionDenied`, `Other`, …) → a diagnostic on stderr ("failed to write log line to stdout: <err>", no log content) and exit **3**. `println!` is never used for log content (it panics on a closed stdout). Today every write error exits 0 (`commands.rs::emit_log_line`, half-fix `9f61056`). → test: `commands::tests::stdout_error_exit_codes` (pins the classification only — the stderr diagnostic text and the "log stream stopped"→stderr move are not test-covered, see **G2**); evidence for the committed half-fix: `tasks.md:38`. `[pending fix round — L4]`
- **B21.** Given log content is absolutely untrusted, when lines are handled, then they go **only** to the caller's `on_line` sink (CLI stdout, like kubectl) and never into `tracing`, app logs or audit records; error messages never embed log content or response bodies. → test: none dedicated to the tracing/audit invariant; the committed tests do assert that body markers never leak into *error* messages (`SECRET-BODY-MARKER-CS04` in `not_found_error_is_actionable`, `multi_container_error_lists_names_and_dash_c`, `forbidden_mentions_pods_log_rbac`, `previous_error_adds_restarted_container_hint`, `previous_hint_requires_previous_flag`, `other_api_errors_fall_back_to_cs02_mapping`, `multi_container_with_suspicious_names_falls_back_generic`); grounded in `design.md:57` and the `logs.rs` module docs → gap **G2**. `[now]`

### Coverage map — every committed test → B-item

| Test | File | Kind | Finding | B-item(s) |
|---|---|---|---|---|
| `logs::tests::log_params_mapping` | `k8x-kube/src/logs.rs` | unit | — | B5 |
| `logs::tests::log_params_default` | `k8x-kube/src/logs.rs` | unit | — | B4, B5 |
| `logs::tests::not_found_error_is_actionable` | `k8x-kube/src/logs.rs` | unit | — | B9, B21 |
| `logs::tests::multi_container_error_lists_names_and_dash_c` | `k8x-kube/src/logs.rs` | unit | — | B10, B21 |
| `logs::tests::forbidden_mentions_pods_log_rbac` | `k8x-kube/src/logs.rs` | unit | — | B11, B21 |
| `logs::tests::previous_error_adds_restarted_container_hint` | `k8x-kube/src/logs.rs` | unit (strengthened by `699f4f0`) | L1 | B12, B21 |
| `logs::tests::previous_hint_requires_previous_flag` | `k8x-kube/src/logs.rs` | unit (new `699f4f0`) | L1 | B12, B13 |
| `logs::tests::other_api_errors_fall_back_to_cs02_mapping` | `k8x-kube/src/logs.rs` | unit | — | B13, B21 |
| `logs::tests::validation_rejects_injection_pod_names` | `k8x-kube/src/logs.rs` | unit (new) | M1 | B15 |
| `logs::tests::validation_error_is_usage_class_and_actionable` | `k8x-kube/src/logs.rs` | unit (new) | M1 | B15 |
| `logs::tests::validation_rejects_bad_namespace_and_container` | `k8x-kube/src/logs.rs` | unit (new) | M1 | B15 |
| `logs::tests::validation_accepts_legal_names` | `k8x-kube/src/logs.rs` | unit (new) | M1 | B15 |
| `logs::tests::pump_lines_is_lossy_and_strips_crlf` | `k8x-kube/src/logs.rs` | unit (new) | M2 | B16 |
| `logs::tests::pump_lines_caps_huge_line` | `k8x-kube/src/logs.rs` | unit (new) | M2 | B17, B22 |
| `logs::tests::container_choices_only_valid_labels_max_32` | `k8x-kube/src/logs.rs` | unit (new) | L2 | B18 |
| `logs::tests::multi_container_with_suspicious_names_falls_back_generic` | `k8x-kube/src/logs.rs` | unit (new) | L2 | B13, B18, B21 |
| `logs::tails_apiserver_pod_logs` | `k8x-kube/tests/logs.rs:12` | integration (`K8X_E2E`) | — | B6, B7 |
| `logs::missing_pod_is_actionable_error` | `k8x-kube/tests/logs.rs:46` | integration (`K8X_E2E`) | — | B9 |
| `commands::tests::logs_args_parses_pod_and_all_flags` | `k8x-cli/src/commands.rs` | unit | — | B1 |
| `commands::tests::logs_args_defaults_to_plain_tail` | `k8x-cli/src/commands.rs` | unit | — | B1, B4 |
| `commands::tests::logs_args_rejects_bad_input` | `k8x-cli/src/commands.rs` | unit | — | B1 |
| `commands::tests::logs_args_rejects_non_positive_since` | `k8x-cli/src/commands.rs` | unit (new) | L3 | B19 |
| `commands::tests::logs_exit_code_maps_validation_to_usage` | `k8x-cli/src/commands.rs` | unit (new) | M1 | B15 |
| `commands::tests::stdout_error_exit_codes` | `k8x-cli/src/commands.rs` | unit (new) | L4 | B20 |
| `commands::tests::planned_commands_report_not_implemented` | `k8x-cli/src/commands.rs` | unit (edited in CS-04) | — | B2 |

B-items whose only proof is evidence: **B3, B8** (`EVD-cs-04-1`). B-items with neither test nor evidence: **B14** (G1), **B21 / B22 / B23** (G2) — see §9.

## 4. Flows

### Main flow (`k8x logs POD …`, non-follow)

```mermaid
sequenceDiagram
    participant U as User (terminal)
    participant CLI as k8x-cli run_logs
    participant K as k8x-kube stream_logs
    participant API as kube-apiserver
    U->>CLI: k8x logs POD [-n NS] [-c C] [--tail N] [--since S] …
    CLI->>CLI: parse_logs_args (bad flag / --since <= 0 -> stderr, exit 1)
    CLI->>API: ClusterConnection::connect(--context) (fail -> "connect failed: …", exit 3)
    CLI->>K: stream_logs(conn, req, emit_log_line)
    K->>K: validate_log_request — DNS-1123 pod/namespace/container [M1]
    K-->>CLI: K8xError::Config (invalid name) -> exit 1
    K->>API: Api::namespaced(ns).log_stream(pod, log_params(req))
    API-->>K: 200 byte stream  |  404 / 400 / 401 / 403 status
    loop pump_lines: each bounded read up to 1 MiB [M2]
        K->>K: read_until('\n') -> from_utf8_lossy -> strip '\n' / '\r\n' -> cap + " …[truncated]"
        K->>CLI: on_line(&str)
        CLI->>U: writeln!(stdout, line)  (BrokenPipe -> exit 0; other write error -> stderr + exit 3 [L4])
    end
    K-->>CLI: Ok(()) at EOF
    CLI-->>U: exit 0
```

### Alternative flows

1. **Follow + cancel (`-f`)** — `stream_logs` is pinned and polled inside `tokio::select!` together with `tokio::signal::ctrl_c()` (listener created once, `commands.rs::run_logs`). Ctrl+C drops the future → "log stream stopped" on **stderr** post-fix (stdout today) → **exit 0**. No reconnect, no resume: the user re-runs the command.
2. **Closed reader (`| head`)** — the first failing `writeln!` ends the process: `BrokenPipe` → **exit 0** silently; any other write error → stderr diagnostic → **exit 3** `[pending L4]`.
3. **Startup API error** (404 unknown pod, 400 multi-container without `-c`, 400 `--previous`, 401/403 RBAC, 5xx) — surfaced before any byte is streamed, mapped by `logs.rs::map_log_error` (B9–B13) → stderr "k8x logs failed: <error>" → **exit 3**.
4. **Invalid name** `[pending M1]` — rejected before any request; `logs_exit_code` maps `K8xError::Config` → **exit 1**, everything else → exit 3.
5. **Mid-stream transport failure** — `K8s{Unknown, "log stream interrupted: …"}` + "re-run" hint → **exit 3**; no automatic retry (B14).
6. **Retry / reconnect** — deliberately **not** implemented in this change (§8).

## 5. States & data

No persisted state and no IPC command in CS-04; "state" = the CLI's observable phase. `LogRequest` is the only data contract (frozen, `design.md:11-20`).

| State | Trigger | What user sees / CLI prints | Exit code / IPC error |
|---|---|---|---|
| usage error (flags) | missing pod, extra positional, unknown option, missing flag value, non-numeric `--tail`/`--since` | stderr: message naming the token + full usage line (B1) | 1 (`EXIT_USAGE`) · no IPC |
| usage error (`--since`) `[pending L3]` | `--since 0`, `--since -5` | stderr: "--since needs a positive number of seconds, got `<v>`" (B19) | 1 · no IPC |
| invalid name `[pending M1]` | pod not a DNS-1123 subdomain, or namespace/container not a DNS-1123 label (incl. `../`, `/`, `?`, `#`, `%2F`, space, empty, uppercase, >253 / >63) | stderr: "k8x logs failed: config error at `<field>`: invalid <field> name … must be a DNS-1123 …" (B15, **Q1**) | 1 · no IPC |
| connect failed | bad `--context`, unreadable kubeconfig, unreachable/TLS failure | stderr: "connect failed: <K8xError>" (B23) | 3 (`EXIT_RUNTIME`) |
| streaming (ok) | 200 response | raw log lines on stdout, verbatim, one per line, terminator stripped (B7) | 0 at EOF |
| empty stream | pod exists but no line matches (`--tail`, `--since`, or empty log) | **nothing** on stdout, no "no logs" message (kubectl parity) | 0 |
| lossy line `[pending M2]` | non-UTF-8 bytes in a line | line with U+FFFD replacements; stream continues (B16) | 0 |
| truncated line `[pending M2]` | physical line > 1 MiB | consecutive chunks, each ≤ 1 MiB of content + " …[truncated]"; content preserved; stream continues (B17) | 0 |
| follow running | `-f` | lines until cancel; the apiserver owns the stream | — |
| follow cancelled | Ctrl+C during `-f` | "\nlog stream stopped" → **stderr** post-fix (stdout today) (B8, B20) | 0 |
| reader gone (EPIPE) | `k8x logs … \| head -1` | nothing (silent) (B20) | 0 |
| stdout write error (non-EPIPE) `[pending L4]` | e.g. `PermissionDenied` on stdout | stderr: "failed to write log line to stdout: <err>" (no log content) | 3 |
| error: not found (404) | unknown pod | "k8x logs failed: kubernetes api error http 404: NotFound — pod \"X\" not found in ns \"Y\" — check name/namespace (k8x get pods -n Y)" (B9) | 3 |
| error: multi-container (400) | pod has N containers, no `-c`, names valid | "kubernetes api error unknown status: http 400 — pod \"X\" has 2 containers (api, sidecar) — re-run with -c <name>" (B10, B18) | 3 |
| error: previous (400) `[pending L1]` | `--previous`, container never restarted | "kubernetes api error unknown status: previous terminated container not found — --previous requires a restarted container — check RESTARTS in `k8x get pods`" (B12) | 3 |
| error: auth (401/403) | missing `pods/log` RBAC | "kubernetes api error http 403: Forbidden — missing pods/log in ns \"Y\" — ask admin for RBAC" (B11) | 3 |
| error: server / unknown API | 5xx, unmapped codes, L1/L2 fallbacks | CS-02 fallback, e.g. "kubernetes api error http 500: InternalError — API server error — check cluster health (`k8x doctor`, P1)"; hint never empty (B13) | 3 |
| error: mid-stream | connection dropped while streaming | "kubernetes api error unknown status: log stream interrupted: <io error> — connection dropped mid-stream — re-run `k8x logs` (add -f to keep following)" (B14) | 3 |
| not implemented | `k8x apply` / `doctor` / `mcp` / `acp` | stderr: scheduled by the P0/P1 plan | 2 (`EXIT_NOT_IMPLEMENTED`) |

## 6. Errors & messages

`K8xError::K8s` renders as "kubernetes api error {code}: {reason} — {hint}" (`crates/k8x-core/src/error.rs:13`), `{code}` being "http <n>" or "unknown status" (`error.rs:112-120`); `K8xError::Config` renders as "config error at `<path>`: <message>" (`error.rs:25-26`). The CLI prefixes runtime/usage failures with "k8x logs failed: " on stderr (`commands.rs::run_logs`).

Rows marked `[in flight]` quote the wording of the uncommitted fix-round implementation; the **committed contract** for those rows is the assertion listed in §3.

| Situation | Text (source) |
|---|---|
| missing pod | "missing pod name — usage: k8x logs POD [-n NS] [-c C] [--tail N] [-f/--follow] [--previous] [--timestamps] [--since SECS] [--context CTX]" (`commands.rs::parse_logs_args`) `[now]` |
| unknown option | "unknown option `<tok>` for `k8x logs` — supported: -n/--namespace, -c/--container, --tail N, -f/--follow, --previous, --timestamps, --since SECS, --context" (`parse_logs_args`) `[now]` |
| extra positional | "unexpected extra argument `<tok>` — usage: k8x logs POD [OPTIONS]" (`parse_logs_args`) `[now]` |
| flag without value | "flag `<flag>` requires a value" (`parse_logs_args`) `[now]` |
| bad `--tail` | "`--tail` needs a number, got `<v>`" (`parse_logs_args`) `[now]` |
| bad `--since` | "`--since` needs a number of seconds, got `<v>`" (`parse_logs_args`) `[now]` |
| `--since <= 0` | "`--since` needs a positive number of seconds, got `<v>`" (`parse_logs_args`) `[in flight]` — contract: parse error, exit 1 (`logs_args_rejects_non_positive_since`) |
| invalid pod name | "config error at `pod`: invalid pod name \"../x\" — must be a DNS-1123 subdomain: lowercase letters/digits, '-' or '.', first/last char alphanumeric, max 253 chars (check for typos: k8x get pods -n <ns>)" (`logs.rs::validate_log_request`) `[in flight]` — contract: `K8xError::Config`, message contains "DNS-1123" and the field name (`validation_error_is_usage_class_and_actionable`) |
| invalid namespace / container | "config error at `namespace|container`: invalid … must be a DNS-1123 label: lowercase letters/digits or '-', first/last char alphanumeric, max 63 chars" (`validate_log_request`) `[in flight]` — same contract |
| connect failure | "connect failed: <K8xError>" (`commands.rs::run_logs`) `[now]` |
| 404 unknown pod | hint "pod \"X\" not found in ns \"Y\" — check name/namespace (k8x get pods -n Y)" (`logs.rs::map_log_error`) `[now]` |
| 400 multi-container | reason "http 400"; hint "pod \"X\" has N containers (a, b) — re-run with -c <name>" (`map_log_error`) `[now]` |
| 400 with unusable container names | falls back to B13: "kubernetes api error unknown status: BadRequest — unexpected API response for `logs pods/log` in namespace `<ns>` — retry; if it persists, report with the code above" (`k8x-kube/src/error.rs:42-44`) `[pending L2]` |
| 400 `--previous` | reason "previous terminated container not found" (fixed string; today: first 160 chars of `status.message`) + hint "--previous requires a restarted container — check RESTARTS in `k8x get pods`" (`map_log_error`) `[pending L1]` |
| 401/403 | reason = `status.reason` (e.g. "Forbidden") or "http <code>"; hint "missing pods/log in ns \"Y\" — ask admin for RBAC" (`map_log_error`) `[now]` |
| other API codes | `map_kube_error(err, "logs", "pods/log", Some(ns))` hints (`k8x-kube/src/error.rs:11-62`) `[now]` |
| mid-stream failure | reason "log stream interrupted: <io::Error display>"; hint "connection dropped mid-stream — re-run `k8x logs` (add -f to keep following)" (`logs.rs::stream_interrupted`) `[now]` |
| Ctrl+C during `-f` | "\nlog stream stopped" → **stderr** post-fix (stdout today) (`commands.rs::run_logs`) `[pending L4]` |
| Ctrl+C listener failure | "cannot listen for Ctrl+C: <err>" (`commands.rs::run_logs`) `[now]` |
| stdout write error (non-EPIPE) | "failed to write log line to stdout: <io error>" + exit 3 (`commands.rs::emit_log_line`) `[in flight]` — contract: exit-code classification only (`stdout_error_exit_codes`) |
| truncated line | line content + suffix " …[truncated]" (`logs.rs::pump_lines`, `MAX_LINE_BYTES`) `[pending M2]` |

**Never** in any message: secrets, tokens, `Authorization` headers, request bodies, `status.message` text (the former documented exception — `--previous` keeping the kube text — is **removed by L1**), untrusted container names (L2), or log content. Committed tests enforce this with the marker `SECRET-BODY-MARKER-CS04`.

## 7. Security & privacy notes

Zone **B** (`design.md:3`; `zones.toml` → `crates/k8x-kube/*` = zone_b; `crates/k8x-cli/src/commands.rs` is Zone C per `EVD-cs-04-2.txt:34-40`). No Zone A path, no new dependency (`proposal.md:14`, `EVD-cs-04-2.txt:41-42`), no `unsafe`, no `unwrap`/`expect` in production paths.

- **Untrusted input 1 — names from argv (M1, `design.md:53-58`):** `pod`/`namespace` are interpolated into the request URL path and kube-core does not percent-encode → path/query injection. Mitigation: fail-closed DNS-1123 validation at the top of `stream_logs`, before `Api::namespaced` (B15); the error echoes **only the user's own input**, never cluster data.
- **Untrusted input 2 — log bytes (M2, `design.md:57`):** absolutely untrusted. Printed raw to stdout like kubectl (the terminal user owns the risk); never written to `tracing`/audit/app logs (B21); decoded lossily and bounded to 1 MiB per emitted line with a bounded per-line read, so neither a non-UTF-8 byte nor a huge newline-less line can stop the stream or exhaust memory (B16, B17); must be escaped when a future UI renders it (`docs/vi/DEV-WORKFLOW.md` §4.3). Terminal control sequences inside log content are **not** sanitised here (§8).
- **Untrusted input 3 — apiserver error text (L1, L2):** classified, never echoed. The `--previous` fixed reason removes the last body-echo exception; container names must be valid DNS-1123 labels and ≤ 32 before they may appear in a hint, otherwise the generic mapping is used (B12, B18).
- **Resource limits:** one line buffered at a time, hard-bounded by `MAX_LINE_BYTES` (1 MiB) post-fix (B17, B22); no internal queue (`design.md:25-26`); no line-count cap in the library — the caller decides (`design.md:58`); the 50k-line buffer cap belongs to the future UI/agent surface (`docs/vi/PLAN.md:299`, `docs/vi/DEV-WORKFLOW.md:141`), not here.
- **Timeouts:** none in this change; the missing open-stream timeout for non-follow mode is the deferred finding **L5** (§8).
- **Secrets:** kubeconfig credentials never leave the machine and never appear in output; `ClusterConnection`'s `Debug` is manual and `finish_non_exhaustive` on purpose (`crates/k8x-kube/src/client.rs:16-25`).
- **Test cluster only:** integration tests are gated on `K8X_E2E` and run against the kind fixture via `just it` (`crates/k8x-kube/tests/logs.rs:1-10`, `justfile`).

## 8. Out of scope

The implementer must **not** build any of these in CS-04:

1. UI Logs activity, IPC/Tauri command, MCP `get_logs` tool, ACP surface — later changes (`proposal.md:5`, `PLAN.md:452`); no `ui/` file is allowed here.
2. Line-count buffering / 50k-line ring buffer and drop policy for UI/agent consumers (`design.md:58`).
3. Open-stream (and per-read) **timeout** for non-follow mode — deferred finding **L5**: to be recorded as a follow-up in `tasks.md`, explicitly not part of this fix round.
4. Retry / reconnect / resume after a mid-stream failure (B14), any `--reconnect`-style flag.
5. `LogParams` fields outside the frozen request: `limit_bytes`, `pretty`, `since_time` (`logs.rs::log_params`); also multi-pod / label-selector logs, `--prefix`, `--max-log-requests`, `--since-time`, JSON output.
6. Sanitising terminal escape sequences (OSC 52, hyperlinks) inside log content — a UI/terminal concern (`DEV-WORKFLOW` §4.3).
7. Any change to the frozen signatures (`stream_logs`, `log_params`, `LogRequest`), to CS-02/CS-03 code, to `k8x-core` (no new error variant), to `zones.toml`, to `Cargo.toml`/dependencies, or to committed acceptance tests (see **Q3**).
8. Aligning CS-03's "watch stopped" line (stdout, `commands.rs::run_get_watch`) with the post-fix "log stream stopped" on stderr — CS-03 code is outside the Allowed files; the divergence is accepted for this change.

## 9. Spec conflicts / open questions

Not resolved here — the designer must not pick a side (`docs/agent/01-workflow.md`: a doc that contradicts committed tests or frozen interfaces is a blocking spec issue).

- **Q1 — `K8xError::Config` used as a usage-error class (M1).** The committed test `validation_error_is_usage_class_and_actionable` pins `K8xError::Config` for invalid names, and `commands::tests::logs_exit_code_maps_validation_to_usage` pins Config → exit 1. But `k8x-core` documents `Config` as a **config-file** problem ("invalid JSONC, schema violation, precedence conflict", `crates/k8x-core/src/error.rs:24-26`) and renders it as "config error at `pod`: …", which reads like a broken config file rather than a bad CLI argument (D7 quality). `k8x-core` has no usage/invalid-input variant and is **outside** the fix round's Allowed files (`logs.rs`, tests, `commands.rs`; `tasks.md:5-8`), so a proper variant cannot be added here. Decision needed: accept `Config` as the usage class and document that in `k8x-core` (a later change), or replan with a `k8x-core` change.
- **Q2 — `design.md` contradicts L1 for `--previous`.** `design.md:51` requires "giữ nguyên error kube" (keep the kube error text) while L1 — and the strengthened committed test `previous_error_adds_restarted_container_hint` — forbid echoing `status.message`. `design.md` must be updated in the fix round (`tasks.md:8` allows `openspec/changes/cs-04-logs/**`); the stale "sole documented exception" wording in the `logs.rs` module docs and in `map_log_error`'s doc comment must go too.
- **Q3 — the in-flight implementation edits two committed red tests (test integrity).** The uncommitted worktree diff changes `logs::tests::validation_accepts_legal_names` (253-char fixture rewritten from a single label to four dot-separated labels) and `logs::tests::pump_lines_caps_huge_line` (**removes** the assertion "no content silently dropped", i.e. total `x` count == `MAX_LINE_BYTES + 500`, replacing it with "first chunk keeps exactly the capped 1 MiB"). `docs/agent/00-rules.md` forbids modifying acceptance tests to make them pass without written justification + `integrity-ack` + human approval, and `just guard` (test-integrity) will report both. This doc keeps the **committed (stronger)** contract in B17 — an over-cap line is delivered as consecutive capped chunks with no content dropped. Decision needed: (a) the fixture fix in `validation_accepts_legal_names` looks legitimate (a 253-char *single* label is not a valid DNS-1123 subdomain because each label must be ≤ 63) — approve with justification; (b) dropping the content-preservation assertion weakens M2 — either keep it (implement chunking so it passes) or get explicit approval.
- **G1 — coverage gap (B14).** The mid-stream transport-failure path (`logs.rs::stream_interrupted`) has no unit test, no integration test and no evidence line; after M2 it is reachable only through real I/O errors. Now that `pump_lines` takes `impl AsyncBufRead + Unpin`, a byte-fixture test with a reader returning an `io::Error` other than `InvalidData` can close this without a cluster.
- **G2 — coverage gaps (B8 stderr move, B20 diagnostic text, B21, B22, B23).** Not covered by any test or evidence line: "log stream stopped" moving to stderr; the stderr text for a non-EPIPE stdout failure (only the exit-code classification is tested); the "log content never reaches `tracing`/audit" invariant (a `DEV-WORKFLOW` §4.2 secret-leak-style check); the empty-stream exit-0 case; the connect-failure path. They rest on code reading and Claude's review notes (`tasks.md:31-41`). Decide whether the fix round adds checks or the DoD records them as review-only.
- **Note — template provenance.** `docs/agent/templates/feature.md` and the design-gate workflow text exist only on `ai/cc/design-gate` (`52016f1`), not on this branch; this doc follows that template as read from git. If the gate applies to CS-04, the branch needs that commit (rebase/merge is a maintainer action, not a designer one).
