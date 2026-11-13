# cs-h1c-error-body-cap — Feature description

- Surfaces: both (Rust IPC error/display layer + CLI text + one UI behaviour fix; **no new commands, controls, flags, or settings**)
- Depends on: CS-H1 (`cs-h1-response-hardening`, merged) on base `ai/cc/p1-integration` @ `30f3a5b`; `http-body = "1.0"` is already a direct dependency of `k8x-kube`, added by Claude in `5094166` (DECISIONS #31, `docs/vi/DECISIONS.md` row 31 — no new crate, it was already in `Cargo.lock` via kube-client). Hardens existing surfaces of CS-02/CS-04/CS-08b-1/CS-13a/CS-17 (proposal.md §Why/§Impact).
- Source of truth: `proposal.md`, `design.md` (frozen interfaces §1–§8), `tasks.md` (H1c-1..H1c-4 allowed files + DoD), `specs/response-hardening/spec.md`; committed acceptance tests (planner `[red]` `d348c2e`, no-preallocation pin `22e8389`):
  - `crates/k8x-kube/tests/error_body_cap.rs` — 12 tests (4 re-enabled **byte-unchanged** + 8 new; 7 red)
  - `crates/k8x-kube/tests/alloc_amplification.rs` — 11 tests (6 red; counting `#[global_allocator]`, `unsafe` in tests only per DECISIONS #31)
  - `crates/k8x-kube/tests/h1c_followups.rs` — 12 tests (6 red)
  - `crates/k8x-core/tests/echo_connect.rs` — 2 tests (1 red)
  - `ui/src/components/inspector/InspectorEvents.strictmode.test.tsx` — 3 tests (3 red)
- Delivery: one change, **four sequential steps H1c-1 → H1c-2 → H1c-3 → H1c-4**, one `[green]` commit per step, never in parallel (shared files; tasks.md). Every B-item below is tagged with its step. Gates (DECISIONS #28): this `feature.md` + `design-review.md` APPROVED before H1c-1; `ui-ux.md` + re-APPROVED before H1c-4. `security-reviewer` mandatory before merge (Zone B).
- Wire contract: **no IPC wire-shape change** — no new fields/types, `ui/src/lib/bindings.ts` unchanged; only string *content* changes (proposal.md §What Changes; tasks.md DoD H1c-3/H1c-4).

## 1. Goal (1–3 sentences)

After this change, a hostile or broken API server can no longer pin or balloon k8x through an error response: metrics, generic table, discovery and events read 4xx/5xx bodies through `Client::send` with a hard 64 KiB frame-level cap and classify by the HTTP status, and decode/display memory is bounded by the display caps and one shared container budget instead of the input length (proposal.md §Why; design.md §1/§3–§5). Transport/auth errors stop echoing exec-plugin output, caller values echoed in errors are escaped, pod-row text can no longer inject terminal escapes into the CLI, and the Inspector Events section works under React `StrictMode` instead of sticking on "Loading events…" (design.md §6–§8). This is hardening of existing surfaces — no new user-facing feature.

## 2. Users & entry points

- Who: cluster operators using the desktop UI (pods table, pod Inspector, generic resource tables) and the CLI (`k8x get pods`, `k8x logs`, connect), and later AI agents via MCP/ACP — all consume the same IPC strings (ipc-contract.md §20 applies to every existing command).
- Entry points (all **existing and frozen**; this change adds none):
  - IPC: `resource_pod_usage` / `resource_pod_usage_list`, `resource_discover`, `resource_list_table`, `resource_events` (ipc-contract.md §20.7 — the four capped paths), `cluster_connect` (cancelled message), log commands (`validate_log_request`), pods list/watch (`pod_row`) (design.md §1/§6/§7).
  - UI: pod Inspector activity (`kind: "inspector"`, right zone) — Events section `InspectorEvents.tsx` and the `inspector-refresh` button of `InspectorView.tsx` (ui-shell.md §5.2/§19; H1c-4 only, see `ui-ux.md`).
  - Rust helpers (frozen stubs committed at `[red]`): `discovery::fetch_capped` v2 + `CappedGet`, `error::MAX_ERROR_BODY_BYTES`, `sanitize::{sanitize_capped, CAP_MARKER}`, `metrics::MAX_LIST_SAMPLE_CONTAINERS`, `resources::{MAX_POD_STATUS_CHARS, MAX_POD_TEXT_CHARS}`, `k8x_core::echo::cancelled_connect_message` (design.md §1/§4–§7; tasks.md READ-ONLY).

## 3. Behaviour (numbered, testable)

Test names are the committed acceptance tests; "regression" = green at `[red]`, must stay green **without modification** (tasks.md READ-ONLY; design.md §2 — no frozen test is superseded). Frozen older suites that constrain the same behaviour (`response_hardening.rs`, `pod_metrics.rs`, `resource_table.rs`, `pod_events.rs`, `discovery.rs`, `describe.rs`, `wire_connect.rs`, `api.connect.test.ts`, `App.authwait.test.tsx`, `InspectorEvents.inflight.test.tsx`, `InspectorView*.test.tsx`) are run by the per-step test commands in tasks.md and stay green.

### H1c-1 — capped error-body read (design.md §1, 6A)

B1. **[H1c-1]** Given a server that answers **403** with `Content-Length: 64 MiB`, sends 256 KiB of junk and then stalls, when metrics sample / generic table / discovery / events are fetched with a 6 s budget, then each call fails as `Forbidden` with reason `http 403` in **< 3 s** — the reader stops at the cap, drops the body, and never awaits the rest. → tests: `error_body_cap.rs::{metrics,table,discovery,events}_error_body_is_capped_not_awaited` (the 4 CS-H1 tests, re-enabled unchanged; design.md §2).

B2. **[H1c-1]** Given a complete 64 MiB 403 body served over loopback, when `pod_events` runs under the counting allocator, then the error is `Forbidden`/`http 403` and the measured window costs **peak ≤ 4 MiB, total ≤ 16 MiB** (today: 192 MiB peak / 314 MiB total — kube collects, stringifies and copies the whole body). → test: `alloc_amplification.rs::error_body_of_64_mib_is_never_buffered` (design.md §3).

B3. **[H1c-1]** The error-body cap is exactly **64 KiB**: `MAX_ERROR_BODY_BYTES = 64 * 1024` (frozen constant). → test: `error_body_cap.rs::error_body_cap_is_64_kib`.

B4. **[H1c-1]** Given a 4xx/5xx body that (a) fits the cap whole, (b) decodes as the narrow `Status` struct (`code?`, `reason?`, `details?{group?,kind?}`; other keys ignored, wrong types ⇒ not decodable), and (c) has `code` absent/0 or equal to the HTTP status, when the error is built, then only `reason` (through the existing `status_reason_token`), `details.group` and `details.kind` are used; the reconstructed `Status` always has `code` = HTTP status and **`message` empty**; existing mappers are unchanged — a small 403 `Status` keeps reason `Forbidden` and no body marker leaks; a body **exactly at** the cap is still decoded. → tests: `error_body_cap.rs::regression_small_status_body_keeps_its_reason_token`, `error_body_cap.rs::regression_status_body_exactly_at_the_cap_is_still_decoded` (design.md §1 contract).

B5. **[H1c-1]** Given metrics-server's own 404 (`details.group = "metrics.k8s.io"`), when `fetch_pod_metrics` classifies it, then the result is `NoSample`; a bare 404 (plain-text body) is `MetricsApiUnavailable` — `details.group` survives the capped read (CS-17 contract). → test: `error_body_cap.rs::regression_metrics_not_found_details_survive_the_capped_read`.

B6. **[H1c-1]** **Ruling Q3 (decided):** given a body whose `code` **differs** from the HTTP status, when the error is built, then the body is ignored **entirely** — no reason token, no details: HTTP 403 + body claiming 404/`NotFound` ⇒ table `Forbidden`/`http 403`, metrics `Forbidden`, even when the body carries metrics-server details. → test: `error_body_cap.rs::body_code_never_overrides_the_http_status` (design.md §1; spec.md "Inconsistent status body").

B7. **[H1c-1]** **Ruling Q6 (decided):** given a body **over** the cap (even by 1 byte), when the error is built, then nothing from the body is used — even a valid reason/details inside it: 403 cap+1 ⇒ `Forbidden`/`http 403`; 410 cap+1 ⇒ `Gone`/`Expired` (the table continue-token fallback, `table_api_error`); 404 cap+1 with metrics details ⇒ `MetricsApiUnavailable`. Reading stops at cap+1 bytes; the rest is never read or drained; a mid-body frame error counts as over-cap. → tests: `error_body_cap.rs::status_body_over_the_cap_is_classified_by_the_http_status_alone`, `error_body_cap.rs::metrics_details_over_the_cap_are_never_decoded` (design.md §1).

B8. **[H1c-1]** Given a non-JSON error body (HTML 500 containing an ANSI escape and a marker), when events are fetched, then the error is `ServerError`/`http 500` and no body content is echoed. → test: `error_body_cap.rs::regression_non_json_error_body_is_classified_by_the_http_status`.

B9. **[H1c-1]** Given 2xx responses, when the four paths read them, then the existing per-path caps and semantics hold (table 16 MiB, discovery 16 MiB ×2, metrics sample 256 KiB / list 8 MiB, events 2 MiB; `TooLarge` stops as soon as the cap is exceeded, frame error ⇒ `Read`, trailers ignored) and the read buffer **grows only from bytes actually received** — no `Vec::with_capacity(cap)` / `Content-Length` preallocation: a ~1 KiB table page and small discovery documents each stay **≤ 1 MiB peak**. Per-path timeouts (metrics 10 s, events 10 s, discovery 15 s, table 30 s) still wrap **send + body read**; no new timeout. → test: `alloc_amplification.rs::regression_small_2xx_bodies_never_preallocate_the_cap`; frozen guards kept green: `response_hardening.rs::regression_slow_metrics_body_times_out`, `regression_slow_table_events_and_discovery_bodies_time_out` (design.md §1; tasks.md step 2 runs those binaries).

B10. **[H1c-1]** After H1c-1, `git grep "request_stream(" crates/k8x-kube/src/{metrics,table,discovery,events}.rs` is empty; the module docs of those four files state the real new read path (*"bodies are read through `Client::send` with a k8x frame-level cap: 2xx ≤ <cap>, 4xx/5xx ≤ 64 KiB (`MAX_ERROR_BODY_BYTES`), classified by the HTTP status; kube-client never sees/logs these bodies"*), `metrics.rs` still documents the pod-spec `Api::get` residual (§20.8); no new `tracing`/`log`. → no dedicated acceptance test (docs/structure): tasks.md H1c-1 step 3 + DoD → evidence **EVD-cs-h1c-2**.

### H1c-2 — cap-before-sanitize + shared container budget (design.md §4/§5, L5/L6)

B11. **[H1c-2]** `sanitize_capped(s, max_chars)` returns exactly `cap(sanitize_display(s), max_chars)` (≤ max ⇒ unchanged; > max ⇒ first `max-1` chars + `…` (`CAP_MARKER`); `max == 0` ⇒ `""`) for the whole corpus (empty, ASCII, accents/CJK/emoji, ANSI/bidi/zero-width/tags, C1 runs, boundary lengths 256/257, max 0..1000) — but reads at most `max_chars + 1` input chars, allocates O(max_chars), and uses a running counter: a 16 MiB C1 string capped at 256 costs **peak ≤ 4 KiB, total ≤ 8 KiB** (today 48 MiB). → tests: `h1c_followups.rs::regression_sanitize_capped_equals_sanitize_then_cap`, `alloc_amplification.rs::sanitize_capped_allocates_only_its_output`.

B12. **[H1c-2]** Given a Table whose cell is a 15 MiB C1 string (borrowed by serde), when parsed, then the cell shows `MAX_CELL_CHARS` = 256 chars (255 × U+FFFD + `…`) and parsing costs **peak ≤ 1 MiB** (today 45 MiB); given a 15 MiB C1 `metadata.name`, then the displayed row name is ≤ 253 chars (`MAX_ROW_NAME_CHARS`) and the cost is at most the owned `String` copy (1× body — accepted residual, already bounded by the body cap) **+ 1 MiB** (today 60 MiB). Column `name`/`description` use `sanitize_capped` with `MAX_COLUMN_NAME_CHARS` (64) / `MAX_COLUMN_DESCRIPTION_CHARS` (256). Output stays byte-identical for every JSON shape. → tests: `alloc_amplification.rs::table_c1_heavy_string_cell_is_capped_before_it_is_sanitized`, `alloc_amplification.rs::table_c1_heavy_row_name_costs_at_most_its_own_copy`; frozen guard: `response_hardening.rs::regression_table_cell_matches_cell_text_for_every_json_shape` (design.md §4; spec.md "Huge control-character table cell").

B13. **[H1c-2]** **Ruling Q4 (decided):** `sanitize_event_text(s, max_bytes)` uses the scan window **W = 4 × max_bytes + 4 chars** (≈ 4 100 for the 1024-byte message cap). `s` ≤ W ⇒ exactly today's pipeline (neutralize → `mask_url_userinfo` → `describe::sanitize_text(…, max_bytes)`). `s` > W ⇒ the same pipeline on the W-char prefix, **except** a URL authority still open at the prefix end (`://` seen, no whitespace/quote after it) is masked **entirely** as `***` (over-masking is the safe error, CS-08b-1 M1); if the result was not byte-capped, the truncation marker ` …[truncated]` (`describe::TRUNCATION_MARKER`) is appended. A 100 000-char password cut by the window never leaks (3 prefix shapes); a huge input's output equals its prefix's output; a 16 MiB C1 message costs **peak ≤ 64 KiB, total ≤ 256 KiB** (today 48 MiB). `describe::mask_url_userinfo` / `describe::sanitize_text` behaviour is unchanged (only a new `pub(crate)` helper beside them). → tests: `h1c_followups.rs::regression_event_text_never_leaks_userinfo_cut_by_a_scan_window`, `h1c_followups.rs::regression_event_text_of_a_huge_input_equals_that_of_a_prefix`, `alloc_amplification.rs::event_text_is_capped_before_it_is_sanitized` (design.md §4).

B14. **[H1c-2]** **Ruling Q2 (decided):** one shared budget `MAX_LIST_SAMPLE_CONTAINERS = 16 384` containers per `PodMetricsList` decode (enforced inside `impl Deserialize`, via `DeserializeSeed`): an item over `MAX_SAMPLE_CONTAINERS` (256) while `remaining ≥ 256` keeps the old per-item semantics (item kept, `containers_truncated = true` ⇒ `InvalidResponse` for that sample, consumes 256); an item needing more than `remaining` (< 256) is **dropped**, every later item is drained (`IgnoredAny`), `items_truncated = true`; 0-container items always fit (even at `remaining == 0`). `pod_usage_list` stays `Available` with `truncated = items_truncated`: the 2000×256 flood keeps ≤ 64 complete items, ≤ 16 384 containers, **peak ≤ 2 × budget × size_of::<ContainerMetrics>() + 1 MiB** (today 35.5 MiB); a realistic 2000 pods × 8 containers = 16 000 fits untruncated. Single-pod decode (`fetch_pod_metrics`) and all pub fields/wire types are unchanged. → tests: `h1c_followups.rs::metrics_list_container_budget_is_shared_across_items`, `h1c_followups.rs::metrics_usage_list_over_the_container_budget_is_truncated`, `h1c_followups.rs::regression_per_item_container_cap_keeps_its_semantics_under_the_budget`, `alloc_amplification.rs::metrics_list_containers_share_one_budget` (design.md §5; spec.md "Container flood in a metrics list").

B15. **[H1c-2]** The table cell writer (`push_capped` / `push_json_string` / `write_seq` / `write_map`) keeps a **running char counter** — O(cap) instead of O(cap²) (`buf.chars().count()` per push is gone from the write loops); results stay byte-identical. → test (output identity): frozen `response_hardening.rs::regression_table_cell_matches_cell_text_for_every_json_shape`; the complexity property itself is not allocation-measurable → evidence **EVD-cs-h1c-2** (tasks.md H1c-2 DoD `git grep "chars().count()"` + review; design.md §Test map "review").

B16. **[H1c-2]** Bounded-decode regressions stay green with the new reader/sanitizers: a 5M-element cell array + 500k extra cells stay ≤ 1 MiB peak; 1M `verbs` + 1M `shortNames` discovery entries stay ≤ 1 MiB; 40 events × ~45 KiB `managedFields` are never materialised (≤ 3 × body + 1 MiB); the counting allocator attributes only the measured thread (8 MiB visible on it, 8 MiB on another thread invisible). → tests: `alloc_amplification.rs::regression_table_huge_cell_array_and_cell_count_stay_bounded`, `regression_discovery_huge_verbs_and_short_names_stay_bounded`, `regression_events_managed_fields_are_never_materialised`, `counting_allocator_sees_only_the_measured_thread` (harness control for B2/B11–B14; green at `[red]`; design.md §3).

### H1c-3 — static transport reasons, escaped echo, PodRow sanitizer (design.md §6/§7, L1/L2/L8)

B17. **[H1c-3]** **Ruling Q1 (decided):** `kube::Error::Service(_)` (every middleware/connector failure, incl. hyper-util "connection refused") maps to `K8s { code: Unknown, reason: "request failed", hint: <existing reachability hint> }` — the connector detail is deliberately lost from `reason` (a follow-up change may add static connector tokens via downcast; out of scope here). `kube::Error::Auth(_)` (incl. `AuthExecRun` whose `Display` prints exec-plugin stdout/stderr) maps to `K8s { code: Unknown, reason: "authentication failed", hint: <static, actionable> }`. No exec/service text, token marker, or escape leaks into any field; hints are never empty (D7). The `K8s{Unknown}` variant is kept (no IPC kind change; connect-time auth stays in `auth/mod.rs`, Zone A, untouched). → test: `h1c_followups.rs::service_and_auth_errors_get_a_static_reason` (design.md §7; spec.md "Exec plugin output in an auth error").

B18. **[H1c-3]** Any other transport variant (e.g. `ReadEvents`) maps to `reason = sanitize_capped(&other.to_string(), 160)`: the transport text is kept ("boom"), passes the shared sanitizer (no raw ANSI/bidi/zero-width), ≤ 160 chars, non-empty hint; the misleading "URL/host only — no bodies" comment is corrected. → test: `h1c_followups.rs::other_transport_summaries_are_sanitized_and_capped` (design.md §7).

B19. **[H1c-3]** `validate_log_request` echoes **every** caller value (pod, namespace — including the namespace inside the pod hint `k8x get pods -n …`, container) through `k8x_core::echo::escaped_preview` (first `MAX_ECHO_CHARS` = 64 input chars, `char::escape_default`); the error keeps class `K8xError::Config`, the field name, and the "DNS-1123" guidance; plain invalid names are still shown verbatim. → tests: `h1c_followups.rs::log_request_validation_echoes_names_escaped_and_capped`, `h1c_followups.rs::regression_plain_invalid_log_names_are_still_shown` (design.md §6; frozen `validation_error_is_usage_class_and_actionable` kept).

B20. **[H1c-3]** The `cluster_connect` cancelled message is `k8x_core::echo::cancelled_connect_message(context)`: `None` ⇒ exactly `connect to the current context was cancelled`; `Some(c)` ⇒ ``connect to `<escaped_preview(c)>` was cancelled`` — a hostile context renders as visible `prod\u{1b}[2J\u{202e}x` text, a 1000-char name is capped at 64 chars; plain names (`eks-prod`, EKS ARNs) are byte-identical (frozen `wire_connect.rs`, `api.connect.test.ts`, `App.authwait.test.tsx` kept). → tests: `echo_connect.rs::hostile_context_names_are_escaped_and_capped`, `echo_connect.rs::regression_plain_context_names_are_echoed_unchanged`. The `commands.rs` closure wiring itself has no test target (`k8x-app` `autotests = false`, tauri#14580) → evidence **EVD-cs-h1c-2** (tasks.md H1c-3 step 8: `git grep "was cancelled" crates/k8x-app/src` leaves only doc comments).

B21. **[H1c-3]** **Ruling Q5 (decided):** `pod_row` passes **name, namespace, ip, node** through `sanitize_capped(…, MAX_POD_TEXT_CHARS = 253)` and **status** through `sanitize_capped(…, MAX_POD_STATUS_CHARS = 64)`: OSC 52 clipboard escapes, ANSI, BEL, bidi/zero-width in any of the five fields are neutralized (U+FFFD) while visible text survives ("Evil"); over-long values are capped; plain DNS-1123 values (`web-1`, `shop`, `CrashLoopBackOff`, `10.0.0.7`, `worker-2`) are unchanged; the `<unnamed>` fallback and watch identity (`uid`, `pod_table.rs`) are untouched. → tests: `h1c_followups.rs::pod_row_text_fields_go_through_the_shared_sanitizer`, `h1c_followups.rs::regression_plain_pod_row_values_are_unchanged` (design.md §7; spec.md "Terminal escape in pod status").

B22. **[H1c-3]** No wire drift: `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` is clean after H1c-3 (and after the whole change). → no dedicated acceptance test: tasks.md DoD H1c-3/H1c-4 → evidence **EVD-cs-h1c-2**.

### H1c-4 — InspectorEvents under React StrictMode (design.md §8, L3; see ui-ux.md)

B23. **[H1c-4]** Given the Events section mounted inside `<StrictMode>` (dev double-mount: effect → cleanup → effect), when the first load resolves, then the events list is shown — **no permanent "Loading events…"** — with at most **2** `loadEvents` calls for the double mount; the loading state always settles (list, empty, or error). No props/testid/copy/in-flight contract change (CS-H1 §5). → test: `InspectorEvents.strictmode.test.tsx` — "the first load is shown (no stuck 'Loading events…')" (design.md §8; spec.md "StrictMode mount").

B24. **[H1c-4]** Given the load has settled under StrictMode, when `reloadToken` changes (Inspector Refresh), then exactly **one** additional `loadEvents` call starts immediately. → test: `InspectorEvents.strictmode.test.tsx` — "Refresh after the load settled reloads immediately".

B25. **[H1c-4]** Given a load is pending under StrictMode, when Refresh fires ×3, then **no** extra call starts; when the pending load settles, exactly **one** coalesced follow-up starts and its result is shown (in-flight cap unchanged). Frozen `InspectorEvents.inflight.test.tsx` (2 tests) and `InspectorView.events.test.tsx` (12 tests) stay green without modification. → test: `InspectorEvents.strictmode.test.tsx` — "the in-flight cap still holds: Refresh while pending coalesces into one follow-up" (design.md §8; ipc-contract.md §20.6).

B26. **[H1c-4]** Whole-change verification on the real path and in the UI: the four capped paths work against the kind fixture cluster, and the Inspector shows events after open and after Refresh (mock dev server, StrictMode). → no dedicated acceptance test for these runs: evidence **EVD-cs-h1c-4** (`just kind-up && just it …`, design.md §Evidence plan) and **EVD-cs-h1c-3** (UI screenshots or "manual check needed" + procedure, as CS-08b).

## 4. Flows

Main flow — capped read of one request (H1c-1, design.md §1; all four paths):

1. Caller wraps **send + body read** in its existing per-path timeout (metrics 10 s, events 10 s, discovery 15 s, table 30 s). `fetch_capped` builds the request internally from `kube::core::Request` (`CappedGet::List(lp)` / `Get(name)`); build error ⇒ `FetchError::Kube(BuildRequest)`, bad accept header ⇒ `FetchError::Read`.
2. `client.send(req.map(kube::client::Body::from))` (same tower auth/refresh stack as before); send error ⇒ `FetchError::Kube(e)`.
3. **4xx/5xx:** poll frames (`http_body::Body::poll_frame`) until `MAX_ERROR_BODY_BYTES + 1` bytes are copied, then **stop polling and drop the body** (no drain). Frame error mid-body ⇒ treated as over-cap. Classify: body fits + decodes + `code` agrees ⇒ use `reason`/`details.group`/`details.kind`; otherwise nothing from the body (B6/B7). Return `FetchError::Kube(Api(Status{ code: <HTTP status>, message: "", … }))`.
4. **Other statuses (2xx …):** read frames into a `Vec` that grows only with received bytes; `> cap` ⇒ `TooLarge` (stop immediately); frame error ⇒ `Read`; trailers ignored.
5. Caller mapping unchanged: table ⇒ `table_api_error` (406 "table not supported", 410 token-or-"Expired", 400 selector refinement) / `response_too_large` / `invalid_table_response`; metrics ⇒ `classify_metrics_error` / `TooLarge` / `Error` / `InvalidResponse`; events ⇒ `map_kube_error(…, "list", "events", ns)` / `too_large_response()` / `invalid_events_response()`; discovery keeps its mapping. The IPC error reaches the UI/CLI exactly as today — only the string content differs.

Alternative flows:

- **Cancel (connect):** user cancels `cluster_connect` ⇒ `cancelled_connect_message(context.as_deref())` (B20) ⇒ `IpcError::Cancelled` with the escaped message; plain names byte-identical, auth-wait UI unchanged.
- **Retry / reconnect:** no new retry logic. Inspector Events **Retry** reloads events only (never the describe); Inspector **Refresh** reloads describe + events; the in-flight cap coalesces Refreshes (B25). Reconnect/discovery throttle behaviour is CS-H1's and unchanged.
- **StrictMode double mount (H1c-4):** mount → load (req 1) → StrictMode cleanup supersedes req 1 **and releases the in-flight lock** → effect re-runs → load (req 2) → result shown. Design.md §8 allows either fix shape: (a) unmount cleanup resets `inFlightRef`/`pendingReloadRef`/`prevLoadRef`, or (b) track the in-flight request id instead of a boolean. Superseded/unmounted results are still dropped; at most one request in flight.
- **Metrics list over budget (H1c-2):** decode items against the shared `remaining` budget → first item that does not fit is dropped → all later items drained → `items_truncated = true` → `pod_usage_list` returns `Available { truncated: true }` with the kept complete items (B14).

## 5. States & data

| State | Trigger | What user sees / CLI prints | Exit code / IPC error |
|---|---|---|---|
| loading (events, first load) | Inspector opened, describe shown, `resource_events` pending | "Loading events…" (`role=status`); under StrictMode it **always settles** (B23); reloads keep the previous list | — (pending) |
| empty (events) | 0 events returned | "No events found — Kubernetes keeps events for about 1 hour by default." | ok, `{ events: [], truncated }` |
| ok (events) | ≤ 100 events, newest first | heading `Events (n · w warning(s))`; rows: type (⚠ + text for Warning), reason, age, `from <source>`, message | ok |
| ok, truncated (events) | > 100 matches or server pagination | + "Showing N events — more exist; the list may be incomplete." | ok, `truncated: true` |
| error (events) | `resource_events` rejects | k8s: `reason — hint`; other kinds: `message`; else "Unexpected error" + **Retry** (describe stays visible) | `IpcError` kinds unchanged |
| error: forbidden / auth / not found / server (4 paths) | 4xx/5xx, capped read | reason token (`Forbidden`, …) or `http <code>`; static actionable hint; metrics shows "—" + reason (ui-shell.md §7 `metrics-unavailable`) | `K8s { code: <from HTTP status> }` |
| error: unreachable (transport) | connector/middleware failure | `request failed` + reachability hint (B17) | `K8s { Unknown }` |
| error: auth (post-connect) | exec plugin / credentials rejected | `authentication failed` + static hint; **no plugin output** (B17) | `K8s { Unknown }` |
| error: invalid input (logs) | bad pod/namespace/container | `Config` message, field name + "DNS-1123" guidance, escaped ≤ 64-char echo (B19) | `Config` ⇒ CLI usage class, exit 1 |
| cancelled (connect) | user cancels connect | ``connect to `<escaped_preview(ctx)>` was cancelled`` (B20) | `IpcError` kind `cancelled` |
| ok, truncated (metrics list) | > 16 384 containers total | usage list available, marked truncated; kept samples complete (B14) | ok, `truncated: true` |
| ok (pods CLI/table/watch) | hostile escapes in name/ns/ip/node/status | U+FFFD-neutralized, capped text; plain values unchanged (B21) | ok |

## 6. Errors & messages

Exact user-facing wording (all English; mapping in `crates/k8x-kube/src/error.rs`, `table.rs`, `metrics.rs`, `events.rs`, `logs.rs`, `crates/k8x-core/src/echo.rs`):

- API errors on the four capped paths: `reason` = server token only if `^[A-Za-z]{1,64}$` (`status_reason_token`, CS-H1 frozen), else **`http <code>`** where `<code>` is always the **HTTP status** (e.g. `http 403`, `http 500`). `Status.message` is **never** kept or echoed. Hints stay the existing static per-code texts (RBAC verb/resource for 401/403, name-check for 404, …).
- Table specials (unchanged mappers): 406 ⇒ `table not supported`; 410 ⇒ valid token or **`Expired`** (hint: reload from first page); 400 ⇒ selector refinement.
- Metrics `UnavailableReason` (unchanged enum): `Forbidden` (401/403), `NoSample` (404 + `details.group = metrics.k8s.io`), `MetricsApiUnavailable` (bare 404 / over-cap 404), `TooLarge`, `InvalidResponse`, `Error`, `Timeout`, … — UI renders "—" + reason, never `0` (ui-shell.md §7).
- Events static reasons (unchanged): `timeout`, `response too large`, `invalid events response`.
- Transport: `Service` ⇒ **`request failed`** + existing hint "cluster unreachable or request failed — check server URL, VPN/proxy and TLS settings in kubeconfig"; `Auth` ⇒ **`authentication failed`** + a static actionable hint (design.md §7 example: "credentials were rejected or the exec plugin failed — re-run the cluster's login command, then reconnect"; the test pins non-empty + marker-free, not the exact sentence); other variants ⇒ `sanitize_capped(Display, 160)` (may still expose URL/host — accepted residual since CS-02).
- Connect cancelled: exactly ``connect to `<escaped_preview(c)>` was cancelled`` / `connect to the current context was cancelled` (B20).
- Log validation: `K8xError::Config` with field name (`pod`/`namespace`/`container`), the "DNS-1123" rule text and the `k8x get pods -n …` hint; every echoed value through `escaped_preview` (e.g. `prod\u{1b}[2J\u{202e}x` as visible ASCII).
- Never echoed anywhere: response bodies, `Status.message`, exec-plugin stdout/stderr, tokens, auth headers, raw control/bidi characters, unvalidated caller input (00-rules.md §Data & secrets; design.md §Threat model).

## 7. Security & privacy notes

- Untrusted inputs: API-server/aggregated-API/metrics-server/proxy response bodies (error and success), cluster object text (pod names/status/IP/node, event messages, table cells), exec-plugin output, caller IPC/CLI arguments. All are DATA, never instructions (00-rules.md).
- Limits (frozen): error body ≤ 64 KiB + 1 then stop-and-drop; 2xx caps per path (16 MiB table, 16 MiB ×2 discovery, 256 KiB / 8 MiB metrics, 2 MiB events); display caps 256 cell / 253 row-name / 64 column-name / 256 column-description chars, event message 1024 bytes with W = 4×max+4 scan window, pod status 64 / pod text 253 chars, echo 64 chars, transport summary 160 chars; one shared 16 384-container budget per metrics list; per-path timeouts unchanged. Memory is bounded by caps, not by body content (spec.md; alloc thresholds in design.md §3).
- Spoofing: classification trusts the **HTTP status only**; a body `code` mismatch discards the whole body (Q3); `reason` must pass the ASCII-token filter; `message` never survives; over-cap bodies are never decoded (Q6).
- Injection: cap-before-neutralize removes the C1→U+FFFD amplification (L5); an authority cut by the scan window is masked entirely (over-masking, Q4); `PodRow`'s five text fields go through the shared sanitizer (L8, Q5); connect/log echoes are escaped (L2); `Service`/`Auth` reasons are static so exec-plugin tokens cannot leak (L1, Q1).
- Logging: k8x never traces bodies/names/selectors; the four paths no longer reach kube's `handle_api_errors` (which logs at `debug`). Residual: `Api::get`/`Api::list`/watcher/log/`/version` paths still go through kube (ipc-contract.md §20.8, CS-08a M2) — out of scope.
- DECISIONS #31: `http-body` direct dependency already added (`5094166`, Claude) — **no further dependency**, no `http-body-util`; `unsafe` **only** in `crates/k8x-kube/tests/alloc_amplification.rs`, every block with `// SAFETY:`; production code stays `unsafe`-free and `unwrap`/`expect`/`panic!`-free. `just guard` will flag the test `unsafe` + the re-enabled `#[ignore]` removal ⇒ **`integrity-ack` is expected** (proposal.md §Impact; tasks.md DoD H1c-4).
- Accepted residuals (design.md §3/§Threat model): owned `String` fields cost 1× their length (bounded by body caps); transport summaries may expose URL/host (since CS-02); open-authority over-masking.

## 8. Out of scope

Implementer must NOT build any of these (tasks.md FORBIDDEN; design.md):

- Any IPC wire-shape change, new field/type, `bindings.ts` drift; new CLI command/flag/setting; new UI control/keybinding; `InspectorView.tsx` edits.
- Any dependency change (`Cargo.toml`/`Cargo.lock`/`ui/package.json` — done at `5094166`); `http-body-util`; `cargo generate-lockfile`.
- Zone A (`auth/**`, `kubeconfig/**`, `client.rs`, `*redact*`, `docs/agent/**`, `zones.toml`); connect-time auth flow (`auth/mod.rs`) unchanged.
- The §20.8 residual paths: pod spec via `Api::get`, `Api::list`, watcher, log streaming, `/version` — no new `Api::get`/`Api::list`/`request_stream`/`request_text` calls anywhere.
- Static connector-token classification (`connection refused` / `dns error` / `tls error` via downcast) — possible follow-up, **separate change** (design.md Q1).
- Changes to `describe::mask_url_userinfo` / `describe::sanitize_text` behaviour; new `tracing`/`log` of bodies/names/selectors; new timeouts; `#[allow(...)]`/`eslint-disable`/`.skip`/`#[ignore]`; `unsafe` outside test files; modifying any acceptance or frozen test.
- Live events / watch for the Inspector (CS-13a), volumes/probes (CS-08b-2), metrics UI changes.

## 9. Spec conflicts / open questions

**None unresolved.** proposal.md, design.md (frozen interfaces), tasks.md, specs/response-hardening/spec.md and all 40 committed acceptance tests were cross-checked and agree (test counts 12/11/12/2/3; red lists per step match tasks.md; no frozen test superseded, design.md §2).

Rulings applied — architect (Claude), this review round; they **confirm the frozen defaults** of design.md §"Câu hỏi mở", so the docs are consistent and these are decided, not open:

| # | Ruling (decided) | Where reflected |
|---|---|---|
| Q1 | `kube::Error::Service` ⇒ static `request failed` (loses "connection refused" detail; hint still guides) | B17, §6 |
| Q2 | Metrics list container budget 16 384 total; items past the budget dropped, the rest drained, list marked truncated | B14 |
| Q3 | A body `Status.code` differing from the HTTP status ⇒ body ignored entirely | B6 |
| Q4 | Event-text scan window 4×max_bytes+4 chars; an authority cut by the window is masked entirely | B13 |
| Q5 | Sanitize `PodRow` name/namespace/ip/node as well as status | B21 |
| Q6 | Error body > 64 KiB ⇒ `http <code>` even if a valid reason would be in it | B7 |
| Q7 | Done by Claude: `docs/agent` updated for DECISIONS #31 (commit `f48b140`) | §7 |

Also decided (DECISIONS #31, maintainer 2026-11-13): `http-body` is a direct dependency (already added, `5094166`); `unsafe` only in test files with `// SAFETY:`. No wire-shape change.
