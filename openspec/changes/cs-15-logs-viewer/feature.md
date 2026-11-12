# cs-15-logs-viewer — Feature description

- Surfaces: **UI** (no CLI change — CS-04 `k8x logs` and `logs.rs` bodies stay frozen; design.md §"Sự thật đã kiểm" 3)
- Depends on: CS-04, CS-05, CS-06, CS-18a, CS-18b — base `ai/cc/p1-integration` @ `d6e4169` (design.md §Base; docs/vi/TASKS.md CS-15 row)
- Source of truth: `proposal.md`, `design.md` (frozen interfaces), `tasks.md`, `specs/logs-viewer/spec.md`; acceptance tests (READ-ONLY, commit `38a3910` [red], pinned `8f1a9ae`):
  - Rust: `crates/k8x-core/tests/{credit,subscriptions_prefix,wire_logs}.rs`, `crates/k8x-kube/tests/log_stream.rs`
  - UI: `ui/src/lib/logs/{text,ring,search,sessions}.test.ts`, `ui/src/lib/api.logs.test.ts`, `ui/src/lib/shell/shellStore.session.test.ts`, `ui/src/components/PodsTable.logs.test.tsx`, `ui/src/components/logs/LogsView.test.tsx`, `ui/src/App.logs.test.tsx`
- Companion doc: `ui-ux.md` (layout, wireframes, interaction). This doc owns behaviour, the test index, and the architect rulings (§9).

## 1. Goal

After this change the maintainer can open any pod's logs as a durable `logs` activity in the bottom zone straight from the live pods table, and follow them with auto-pause, search, wrap, timestamps, container/previous selection and since/tail — always seeing exactly how many lines are shown and how many were dropped (UXR-6, F3 "never cut silently"; proposal.md §Why). Lines stream over one dedicated Tauri Channel per session with credit-based backpressure, so a paused UI stalls the apiserver read instead of growing Rust memory (ipc-contract.md §7.2/§15).

## 2. Users & entry points

- Who: cluster operator / maintainer (logs is daily task #2 after pod status — proposal.md §Why, research/user-habits §2.1). No AI-agent surface in this change.
- Entry points:
  - UI: per-row **Logs** button in the live pods table (`PodsTable` prop `onOpenLogs`, last cell, `aria-label="Logs for <pod>"`) → opens `{ kind: "logs", clusterId: <cluster of the pods tab>, namespace: pod.namespace, target: "pod/<name>", zone: "bottom" }`; re-opening the same pod focuses the existing tab (CS-18a dedupe). design.md §"Lệch" 10, §"App wiring"; ui-shell.md §14.1.
  - Keybinding `l` (`resource.logs`) is **not** bound here — CS-08 owns row selection + single-letter keys and will call the same `openLogs(pod)`; the tab opens in the bottom zone (architect ruling Q6, §9).
  - IPC (frozen, design.md §"Frozen interfaces"; ipc-contract.md §6.3/§15): `logs_start(request, onEvent: Channel<LogEvent>) → LogsHandle {sessionId}`, `logs_ack(sessionId, bytes)`, `logs_stop(sessionId)`, `resource_pod_containers(clusterId, namespace, pod) → PodContainers`.

## 3. Behaviour (numbered, testable)

Every acceptance test maps to ≥1 B-item via the index in §3.1 (test names only). B-items or parts without an automated test cite an evidence ID (design.md §"Evidence plan").

- **B1 — Entry & activity.** Given a connected cluster with the live pods view in main, when the user presses a row's Logs button, then a tab `Logs · pod/<name>` opens focused in the bottom zone and the stream starts; pressing it again for the same pod focuses the existing tab without a second stream; the pods view stays live in main. Without the `onOpenLogs` prop the table is byte-for-byte the CS-06 table. → tests: index rows P1–P3, A1–A2, S1.
- **B2 — Container resolution & picker.** Given a logs tab, when containers load, then the picker lists main → init → ephemeral containers (labels `name`, `name (init)`, `name (ephemeral)`), only DNS-1123 names, ≤ 64, with `restartCount` (negative/missing → 0); the default is the `kubectl.kubernetes.io/default-container` annotation when it is a valid listed name, else the first main container, else none; the response carries only name/kind/restartCount; the fetch is bounded by a 10 s timeout and validates names before any request. → tests: L11–L17, W5, U1, U4, V2 (partial).
- **B3 — Start defaults & session store.** Given a mounted logs tab without a session, when it starts, then it loads containers and calls `startLogs` with the default container, `previous: false`, `tailLines: 500`, `sinceSeconds: null`, `follow: true`; phase is `starting` with an empty buffer; a new `start` for the same activity supersedes the old one (old handle stopped, fresh buffer, late events/handles ignored); ended/failed clear `sessionId` and report it once; `stop` keeps the buffer and is idempotent; `dispose`/`disposeAll` forget entries. → tests: V1–V2, S2–S10, A1 (args).
- **B4 — Wire contract.** Given the frozen IPC surface, when payloads cross the boundary, then shapes/casing are exactly: camelCase `LogsStartRequest`; `LogsHandle {sessionId}`; `LogEvent` tag `kind` = `lines {seq, lines: {ts, text}[], bytes}` / `status {seq, status}`; `LogStatus` tag `state` = `live` / `ended {reason: eof|stopped}` / `failed {error: IpcError}`; `PodContainers {containers, defaultContainer}`; all frozen constants hold (credit 256 KiB, batch 500 lines/64 KiB, tick 50 ms, queue 256, caps 8/16, tail ≤ 50 000, since ≤ 31 536 000, open timeout 30 s, id prefix `l-`, id ≤ 64 chars, line cap 16 KiB, containers ≤ 64/10 s). → tests: W1–W5, L5.
- **B5 — Request validation.** Given any `logs_start`/`resource_pod_containers` call, when arguments are invalid, then the error is `Invalid` naming the field (`cluster`, `namespace`, `pod`, `container`, `tailLines`, `sinceSeconds`) and **no** apiserver request is made (DNS-1123 via CS-04 rules; `"*"` is not a valid namespace here); `tailLines`/`sinceSeconds` bounds are inclusive (0 and > max rejected); a valid request maps to CS-04 `LogRequest` with `timestamps: true` always. → tests: W6–W9, L4, L8, L17.
- **B6 — Stream delivery.** Given a valid request, when the apiserver streams, then exactly one GET `…/pods/<pod>/log?container=…&tailLines=…&timestamps=true` is issued; lines are lossy-decoded, `\n`/`\r\n` stripped, RFC3339-ish prefixes split into `LogLine.ts` (first chunk only); physical lines > 16 KiB arrive as consecutive chunks with suffix ` …[truncated]` on non-final chunks, never dropped; EOF → `Ok`; a dropped receiver ends the stream promptly with `Ok`; on kind, real apiserver lines carry timestamps. → tests: L1–L3, L6–L7, L10, L18 (e2e, `just it log_stream`), W2.
- **B7 — Credit, backpressure & caps.** Given a live session, when the UI does not ack, then Rust sends only while outstanding < 256 KiB and then stops reading (no drop, no buffering beyond the batch + 256-line queue); acks are clamped to outstanding (over-ack creates no credit); batches flush at 500 lines / 64 KiB / 50 ms tick; `seq` starts at 1 and increments per event; ids `l-<n>` are never reused; caps are 8 sessions/cluster and 16/window (start beyond a cap → `Invalid` naming the cap); `logs_ack`/`logs_stop` with empty/>64-char ids → `Invalid`, unknown/ended/other-window ids → no-op `Ok`. → tests: C1–C6, R1–R4, W1, U5–U6; pump batch/flush ordering and RSS bound: manual EVD-cs-15-4 (k8x-app has no test targets, tauri#14580).
- **B8 — Adapter & mock mode.** Given `lib/api.ts`, when `startLogs` runs under Tauri, then it creates ONE Channel, forwards every message synchronously in order (including before the invoke resolves), acks `bytes` after `onEvent` returns (pre-id bytes summed into one ack), swallows ack failures, `stop()` is idempotent (delivery stops at once, `logsStop` once, never rejects), and a synchronous failure rejects with the typed `IpcError` with nothing delivered after. In fixture mode: `mock-l-<n>`, `live` → one `lines` (tail of `MOCK_LOG_LINES`, all when `tailLines: null`) → `ended eof` only when `!follow`; `podContainers` resolves the fixture, a synthetic single `app` container for other `MOCK_PODS`, or 404; no network, no acks. → tests: U1–U8.
- **B9 — Viewer controls.** Given a logs tab, when the user changes container, then the stream restarts with `previous: false`; the Previous-container toggle is disabled with a title when `restartCount === 0`, otherwise restarts with `previous` flipped; Tail (`100/500/1000/5000/All`) and Since (`All time/5m/15m/1h/6h/24h`) selects restart the stream; Wrap and Show-timestamps are display-only (no restart); after Load older the tail select gains one extra selected option for the non-preset value (2000/8000/32000/50000) which disappears when a preset is re-selected; Load older restarts with `min(tail×4, 50 000)` and is absent when tail is All. → tests: V5–V9.
- **B10 — Follow, pause & line accounting.** Given a live stream, then follow is on by default; scrolling up (beyond 4 px slack), turning follow off, or jumping to a search match pauses the view while lines keep entering the ring; while paused with new lines a `<n> new line(s)` indicator shows and pressing it resumes follow at the end; `End` in the line region / scrolling back to the bottom re-enables follow (no jsdom test — manual EVD-cs-15-2). The status line always reads exactly `formatShowing(...)`: `Showing N line(s)` + ` from <firstTs>` when known + ` · D older line(s) dropped (buffer limit)` when D > 0 (en-US grouping). The UI ring holds ≤ 50 000 lines and ≤ 16 Mi chars, evicts oldest first, always keeps the newest line, sanitizes once, numbers lines from 1. → tests: V10, T10–T12, G1–G6; scroll/End: manual EVD-cs-15-2.
- **B11 — Search.** Given loaded lines, when the user types, then search is case-insensitive literal by default (≤ 1024 chars) or regex compiled only through the CS-06 `compileSafeRegex` guard; hits are highlighted with `<mark>`, the counter shows `<i>/<n>` (`0/0` when no hits, absent without a query); typing jumps to the first match, `Enter`/`Shift+Enter` and Next/Previous step with wrap-around and pause follow; `/` in the line region focuses the search box; `Esc` clears the query; a rejected regex shows the guard's message inline and runs no search; matching runs on sanitized text only (never timestamps), ≤ 10 000 matches (`capped`), ≤ 100 ranges/line, zero-length matches skipped. There is **no** filter-only mode (ruling Q3). → tests: Q1–Q11, V11–V14.
- **B12 — Untrusted content.** Given log text from the apiserver/container, when displayed or searched, then ANSI CSI/OSC/2-byte/8-bit escapes are removed (unterminated through end of string), `\r` dropped, other C0 (except TAB)/C1/bidi controls replaced by U+FFFD, linear-time on hostile input; rendering is React text only (markup stays literal, no `innerHTML`, no `<img>` from log text); API error bodies never reach the UI (CS-04 mapping; container names in hints filtered); pod env/image/command never leave `pod_containers`; log line content is never written to application logs (`tracing`: ids + counters only). → tests: T1–T9, G2, V3, L9, L13, L15.
- **B13 — Stream states & Restart.** Given the view, then a skeleton shows **only** while containers load or phase is `starting` with 0 lines (never for ended/failed, even at 0 lines); a start failure or mid-stream `failed` shows the sanitized error (k8s: reason + hint; other kinds: message) with Restart, keeping lines already received; EOF shows `Stream ended`, user/cluster stop shows `Stream stopped`, both with Restart; a container-load failure shows the error and Restart retries the load; Restart re-runs with the same options. A broken stream is **not** auto-reconnected (ruling Q2). → tests: V15–V18, W3, S4, S6.
- **B14 — Lifecycle & close.** Given a logs session, then hiding the tab (tab/zone switch, Move-to, window context switch) keeps it streaming on its pinned cluster — the tab shows its pinned context label and is never stale; unmount/remount of the view neither stops nor restarts it; closing a live tab asks `Stop and close` / `Cancel` (Escape = Cancel; confirm → `dispose` then close), an ended tab closes directly; Close all keeps live logs tabs; `setSession` records/clears `sessionId` only for session kinds, is a same-object no-op otherwise and never touches focus/history/recency; window reload/destroy stops all the window's sessions silently (`stop_window_logs`), disconnect/reconnect-replace stops the cluster's sessions (`stop_cluster_logs`, best-effort `ended {stopped}`). → tests: V4, H1–H4, A3–A7, S9–S10; window reload / disconnect cleanup and confirm screenshots: manual EVD-cs-15-3, EVD-cs-15-4.

### 3.1 Test → B-item index (names only)

File keys: **C** = `crates/k8x-core/tests/credit.rs` · **R** = `crates/k8x-core/tests/subscriptions_prefix.rs` · **W** = `crates/k8x-core/tests/wire_logs.rs` · **L** = `crates/k8x-kube/tests/log_stream.rs` · **T** = `ui/src/lib/logs/text.test.ts` · **G** = `ui/src/lib/logs/ring.test.ts` · **Q** = `ui/src/lib/logs/search.test.ts` · **S** = `ui/src/lib/logs/sessions.test.ts` · **U** = `ui/src/lib/api.logs.test.ts` · **H** = `ui/src/lib/shell/shellStore.session.test.ts` · **P** = `ui/src/components/PodsTable.logs.test.tsx` · **V** = `ui/src/components/logs/LogsView.test.tsx` · **A** = `ui/src/App.logs.test.tsx`.

| # | Test name | B |
|---|---|---|
| C1 | fresh_window_can_send_and_has_nothing_outstanding | B7 |
| C2 | zero_window_is_clamped_to_one_byte | B7 |
| C3 | sending_up_to_the_window_blocks_until_acked | B7 |
| C4 | over_ack_is_clamped_to_outstanding | B7 |
| C5 | ack_with_nothing_outstanding_is_a_no_op | B7 |
| C6 | counters_saturate_instead_of_overflowing | B7 |
| R1 | with_prefix_issues_prefixed_ids_never_reused | B7 |
| R2 | new_keeps_the_cs06_watch_prefix | B7 |
| R3 | with_prefix_still_enforces_the_per_cluster_cap | B7 |
| R4 | count_where_counts_matching_handles | B7 |
| W1 | frozen_constants | B4, B7 |
| W2 | lines_event_wire_shape | B4, B6 |
| W3 | status_event_variants_are_state_tagged | B4, B13 |
| W4 | start_request_deserializes_from_camel_case | B4 |
| W5 | handle_and_containers_wire_shape | B4, B2 |
| W6 | valid_request_maps_to_cs04_log_request_with_timestamps | B5 |
| W7 | optional_bounds_may_be_absent | B5 |
| W8 | bad_names_are_invalid_and_name_the_field | B5 |
| W9 | tail_and_since_bounds | B5 |
| L1 | split_timestamp_recognises_apiserver_prefixes | B6 |
| L2 | split_timestamp_leaves_other_lines_untouched | B6 |
| L3 | wire_bytes_counts_ts_and_text_utf8_bytes | B6, B7 |
| L4 | check_log_request_reuses_cs04_rules | B5 |
| L5 | ipc_line_cap_is_16_kib | B4 |
| L6 | streams_lines_splitting_timestamps_and_sends_the_right_query | B6 |
| L7 | over_cap_lines_are_chunked_never_dropped | B6 |
| L8 | invalid_names_are_rejected_before_any_request | B5 |
| L9 | not_found_is_actionable_and_never_echoes_the_body | B12, B13 |
| L10 | dropped_receiver_ends_the_stream_with_ok | B6 |
| L11 | containers_are_ordered_main_init_ephemeral_with_restart_counts | B2 |
| L12 | default_container_falls_back_to_first_main | B2 |
| L13 | untrusted_container_lists_are_filtered_and_capped | B2, B12 |
| L14 | pod_without_containers_has_no_default | B2 |
| L15 | pod_containers_fetches_the_pod_and_drops_everything_else | B2, B12 |
| L16 | pod_containers_is_bounded_by_its_timeout | B2 |
| L17 | pod_containers_validates_names_before_any_request | B2, B5 |
| L18 | e2e_streams_apiserver_lines_with_timestamps_and_lists_containers (`K8X_E2E`, `just it log_stream`) | B6, B2 |
| T1 | keeps plain text, unicode and TAB verbatim | B12 |
| T2 | removes ANSI CSI colour/cursor sequences | B12 |
| T3 | removes OSC sequences terminated by BEL or ST (hyperlinks, titles, clipboard) | B12 |
| T4 | removes other 2-byte escapes and 8-bit CSI | B12 |
| T5 | removes an unterminated CSI/OSC through the end of the string | B12 |
| T6 | drops carriage returns | B12 |
| T7 | replaces other C0/C1 controls and bidi overrides with U+FFFD | B12 |
| T8 | never lets markup-looking text change meaning (it is just text) | B12 |
| T9 | is linear on hostile input (no catastrophic scanning) | B12 |
| T10 | counts lines with singular/plural and en-US grouping | B10 |
| T11 | adds the first timestamp and the dropped count when known | B10 |
| T12 | is true within the slack, false above it | B10 |
| G1 | defaults to the 50k-line / 16M-char caps | B10 |
| G2 | appends in order, numbers lines from 1 and sanitizes text once | B10, B12 |
| G3 | evicts the oldest lines past the line cap and counts them | B10 |
| G4 | evicts by chars too, but always keeps the newest line | B10 |
| G5 | bumps version on append/clear, not on an empty append | B10 |
| G6 | stays fast at the cap (amortised O(1) append) | B10 |
| Q1 | returns null for an empty query | B11 |
| Q2 | literal is a case-insensitive substring — regex metacharacters are plain text | B11 |
| Q3 | rejects an over-long literal query | B11 |
| Q4 | regex mode compiles through the CS-06 ReDoS guard (case-insensitive) | B11 |
| Q5 | literal ranges cover every occurrence, case-insensitively | B11 |
| Q6 | regex ranges skip zero-length matches and are capped per line | B11 |
| Q7 | splits text into plain and hit segments | B11 |
| Q8 | returns matching buffer indices in order | B11 |
| Q9 | matches the sanitized text, never the timestamp | B11 |
| Q10 | caps the match list | B11 |
| Q11 | steps forward/backward with wrap-around | B11 |
| S1 | round-trips pod/<name> | B1 |
| S2 | start: starting phase + empty buffer, then calls startLogs with follow=true | B3 |
| S3 | events drive the buffer and the phase; snapshots are stable between changes | B3 |
| S4 | ended / failed clear the session id and report it once | B3, B13 |
| S5 | a stream that already ended before startLogs resolved never records the id | B3 |
| S6 | a synchronous startLogs failure becomes phase failed | B3, B13 |
| S7 | restart supersedes the old session: old handle stopped, new empty buffer, late events ignored | B3 |
| S8 | a handle resolving for a superseded start is stopped and ignored | B3 |
| S9 | stop keeps the buffer, marks ended/stopped, is idempotent; dispose forgets | B3, B14 |
| S10 | disposeAll stops every live session; unsubscribe stops notifications | B3, B14 |
| U1 | podContainers resolves the fixture, a synthetic single container, or 404 | B8, B2 |
| U2 | startLogs delivers live, then the tail of MOCK_LOG_LINES, and stays live when following | B8 |
| U3 | non-follow ends with eof; all lines when tailLines is null; stop cancels pending delivery | B8 |
| U4 | podContainers calls the command and returns its data | B8, B2 |
| U5 | invokes logsStart with the request and ONE channel; forwards every message in order | B8, B7 |
| U6 | acks happen after onEvent returns and ack failures are swallowed | B8, B7 |
| U7 | stop is idempotent: delivery stops at once, logsStop called once, never rejects | B8 |
| U8 | a synchronous failure rejects with the typed IpcError and delivers nothing after | B8 |
| H1 | records and clears the session of a logs activity | B14 |
| H2 | never touches focus, history or recency | B14 |
| H3 | is a no-op (same state object) for unknown ids, non-session kinds and unchanged values | B14 |
| H4 | a live logs tab survives Close all and LRU eviction (CS-18a rules apply once set) | B14 |
| P1 | without onOpenLogs the table is unchanged (no Actions column, no Logs buttons) | B1 |
| P2 | with onOpenLogs every row has a labelled Logs button that reports its pod | B1 |
| P3 | the button sits in the last cell of its row | B1 |
| V1 | exports the frozen defaults | B3 |
| V2 | loads containers, then starts with the default container, tail 500, follow on | B3, B2 |
| V3 | renders lines as inert text (ANSI stripped, markup not interpreted) with the showing line | B12, B10 |
| V4 | keeps streaming across unmount/remount (no new start, buffer kept) | B14 |
| V5 | timestamps and wrap are display toggles (no restart) | B9 |
| V6 | container picker lists every container and restarts on change (previous reset) | B9 |
| V7 | previous is enabled only for a restarted container and restarts with previous=true | B9 |
| V8 | tail and since selects restart the stream | B9 |
| V9 | Load older restarts with 4× the tail; absent when tail is All | B9 |
| V10 | pausing counts new lines; the indicator resumes follow | B10 |
| V11 | literal search highlights hits and steps with Enter / Shift+Enter (wrapping) | B11 |
| V12 | no hits shows 0/0; Escape clears the query | B11 |
| V13 | regex mode uses the ReDoS guard and shows its error inline | B11 |
| V14 | `/` in the log region focuses the search box | B11 |
| V15 | startup failure shows the sanitized error and Restart starts again | B13 |
| V16 | a failed status mid-stream keeps the lines and shows the error | B13 |
| V17 | ended (eof / stopped) is announced with Restart | B13 |
| V18 | container load failure shows the error and Restart retries the load | B13 |
| A1 | the pods row Logs button opens a pinned logs tab in the bottom zone and starts the stream | B1, B3 |
| A2 | opening logs of the same pod again focuses the existing tab (no duplicate stream) | B1 |
| A3 | closing a LIVE logs tab asks to stop the stream; Cancel keeps it, Stop and close stops it | B14 |
| A4 | Escape in the confirm cancels | B14 |
| A5 | an ended logs tab closes without a confirm | B14 |
| A6 | Close all keeps a live logs tab | B14 |
| A7 | switching the window context keeps the logs session running on its pinned cluster (never stale) | B14 |

Coverage: 37 Rust + 79 UI = 116 acceptance tests, each mapped above. Old suites (Rust 172, UI 202) are regression guards and must stay green unmodified (tasks.md §"Trạng thái test").

## 4. Flows

Main flow (open → follow):
1. User presses **Logs** on a pods row → App opens/focuses the `logs` activity (bottom zone, pinned cluster/ns/pod) — B1.
2. `LogsView` mounts without a session → `resource_pod_containers` (skeleton) → pick default container → `LogSessions.start(activity.id, …)` → `logs_start` — B2, B3.
3. Rust validates, registers the session (caps), spawns reader + pump; first Channel event is `status live` (or `failed`) — B5, B7, B13.
4. `lines` batches append to the ring; the adapter acks `bytes` after each event; the view auto-scrolls while follow is on; the status line always shows `Showing N lines …` — B6–B8, B10.

Alternative flows:
- **Pause/resume:** scroll up / follow off / search jump → view pauses, lines keep arriving, `<n> new lines` chip → press chip or `End` or scroll to bottom → follow resumes (B10; EVD-cs-15-2).
- **Change options:** container/previous/tail/since/Load older → `start` supersedes: old handle stopped, fresh buffer, same activity (B3, B9).
- **Search:** `/` → type → first match highlighted, `Enter`/`Shift+Enter` step (wrap), `Esc` clears; bad regex → inline guard message, no search (B11).
- **Broken stream (no auto-reconnect — ruling Q2):** mid-stream error → flush + `status failed` → error banner + Restart keeps received lines; Restart starts a new session with the same options (fresh buffer). `sinceTime`-based resume is a follow-up with UXR-7 (§9).
- **Close tab:** live → confirm `Stop and close` (dispose → close) / `Cancel`/`Esc` (nothing); ended → close directly; Close all skips live tabs (B14; EVD-cs-15-3).
- **Window reload/destroy:** `stop_window_logs` aborts reader+pump silently, no events; UI store is gone with the webview (B14; EVD-cs-15-4).
- **Disconnect / reconnect-replace:** `stop_cluster_logs` → best-effort `ended {stopped}` → `Stream stopped` + Restart; Restart while disconnected → `notFound` error (no auto-connect) (B13, B14).
- **Retry after cap/validation error:** error banner + Restart; the request is re-validated, nothing was registered (B5, B7, B13).

## 5. States & data

| State | Trigger | What user sees | IPC error |
|---|---|---|---|
| loading (containers) | mount, `resource_pod_containers` pending | `logs-lines` region always present; `logs-skeleton` inside it; toolbar visible | — |
| starting | `logs_start` pending / no `live` yet, 0 lines | skeleton inside `logs-lines`; `Showing 0 lines` | — |
| live (populated) | `status live` + `lines` | sanitized lines (virtualized), follow auto-scroll, `Showing N lines from T …` | — |
| paused (view state) | scroll up / follow off / search jump | lines stay in place; `<n> new line(s)` chip; stream still live | — |
| empty | 0 lines received | `Showing 0 lines`; skeleton only while loading/starting; ended/failed at 0 lines show their banner, **no** skeleton | — |
| ended | `status ended {eof}` / `{stopped}` | `Stream ended` / `Stream stopped` + Restart; lines kept | — |
| error: start failed | `logs_start` reject or first event `failed` (incl. > 30 s open timeout) | `logs-error` (k8s: reason + hint; else message) + Restart; no lines | `k8s` / `auth` / `config` / `notFound` / `invalid` |
| error: mid-stream | `status failed` after lines | error banner + Restart; received lines kept; reason starts `log stream interrupted:` for transport breaks | `k8s` (code 0 for transport) |
| error: containers | `resource_pod_containers` reject (incl. 10 s timeout → k8s code 0 reason `timeout`) | error + Restart retries the **load**; no stream started | `k8s` / `notFound` / `invalid` |
| error: forbidden (403) | missing `pods/log` RBAC | 403 reason + RBAC hint + Restart (spec.md §"Stream states") | `k8s` code 403 |
| error: cap reached | 16/window or 8/cluster live sessions | error naming the cap + Restart | `invalid` |
| hidden tab | other tab/zone focused, Move-to, window context switch | tab keeps pinned context label (`tab-context`), never `tab-stale`; stream continues | — |
| window reload/destroy | `on_page_load(Started)` / `WindowEvent::Destroyed` | sessions stopped silently; after reload the tab starts fresh | — |

## 6. Errors & messages

Exact frozen copy (pinned by tests/design.md — do not reword):
- Status line (`formatShowing`, text.test.ts): `Showing 0 lines` · `Showing 1 line` · `Showing 50,000 lines` · `Showing 3 lines from 2026-11-12T09:00:00Z` · `Showing 2 lines · 1 older line dropped (buffer limit)` · `Showing 50,000 lines from 2026-11-12T09:00:00Z · 1,234 older lines dropped (buffer limit)`.
- New-lines indicator: `<n> new line(s)` (tests assert `2 new lines`, `3 new lines`).
- End banners: `Stream ended` (eof) · `Stream stopped` (stopped); both with a Restart button (`logs-restart`).
- Close confirm: buttons `Stop and close` (`confirm-stop`) and `Cancel` (`confirm-cancel`); dialog text contains the pod name; `role="alertdialog"`, `aria-modal`, labelled; Escape = Cancel (design.md §"App wiring" 4; App.logs.test.tsx).
- Tab title: `Logs · pod/<name>`; row button text `Logs`, `aria-label="Logs for <pod>"`.
- Search counter: `<i>/<n>`, `0/0`; absent without a query. Regex error: the `compileSafeRegex` message verbatim (`logs-search-error`).
- Oversized lines: chunk suffix ` …[truncated]` (log_stream.rs tests).
- Mid-stream transport failure: `reason` begins `log stream interrupted:` (design.md §Frozen `stream_log_lines`).
- Container fetch timeout: `K8s { code: Unknown(0), reason: "timeout", hint: non-empty }` (log_stream.rs test).

Error rendering rule (design.md §"LogsView contract"): `IpcError.kind === "k8s"` → show `reason` + `hint`; every other kind → show `message`; unknown kinds fall to the default branch (ipc-contract.md §3.5). Validation messages are requirements, not exact copy: `Invalid` must name the offending field (`cluster`/`namespace`/`pod`/`container`/`tailLines`/`sinceSeconds`, wire_logs.rs) and cap errors must name the cap (design.md; the string `log session cap reached for cluster prod-eu-west (max 8)` in api.logs.test.ts is a fixture example, not frozen wording). Never echo secrets, tokens, request bodies, or untrusted cluster text: API `Status.message` bodies are dropped by the CS-04 mapping (marker test L9); log content never enters errors or `tracing`.

## 7. Security & privacy notes

Per design.md §"Threat model" (Zone B) and ui-shell.md §9:
- Untrusted IPC args (`LogsStartRequest`, `sessionId`, `bytes`): DNS-1123 validation before any request (0-request tests L8/L17); caps 8/cluster + 16/window; `bytes` clamped by `CreditWindow::ack` (C4); unknown/foreign-window ids are no-ops; session ids ≤ 64 chars.
- Untrusted log content: Rust lossy-decodes and chunks at 16 KiB; UI `sanitizeLogText` strips ANSI/OSC, drops `\r`, maps C0/C1/bidi → U+FFFD (linear time, T9); React text nodes only, no `dangerouslySetInnerHTML` (ESLint-enforced); ring caps 50 000 lines / 16 Mi chars.
- Untrusted pod object: `PodContainers` carries only name/kind/restartCount; names DNS-1123-filtered, ≤ 64; env/image/args/command never serialized (marker test L15).
- Errors: CS-04 mapping never echoes apiserver bodies (L9); container names in hints are filtered.
- ReDoS: user regex only via CS-06 `compileSafeRegex` (Q4).
- Memory bound: credit 256 KiB + queue 256 × 16 KiB ⇒ ≈ 4 MiB + 1 batch per session, × 16 sessions/window; backpressure verified by EVD-cs-15-4 (RSS while UI paused).
- Orphan prevention: `stop_window_logs` on both window hooks; `stop_cluster_logs` on disconnect/reconnect-replace; Channel data queues are webview-scoped by Tauri construction (no capability change, no Zone A; design.md §"Sự thật đã kiểm" 1).
- No secrets/tokens cross IPC; no kubeconfig writes (DECISIONS #29); no content logging; fixture-only mock mode, no network.

## 8. Out of scope

Implementer must not build (design.md §"Lệch", rulings §9, tasks.md §FORBIDDEN):
- Auto-reconnect of log streams / `sinceTime` resume (follow-up with UXR-7 — ruling Q2); Rust-side ring/replay/re-attach.
- Filter-only "show matching lines only" mode (ruling Q3); safe ANSI colour rendering (revisit with UXR-8 JSON logs — ruling Q4).
- Multi-pod / workload-aggregated logs (UXR-7 gets its own design — ruling Q5); raising the 8/16 caps.
- Generic `session_*` commands, attach/detach/input, Sessions panel, W5 detach-on-close (CS-10/W7 — rulings Q1/Q7).
- The `l` keybinding and pods row selection (CS-08 — ruling Q6); any change to `activity.ts`, `TabStrip.tsx`, CS-18a/18b behaviour, layout persistence (CS-07).
- Settings UI/persistence for logs options (`logs.bufferLines` etc. — CS-07); JSON log parsing (UXR-8, P2); demo v0.4 logs screen (owner: Claude, ui-shell.md §13.8).
- New dependencies (Rust/npm), Zone A paths, changes to CS-04 `stream_logs`/`LogRequest`/`log_params` bodies or any frozen command/event.

## 9. Spec conflicts / open questions

### 9.1 Resolved — architect rulings (Claude review of this design gate; recorded verbatim)

The seven open questions of design.md §"Câu hỏi mở cho architect" are ruled as follows. These rulings are baked into the B-items above and into `ui-ux.md`; they confirm the frozen defaults, so no interface changes.

- **Q1:** "keep logs-specific IPC names logs_start/logs_ack/logs_stop + LogsHandle; CS-10 may add session_* that wraps them." → B4, §2.
- **Q2:** "no auto-reconnect of log streams in CS-15: a broken stream reports failed with a Restart action; sinceTime-based resume is a follow-up with UXR-7." → B13, §4, §8.
- **Q3:** "no filter-only (show matching lines only) mode: search highlights + next/prev only; a toggle may come later." → B11, §8.
- **Q4:** "ANSI is stripped (never rendered); revisit with UXR-8 JSON logs." → B12, §8.
- **Q5:** "keep caps 8 sessions/cluster and 16/window; UXR-7 multi-pod logs gets its own design." → B7, §8.
- **Q6:** "CS-08's l key will call the same openLogs(pod) and the logs tab opens in the bottom zone." → B1, §2.
- **Q7:** "the conflict with docs/agent/02-conventions.md ('never tie session lifetime to a window') is resolved by the architect in a separate Zone A PR adding 'window-scoped until W7/Sessions panel'; CS-15 proceeds with window-scoped cleanup and the close confirm (Stop and close / Cancel)." → B14, §4. The Zone A amendment is the architect's separate PR — not part of this change; CS-15 does not wait for it.

With these rulings, the earlier source deviations are settled, not conflicts: ui-shell.md §4.2 "log tự reconnect backoff" and the pre-CS-15 bullets of ipc-contract.md §7.2 (ring/replay, `session_ack`) are superseded by ui-shell.md §14.6 and ipc-contract.md §15 plus rulings Q1/Q2; design.md §"Lệch" 11 vs docs/agent/02-conventions.md line 47 is settled by Q7.

### 9.2 Remaining notes (non-blocking)

1. **tasks.md test-count table vs committed tests (documentation discrepancy).** Measured at HEAD `8f1a9ae`: `crates/k8x-kube/tests/log_stream.rs` contains **18** tests (3 green guards + 15 red with stubs), not the "20 / đỏ 17" stated in tasks.md §"Trạng thái test"; new Rust tests total **37** (6+4+9+18), so the workspace total is 172+37 = **209**, not "211" (the "27 đỏ" figure matches: 6+2+4+15). UI counts match (79 new; 281 total). The committed tests are authoritative and fully indexed in §3.1; the planner should correct the tasks.md table (this doc may not edit tasks.md). No behaviour or interface is affected.
2. **No jsdom coverage for scroll-driven follow** (auto-pause on scroll up, `End`/scroll-to-bottom resume) and for the Rust pump batching/RSS/reload cleanup — covered by EVD-cs-15-2 / EVD-cs-15-4 per design.md §"Test strategy" (k8x-app has no test targets, tauri#14580). These are planned manual evidence, not gaps to replan.
