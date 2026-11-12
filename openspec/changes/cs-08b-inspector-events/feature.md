# cs-08b-inspector-events — Feature description

- Surfaces: **UI** (+ one new read-only IPC command `resource_events`; no CLI surface — design.md §Zone)
- Depends on: CS-01..06, CS-06b-1, CS-08a (+ hardening M1), CS-15, CS-18a/b — base `ai/cc/p1-integration` @ `f7bf9e1` (design.md §Base)
- Source of truth: `proposal.md`, `design.md` (frozen interfaces), `tasks.md`, `specs/inspector/spec.md`; acceptance tests (READ-ONLY, committed `8990aa6` + `5e70278` [red]):
  - Rust: `crates/k8x-kube/tests/pod_events.rs`, `crates/k8x-core/tests/wire_events.rs`
  - UI: `ui/src/lib/inspect/events.test.ts`, `ui/src/lib/api.events.test.ts`, `ui/src/components/inspector/InspectorView.events.test.tsx`
- Companion doc: `ui-ux.md` (placement, wireframes for every state, interaction, a11y). This doc owns behaviour, the test index, and the architect rulings (§9).
- **Scope = CS-08b-1 only** (ruling Q1): `resource_events` + the **Events** section of the pod Inspector. CS-08b-2 (volumes/volumeMounts/probes/tolerations/nodeSelector/copy-name) is **out of scope** — future work only (§8). No `App.tsx` change: `InspectorView` gets an optional `loadEvents` prop defaulting to `podEvents` (design.md §InspectorView; fact 7 spike, 453/453 green).
- Foundation docs are cited, not restated: `docs/vi/design/ui-shell.md` §5.2 row Inspector, §7 state matrix, §9 untrusted content, §10 a11y, and the appended "Cập nhật CS-08b-1 — Inspector pod: mục Events" (§19); `docs/vi/design/ipc-contract.md` §6.3 row CS-08b + §8 security, and the appended "Cập nhật CS-08b-1" (§19). Appended section numbers may collide on rebase (CS-17 §17, CS-13a-1 §18 — design.md §"Điểm nóng merge"); the titles are the stable reference.

## 1. Goal

After CS-08a the pod Inspector answers "how is the pod" (describe, requests/limits/QoS/OOMKilled); after this change it also answers "**why**" — the first thing a user looks for in `kubectl describe pod`: the **Events** table (BackOff, FailedScheduling, FailedMount, Unhealthy, OOMKilling…). The maintainer opens the same pinned Inspector tab and, once the describe snapshot is shown, sees the pod's Kubernetes events newest first — type, reason, kubectl-style age (`2m (x12 over 1h)`), source and message — as a bounded, sanitized, read-only snapshot with its own loading/error/empty/truncated states and a Retry that never hides the describe (proposal.md §Why; ui-shell.md §5.2 "Describe + Events"; specs/inspector/spec.md).

## 2. Users & entry points

- Who: cluster operator / maintainer debugging a pod (proposal.md §Why). No AI-agent surface in this change; `events_of`/the DTO are not reused for MCP/LLM without a separate review (design.md §"Quy tắc bảo mật đã chốt trước cho CS-08b-2", last bullet).
- Entry points (all unchanged from CS-08a — this change adds no keybinding, no command ID, no shell change):
  - UI: pods table row → `Enter` (`resource.openInspector`) / `d` (`resource.describe`) → the pinned `inspector` tab in the right zone (ui-shell.md §16 items 2–3). The Events section appears **inside** the describe content once the first snapshot is shown (ui-shell.md §19 item 1).
  - UI controls: the existing `inspector-refresh` button reloads **describe and events**; the new `inspector-events-retry` button ("Retry") reloads **only events** (design.md §InspectorEvents/§InspectorView).
  - IPC (frozen, design.md §"Frozen interfaces"; ipc-contract.md §6.3 row CS-08b + §19): `resource_events(clusterId, namespace, kind, name) → ResourceEvents` — request/response only, no task/event/state. Generic-ready shape, but CS-08b-1 accepts **only `kind = "Pod"`** (exact, case-sensitive); new kinds later = relax validation, no signature change. **No `uid` argument** (ruling Q2 — optional additive later).
- `App.tsx` is not modified: `InspectorView` defaults `loadEvents` to `podEvents` from `lib/api`; App tests mock `./lib/api` with `...actual`, so the fixture-mode adapter is used (design.md fact 7; test V6).

## 3. Behaviour (numbered, testable)

Every acceptance test maps to ≥1 B-item via the index in §3.1 (test names only). B-items or parts without an automated test cite an evidence ID (design.md §"Evidence plan": EVD-cs-08b-1-1 screenshot, EVD-cs-08b-1-2 screenshot, EVD-cs-08b-1-3 logs). Spec traceability: `specs/inspector/spec.md` "Read-only pod events" → B1–B2 (scenarios: Invalid name → B1/B2; Oversized or hung response → B2; Forbidden → B2); "Bounded, sanitized event fields" → B3–B6 (Repeated event → B8/B11; Credentials in an image pull error → B3); "Events section in the pod inspector" → B9–B12 (Events cannot be listed → B10; No events → B11).

- **B1 — IPC boundary validation (pure `validate_events_args`).** Given any `resource_events` call, when arguments are checked, then they are validated in order `clusterId` (non-empty, non-whitespace, ≤ 253 chars) → `namespace` (DNS-1123 label) → `kind` (exactly `"Pod"`, case-sensitive — `EVENTS_KIND_POD`) → `name` (DNS-1123 subdomain); the first failure returns `IpcError::Invalid` whose message **contains the field name** (`clusterId`/`namespace`/`kind`/`name`) and echoes ≤ 64 chars of the offending input escaped (`char::escape_default`, reusing the private `preview` + `is_dns1123_*` helpers of CS-08a in `inspect.rs`). Valid args pass, including ARN-style cluster ids, dotted pod names (`coredns.v1`) and the 253/63/253 length limits. → tests: W2–W7.
- **B2 — Read-only, bounded fetch (`pod_events` + command body).** Given a connected cluster, when events are fetched, then names are re-validated **before any request** (namespace = DNS-1123 label, pod = subdomain; `K8xError::IpcValidation` message **starts with** `namespace`/`pod`; a valid DNS-1123 name cannot contain `,`/`=` ⇒ no field-selector injection — 0-request test); exactly **one** `GET /api/v1/namespaces/<ns>/events` with `fieldSelector=involvedObject.kind=Pod,involvedObject.name=<pod>` and `limit=500` (`MAX_EVENTS_FETCH`, built via `kube::core::Request::list`), sent with `Client::request_stream` — **never** `Api::list`/`Client::request`/`request_text` (kube logs the raw body on decode errors); the body is read with `take(MAX_EVENTS_LIST_BYTES + 1)` (2 MiB) and decoded via `k8s_openapi::serde_json` into `List<Event>`; **one** `tokio::time::timeout(EVENTS_TIMEOUT = 10 s)` bounds send **and** body read. Errors are static, never server text: elapsed → `K8s { Unknown, "timeout" }`; over cap → `K8s { Unknown, "response too large" }`; I/O or decode failure (incl. wrong `kind`) → `K8s { Unknown, "invalid events response" }`; API/transport errors → `map_kube_error(&e, "list", "events", Some(ns))` (reason token + verb/resource/ns hint, never the body). A body exactly at the cap is accepted. No `watch` param, no write verb, no Secret read, nothing logged. Command body: validate → clone the connection `Arc` and **release the lock** (`NotFound` when not connected — never auto-connect) → `pod_events(.., EVENTS_TIMEOUT)` → `IpcError::from`; request/response only, no per-window cleanup. → tests: E17–E27 (E27 gated `K8X_E2E=1`, `just it "-E 'binary(pod_events)'"`); command-body order (validate → NotFound → network): review + EVD-cs-08b-1-3 (`k8x-app` has no test targets, tauri#14580 — design.md §"Test strategy").
- **B3 — Sanitization pipeline (`sanitize_event_text`, ruling Q7).** Given any event string, when sanitized, then: zero-width/invisible format chars (U+00AD, U+180E, U+200B–U+200D, U+2060–U+2064, U+FEFF) → U+FFFD; line/paragraph separators U+2028/U+2029 → space; then `describe::mask_url_userinfo` (`scheme://user:pass@host` → `scheme://***@host` — the planner already made it `pub(crate)`); then `describe::sanitize_text(…, max_bytes)` (control/bidi → U+FFFD, `\n\r\t` → space, byte cap + `TRUNCATION_MARKER = " …[truncated]"`). Linear time. Byte caps: reason 128, message 1024, source 512, fieldPath 253 (`MAX_EVENT_REASON_BYTES`/`MAX_EVENT_MESSAGE_BYTES`/`MAX_EVENT_SOURCE_BYTES`/`MAX_FIELD_PATH_BYTES`). A planted credential marker in a pull-error URL never survives; an over-long message is capped with the marker. → tests: E1, E2, E12, E26.
- **B4 — Pure reduction: filtering & field mapping (`events_of`).** Given a `List<Event>`, when reduced for `(namespace, pod, now)`, then only items with `involvedObject.kind == "Pod" && name == pod && (namespace absent || == namespace)` are kept (defence in depth — the server-side selector is not trusted); `type` `"Normal"`/`"Warning"` maps to the enum, anything else (incl. absent) → `Other` (raw value dropped); empty strings → `None`; `source` = `component[, host]`, falling back to `reportingComponent[, reportingInstance]` (joined **then** sanitized/capped), neither → `None`; `count` = `series.count` when `series` is present else `count`, absent/`< 1` → 1 (clamped `u32`); `last_seen` = `series.lastObservedTime → lastTimestamp → eventTime → firstTimestamp → metadata.creationTimestamp`, `first_seen` = `firstTimestamp → eventTime → metadata.creationTimestamp` (first present wins; wire strings = jiff Display `…Z`); `age_secs`/`first_age_secs` = `now − ts` in whole seconds, negative → 0 (clock skew), saturating `u32::MAX`, `None` when the timestamp is absent. One fully-populated event maps field-for-field (reason/message/count/source/fieldPath/firstSeen/lastSeen/ages). → tests: E3, E4, E7–E13.
- **B5 — Ordering, caps & truncation (rulings Q3, Q6).** Events are sorted **newest first by `last_seen` compared as timestamps** (MicroTime fractional seconds — not string order); items without `last_seen` sort last; ties keep server order (stable sort); the first `MAX_EVENTS = 100` are kept. `truncated` = more than 100 matched **or** `metadata.continue` non-empty **or** `metadata.remainingItemCount > 0`; an empty list is `{ events: [], truncated: false }`. The caps (100 shown / limit 500 / 2 MiB) are ruled sufficient; because server pagination returns items in key order (not guaranteed newest), the truncation copy is **neutral** — it never promises "newest" (ui-ux.md S7). → tests: E5, E6, E14–E16, E26, E27.
- **B6 — Wire shape.** `ResourceEvents`/`KubeEvent` serialize camelCase with exactly the frozen fields: `{ events: KubeEvent[], truncated }`; `KubeEvent { type (renamed from `type_`, PascalCase `Normal|Warning|Other`), reason, message, count (u32 ≥ 1), source, fieldPath, firstSeen, lastSeen, ageSecs, firstAgeSecs }` — every optional is `T | null` in the specta `*_Serialize` types (required-nullable in TS); all types derive `specta::Type` (bindings regenerated at `[red]`, no drift — tasks.md step 4). Ages are `u32` (specta forbids `u64`/`i64` — design.md fact 5). → tests: W1.
- **B7 — UI adapter (`podEvents`) & mock mode.** `podEvents(clusterId, namespace, pod)` in `lib/api.ts`: under Tauri calls `commands.resourceEvents(clusterId, namespace, "Pod", pod)` and rejects with the `IpcError` **unchanged**; in fixture mode (no network, ever) returns a **deep copy** of `MOCK_POD_EVENTS[pod]` (looked up with `Object.hasOwn` — prototype keys like `constructor`/`__proto__` are unknown pods), else for a pod of `MOCK_PODS` returns `{ events: [], truncated: false }`, else rejects `{ kind: "k8s", code: 404, reason: "NotFound", hint }` (same shape as `describePod`). → tests: U1–U5.
- **B8 — Display helpers (pure `lib/inspect/events.ts`, defence in depth).** `ageText(secs)`: kubectl-style, floored — `null` → `—`, `< 60` → `<n>s`, `< 3600` → `<n>m`, `< 86400` → `<n>h`, else `<n>d` (same rules as the pods table AGE column, reimplemented purely — no component import, design.md fact 8). `eventAgeText(e)`: `ageText(ageSecs)`; when `count > 1` **and** `firstAgeSecs !== null` → `<age> (x<count> over <ageText(firstAgeSecs)>)`; repeated without first age → age only; no age → `—`. `eventTypeText` = the wire value (`Normal|Warning|Other`); `isWarningEvent` = `type === "Warning"`. `eventSourceText`/`eventMessageText` = `displayText` (second sanitization via CS-15 `sanitizeLogText`; `—` when absent/empty). `eventsHeading(r)`: `Events` when empty; else `Events (<n>)`; with warnings `Events (<n> · <w> warning)` / `… <w> warnings)`. → tests: H1–H7.
- **B9 — Events section lifecycle (sequential load, ruling Q4).** Given an `inspector` activity for `pod/<name>`, when the view loads, then `InspectorEvents` is rendered **inside** the describe content and mounts only once the first describe snapshot is shown; mount → `loadEvents(clusterId, namespace, pod)` exactly once (args = the activity's pinned cluster/ns + pod); while the **first** events load is pending the section shows `inspector-events-loading` ("Loading events…") and the heading is `Events`; on reload (Refresh) the previous list stays visible (no loading line). When the describe fails or the target is not `pod/<name>`, **no events call is made and no `inspector-events` section exists**. `InspectorView`'s optional `loadEvents` prop defaults to `podEvents` ⇒ `App.tsx` unchanged (fixture adapter used when no loader is passed). Refresh (`loadTick`) reloads describe **and** events; results of a superseded load or after unmount are dropped (stub header contract). → tests: V1, V2, V3, V5, V6; superseded/unmount discard + real-webview sequencing: review + EVD-cs-08b-1-1/3.
- **B10 — Events error isolation (ruling Q4).** Given a shown describe, when the events load rejects, then `inspector-events-error` shows the error — `k8s`: `reason — hint`; every other kind: `message`; unrecognized: "Unexpected error" (same rule as the 08a frame; `errorText` may be exported from `InspectorView` for reuse — tasks.md) — plus `inspector-events-retry` ("Retry", a real `<button>`). Retry reloads **only events** (describe load count unchanged); the describe stays visible (`inspector-status` intact, **no** `inspector-error`). An events error never hides or replaces the describe. → tests: V4; real RBAC-denied cluster: EVD-cs-08b-1-2.
- **B11 — Events content rendering.** The section root is `<section data-testid="inspector-events" aria-label="Events">` with one heading = `eventsHeading(data)`. The list is `<ul data-testid="inspector-events-list">` with one `<li data-testid="inspector-event-<i>">` per event **in wire order (newest first)**, each showing: type (`Warning` = `⚠` aria-hidden + the word `Warning` + warn tone — never colour alone, D3; `Normal`/`Other` = text, no icon), reason, `eventAgeText`, `from <eventSourceText>`, `eventMessageText`. Empty result → `inspector-events-empty` with the exact retention copy and heading `Events`. `truncated` → `inspector-events-truncated` "Showing <n> events — more exist; the list may be incomplete." (`n` = `events.length`); no note when complete. → tests: V7–V11; row layout/tone/spacing (unpinned): EVD-cs-08b-1-1 (ui-ux.md §2, §9 proposals).
- **B12 — Untrusted content stays inert.** Every event string is sanitized in Rust (B3/B4) **and again** in the UI through `displayText` (B8), then rendered exclusively as React text nodes — no `dangerouslySetInnerHTML` (ESLint-enforced), no element ever created from cluster text: `<img src=x onerror=…>` and `<marquee>…</marquee>` stay literal, ANSI/bidi are neutralised. `fieldPath` is carried in the DTO but has **no pinned display slot** in the frozen row spec (§9.2 note 1). → tests: V12, H6, E12.

### 3.1 Test → B-item index (names only)

File keys: **E** = `crates/k8x-kube/tests/pod_events.rs` · **W** = `crates/k8x-core/tests/wire_events.rs` · **H** = `ui/src/lib/inspect/events.test.ts` · **U** = `ui/src/lib/api.events.test.ts` · **V** = `ui/src/components/inspector/InspectorView.events.test.tsx`.

| # | Test name | B |
|---|---|---|
| E1 | sanitize_event_text_neutralises_controls_bidi_and_zero_width | B3 |
| E2 | sanitize_event_text_masks_url_userinfo_and_caps | B3 |
| E3 | maps_one_event | B4 |
| E4 | event_type_vocabulary | B4 |
| E5 | newest_first_by_timestamp_not_string | B5 |
| E6 | ties_keep_server_order | B5 |
| E7 | series_count_and_last_seen_win | B4 |
| E8 | count_defaults_to_one_and_ages_never_negative | B4 |
| E9 | source_falls_back_to_reporting_component | B4 |
| E10 | timestamps_fall_back_in_contract_order | B4 |
| E11 | foreign_involved_objects_are_dropped | B4 |
| E12 | untrusted_strings_are_sanitized_and_capped | B3, B4, B12 |
| E13 | empty_strings_become_none | B4 |
| E14 | cap_keeps_the_newest_and_sets_truncated | B5 |
| E15 | server_pagination_sets_truncated | B5 |
| E16 | empty_list_is_empty_not_truncated (stub guard — must stay green) | B5 |
| E17 | invalid_names_make_zero_requests | B2 |
| E18 | lists_events_with_field_selector_and_limit | B2 |
| E19 | forbidden_maps_to_rbac_hint_without_body | B2 |
| E20 | not_found_maps_without_body | B2 |
| E21 | undecodable_body_is_a_static_error | B2 |
| E22 | oversized_body_is_rejected_without_echo | B2 |
| E23 | body_exactly_at_cap_is_accepted | B2 |
| E24 | hung_server_times_out | B2 |
| E25 | stalled_body_times_out | B2 |
| E26 | frozen_constants (stub guard — must stay green) | B2, B3, B5 |
| E27 | e2e_events_of_kube_system_pod (gated `K8X_E2E=1`) | B2, B5 |
| W1 | resource_events_wire_shape (stub guard — must stay green) | B6 |
| W2 | validate_events_accepts_valid_args (stub guard — must stay green) | B1 |
| W3 | validate_events_rejects_bad_cluster_id | B1 |
| W4 | validate_events_rejects_bad_namespace | B1 |
| W5 | validate_events_rejects_unsupported_kind | B1 |
| W6 | validate_events_rejects_bad_name_without_echoing_long_input | B1 |
| W7 | validate_events_checks_fields_in_order | B1 |
| H1 | ageText › is kubectl-style and floors | B8 |
| H2 | eventAgeText › single occurrence → age only | B8 |
| H3 | eventAgeText › repeated → kubectl (xN over …) | B8 |
| H4 | eventAgeText › repeated without first age → age only; no age → — | B8 |
| H5 | type / source / message › type text and warning flag | B8 |
| H6 | type / source / message › source and message: — when absent, sanitized otherwise | B8, B12 |
| H7 | eventsHeading › counts events and warnings | B8 |
| U1 | fixture (mock) mode › resolves a deep copy of the fixture | B7 |
| U2 | fixture (mock) mode › resolves no events for other fixture pods | B7 |
| U3 | fixture (mock) mode › rejects unknown pods (and prototype keys) with a k8s 404 | B7 |
| U4 | tauri mode › calls resource_events with kind Pod and returns its data | B7 |
| U5 | tauri mode › rejects with the IpcError unchanged | B7 |
| V1 | loads events once, only after the describe snapshot is shown | B9 |
| V2 | makes no events call when the describe fails or the target is unsupported (stub guard — must stay green) | B9 |
| V3 | shows a loading line until the first events load resolves | B9 |
| V4 | an events error shows reason — hint with its own Retry; the describe stays visible | B10 |
| V5 | Refresh reloads describe AND events, keeping the previous events visible meanwhile | B9 |
| V6 | uses the fixture adapter when no loader is passed (App wiring unchanged) | B9 |
| V7 | lists events newest first with type, reason, age (xN over), source and message | B11 |
| V8 | Warning is text + icon (never colour alone); Normal has no icon | B11 |
| V9 | empty list shows the retention hint | B11 |
| V10 | flags truncated lists | B11 |
| V11 | no truncated note when complete | B11 |
| V12 | renders untrusted event strings as sanitized text only | B12 |

Coverage: 34 Rust + 24 UI = **58 acceptance tests**, each mapped above. Old suites (Rust 244, UI 429 — incl. `InspectorView.test.tsx` 14 and `App.inspector.test.tsx` 8) are regression guards and must stay green **unmodified** (tasks.md §"Trạng thái test"; totals after implementation: Rust 278/278, UI 453/453). Stub-green guards that must not regress: E16, E26, W1, W2, V2 (tasks.md table).

## 4. Flows

Main flow (open inspector → read events):
1. Pods table → `Enter`/`d` opens/focuses the pinned `inspector` tab (CS-08a, unchanged) — B9.
2. `InspectorView` mounts → `describePod` → skeleton → describe snapshot renders with `Fetched HH:MM:SS · source: kube API` (08a frozen) — B9.
3. **Only then** `InspectorEvents` mounts → `podEvents(clusterId, ns, pod)` → `resource_events` → Rust validates, one bounded `GET events`, reduces to the sanitized DTO — B1–B6. Sequential, not parallel: one error frame at a time when the cluster is unreachable/RBAC-limited (ruling Q4; ~1 extra RTT accepted).
4. Section shows "Loading events…" (first load only) → the list, newest first, heading `Events (N · W warnings)`; the shared `Fetched … · source: kube API` label covers the snapshot (ui-shell.md §19 item 1) — B8, B11.

Alternative flows:
- **Refresh:** `inspector-refresh` bumps `loadTick` → describe **and** events reload; the previous describe and the previous events list stay visible meanwhile (no events loading line); the events heading/counts update when the new list arrives — B9 (V5). If the describe reload fails, the frozen 08a error frame replaces the body (events section unmounts); its Retry reloads describe, then events again — 08a behaviour, unchanged.
- **Events error + Retry:** describe stays visible; `inspector-events-error` (reason — hint / message) + `inspector-events-retry`; Retry re-runs **only** `loadEvents` with the same args — B10 (V4). Validation errors re-validate; `notFound` never auto-connects — the user reconnects via the CS-05 banner, then retries.
- **Describe error / unsupported target:** no events call, no Events section (V2); the 08a `inspector-error` frame is the only frame shown.
- **Empty / truncated:** empty → retention copy (B11, V9); truncated → neutral note (B5/B11, V10). Neither blocks Refresh.
- **Cancel / unmount:** there is **no cancel surface** (request/response command, design.md §InspectorView); the 10 s timeout bounds the call, and results of a superseded load or after unmount are dropped without state updates (stub header; B9). Closing the tab is CS-18a close (data kind, no session, no confirm).
- **Context switch:** the inspector tab of the old cluster goes stale (CS-18a `stale-tab`, data kind) — no re-describe, no events call (ui-shell.md §3/§7; 08a B15, unchanged). Re-activating after switching back remounts → fresh describe, then fresh events.
- **Reconnect / live:** none automatic — events are a **snapshot** (ruling Q5); live events wait for generic `resource_watch {gvr}` (CS-13a). No watch is opened by this change (E18 asserts no `watch` param).

## 5. States & data

Events-section states (wireframes in ui-ux.md §2/§4; the describe-level states are the frozen CS-08a ones, unchanged):

| State | Trigger | What user sees | IPC error |
|---|---|---|---|
| describe pending | first `describePod` in flight | 08a skeleton; **no** Events section, no events call | — |
| describe error / unsupported target | describe rejects / target not `pod/<name>` | 08a `inspector-error` only; **no** Events section, no events call | any (08a frame) |
| events loading (first) | describe shown, first `podEvents` pending | describe + `inspector-events` heading `Events` + `inspector-events-loading` "Loading events…" | — |
| events loading (refresh) | Refresh pressed | previous describe **and** previous events list stay visible; no loading line; `inspector-refresh` disabled while describe loads | — |
| ok (populated) | events resolved, ≥ 1 | heading `Events (N)` / `Events (N · W warning[s])`; `<ul>` newest first: type/reason/age/from/message | — |
| ok (truncated) | `truncated: true` | same + `inspector-events-truncated` "Showing N events — more exist; the list may be incomplete."; capped strings end ` …[truncated]` | — |
| empty | `{ events: [], truncated: false }` | heading `Events` + `inspector-events-empty` "No events found — Kubernetes keeps events for about 1 hour by default." | — |
| error: forbidden (403) | missing `list events` RBAC | describe stays; `inspector-events-error` `Forbidden — check RBAC: …` + Retry (events only) | `k8s` code 403 |
| error: not found (404) | namespace/API path gone | same frame, reason `NotFound` + hint, Retry | `k8s` code 404 |
| error: timeout | apiserver hangs (headers **or** mid-body) > 10 s | same frame, reason `timeout` + static hint, Retry | `k8s` code 0 (Unknown) |
| error: too large | body > 2 MiB | same frame, reason `response too large` + static hint, Retry | `k8s` code 0 (Unknown) |
| error: bad response | 200 body not an EventList / I/O error | same frame, reason `invalid events response` + static hint, Retry | `k8s` code 0 (Unknown) |
| error: not connected | clusterId not in AppState | same frame, `message` verbatim, Retry; never auto-connect | `notFound` |
| error: invalid input | bad clusterId/ns/kind/name at the boundary | same frame, `message` naming the field | `invalid` |
| error: auth / config | transport/auth failure mapped by `map_kube_error` | same frame, `message` verbatim, Retry | `auth` / `config` |
| error: unrecognized | rejected value without kind/message | same frame, "Unexpected error", Retry | — |
| stale | window context switched | CS-18a `stale-tab`; no describe/events calls | — |

Banner/connection states remain global per ui-shell.md §4.2/§7 — this change adds no banner behaviour. Mock mode never touches the network (B7).

## 6. Errors & messages

Exact frozen copy (pinned by tests / stub headers — do not reword):
- Loading (V3, stub header): `Loading events…`.
- Empty (V9): `No events found — Kubernetes keeps events for about 1 hour by default.`
- Truncated (V10, neutral per ruling Q6): `Showing <n> events — more exist; the list may be incomplete.` (`n` = `events.length`; never promises "newest" — server pagination may keep older items).
- Heading (H7, V7, V9): `Events` (no data / empty) · `Events (<n>)` · `Events (<n> · <w> warning)` · `Events (<n> · <w> warnings)`.
- Buttons: `Retry` (`inspector-events-retry`); the describe-level `Refresh`/`Retry` copy is frozen CS-08a.
- Error frame (V4, stub header): `k8s` → `reason — hint`; every other kind → `message`; else `Unexpected error`.
- Row text (V7, H1–H6): type word `Normal`/`Warning`/`Other` (+ `⚠` for Warning); `from <source>`; ages kubectl-style floored (`59s`, `1m`, `59m`, `1h`, `23h`, `1d`, `10d`); repeated `2m (x12 over 1h)`; absent source/message/age → `—`.
- Truncation marker (E2, E12): ` …[truncated]` (`describe::TRUNCATION_MARKER`).
- Static Rust reasons (E21/E22/E24/E25): `timeout` · `response too large` · `invalid events response` (code Unknown, non-empty static hints).
- Forbidden hint (E19; `map_kube_error`, `crates/k8x-kube/src/error.rs`): `check RBAC: your user needs `list` on `events` in namespace `<ns>` — verify with `kubectl auth can-i list events` or ask the cluster admin` (contains verb/resource/ns; never the apiserver body).
- Mock 404 (U3): `{ kind: "k8s", code: 404, reason: "NotFound", hint }` (hint present; wording not pinned — same shape as `describePod`).

Error rendering rule (design.md §InspectorEvents; V4): identical to the 08a frame rule (ipc-contract.md §3 rule 5). Validation messages are requirements, not exact copy: `Invalid` must contain the field name (`clusterId`/`namespace`/`kind`/`name`), echo ≤ 64 chars escaped (W3–W7); `pod_events`'s `IpcValidation` message must **start** with `namespace`/`pod` (E17). The marker tests E19–E22 prove no server byte crosses into errors. Never echo secrets, tokens, request bodies, or untrusted cluster text into error messages (docs/agent/00-rules.md).

## 7. Security & privacy notes

Per design.md §"Threat model" (Zone B), ipc-contract.md §8/§19 and ui-shell.md §9:
- **Untrusted IPC args** (`clusterId`, `namespace`, `kind`, `name` from the webview): validated at the boundary (B1) and again in `pod_events` **before any request** (B2; 0-request test E17 incl. `p,involvedObject.kind=Secret`); `kind` allow-list `Pod`; valid DNS-1123 names cannot carry `,`/`=` ⇒ the field selector cannot be injected; only `GET list` — no write verb, no Secret read; `notFound` never auto-connects.
- **Untrusted list body** (malicious/huge): `Client::request_stream` + `take(2 MiB + 1)` + `limit=500` + ≤ 100 items + per-field byte caps; **never** `Api::list`/`Client::request` (kube logs the whole body at `warn` on decode errors — design.md fact 1); one 10 s timeout covers send **and** body read (E24/E25); static errors only.
- **Untrusted event content** (`message`, `reason`, `source`, `fieldPath`): `sanitize_event_text` (zero-width → U+FFFD, separators → space, URL userinfo masked `scheme://***@host`, control/bidi → U+FFFD, byte caps + marker — B3); UI sanitizes a second time via `displayText` and renders text nodes only (B12; V12 proves `<img>`/`<marquee>` stay inert). Credentials in image-pull error URLs are masked (ruling Q7; E2/E12).
- **Forged `involvedObject`** (server ignoring the selector): re-filtered by kind/name/namespace in `events_of` (B4; E11).
- **Untrusted apiserver errors** (`Status.message`): `map_kube_error` reason tokens only; decode/size/timeout failures → static reasons (B2; E19–E22).
- **Accepted residual (not closed here):** kube's `handle_api_errors` still reads 4xx/5xx error bodies uncapped and logs at `debug` (M2/L1 of CS-08a) — recorded in design.md §Threat model / ipc-contract.md §19 item 4; when a tracing subscriber is added, `kube_client` must be filtered (shared follow-up with CS-15/17).
- **Accepted risk (ruling Q2):** filtering by kind+name only (no `uid`) means a StatefulSet pod that reuses a name may show events of its predecessor within the ~1 h retention; message/age help distinguish. `uid` arrives later as an optional additive argument. design.md pins **no UI copy** for this risk, so none is added (§9.2 note 3).
- No secret/token crosses IPC; no kubeconfig writes (DECISIONS #29); no shell-out; no new dependency (JSON via `k8s_openapi::serde_json`, stream read via existing `futures`); no new capability (plain command); nothing logged (no pod/ns/payload/body `tracing`); mock mode is fixture-only, no network.

## 8. Out of scope

Implementer must not build (design.md §"Phạm vi"/§"Lệch", rulings §9, tasks.md §FORBIDDEN):
- **CS-08b-2 (future work, not planned yet):** volumes, volumeMounts (per container), probes (liveness/readiness/startup), tolerations, nodeSelector, copy-name / "Copy as kubectl" (UXR-16), and displaying `message` of container states/conditions (08a design-review follow-up). Shape already ruled (Q9): separate DTO + command `resource_describe_pod_spec` — `PodDescribe` cannot be extended additively without touching READ-ONLY 08a tests (design.md §"Mâu thuẫn spec"). Pre-agreed security rules for 08b-2 (design.md, ruling Q10): secret volumes → name only; projected → source types only (`serviceAccountToken` type only); probe `exec` → `exec (<basename argv[0]>)`, never argv; `httpGet` → header **names** only, path without query; never read Secret objects.
- **`uid` argument / uid filtering** (ruling Q2 — optional additive later, when 08b-2/CS-13a has uid); **kinds other than `Pod`** (validate-relax later, no signature change).
- **Live/watch events** (ruling Q5 — snapshot + Refresh; live waits for `resource_watch {gvr}`, CS-13a); **pagination beyond `limit=500`** (ruling Q6 — follow-up only if needed).
- **Zero-width L3 for `describe::sanitize_text` / `sanitizeLogText`** (ruling Q8 — deferred, separate ruling; frozen 08a/CS-15 behaviour untouched; the events path has its own zero-width handling in `sanitize_event_text`).
- **`App.tsx` changes** (default `loadEvents` makes them unnecessary — design.md fact 7); any edit to frozen 08a testids/copy/behaviour, `mock-data.ts`, `inspect.ts`, `lib/logs/**`, `PodsTable.tsx`, CS-17/CS-13a files (`metrics*`, `discovery*`), Zone A paths, or new dependencies.
- `Api::list` / `Client::request` / `Client::request_text` for events; watch on events; any write verb; `dangerouslySetInnerHTML`; `tracing` of pod/namespace/payload/body (tasks.md §FORBIDDEN).
- Metrics usage (CS-17), generic describe/discovery (CS-13a), command registry/cheat-sheet (CS-16) — parallel changes, not this one.

## 9. Spec conflicts / open questions

### 9.1 Resolved — architect rulings (Claude; treat as decided)

The ten open questions of design.md §"Câu hỏi mở cho architect" are ruled as follows (review round 2). They confirm the frozen defaults, so **no interface changes**; they are baked into the B-items above and into `ui-ux.md`.

- **Q1:** split CS-08b → **08b-1 (events, this change) / 08b-2 (volumes/probes/…, later)** — yes. → §8.
- **Q2:** filter by `involvedObject` **kind+name only**; `uid` later as an optional additive argument. Accepted risk: StatefulSet name reuse may show the predecessor pod's events (~1 h retention) — noted in §7; design.md has no UI copy for it, so **no copy is added**. → B2/B4, §7.
- **Q3:** **newest first** (deliberate deviation from kubectl describe's oldest-first; the narrow inspector puts the most important at the top). → B5.
- **Q4:** events load **sequentially after** the describe is first shown; **separate Retry** for events; an events error **never hides** the describe. → B9, B10.
- **Q5:** **no live/watch** — snapshot + Refresh; live when `resource_watch {gvr}` exists (CS-13a). → B9, §4, §8.
- **Q6:** caps **100 shown / limit=500 / 2 MiB are enough**; truncation copy stays **neutral** ("more exist; the list may be incomplete" — no "newest" promise, since paginated items arrive in key order). → B5, B11.
- **Q7:** **mask URL userinfo** in event messages (`scheme://***@host`) — yes, deliberate kubectl deviation, same spirit as 08a M1. → B3.
- **Q8:** zero-width stripping for `describe::sanitize_text` / `sanitizeLogText` **deferred** (separate ruling; changes frozen 08a/CS-15 behaviour). The events path strips zero-width in `sanitize_event_text` only. → B3, §8.
- **Q9:** CS-08b-2 shape = **(a) separate DTO + command `resource_describe_pod_spec`** (does not touch READ-ONLY 08a tests; one extra `GET pod`, acceptable for a snapshot; same Refresh cadence). → §8.
- **Q10:** 08b-2 probe/volume display rules pre-decided: `exec` shows only `exec (<basename argv[0]>)`; `httpGet` header **names** only, path without query; secret volumes **name only**; projected/serviceAccountToken **type only**. → §8.

With these rulings the earlier source deviations are settled, not conflicts: ipc-contract.md §6.3's sketch `{clusterId, namespace, kind, name, uid?}` is superseded by its §19 (no `uid` in 08b-1; Q2); the demo HTML's Events **subtab** layout is superseded by ui-shell.md §1 (doc wins over demo) + §19 + the frozen tests (Events is a **section inside** the describe content); design.md's "sau Conditions" placement proposal is a delegation, not a pin — ui-ux.md decides the position (§9.2 note 2).

### 9.2 Remaining notes (non-blocking)

1. **`fieldPath` has no pinned display slot.** The DTO carries sanitized, capped `fieldPath` (E3/E12 test it), but the frozen row spec (design.md §InspectorEvents) lists type/reason/age/source/message only, and no test pins a `fieldPath` slot. Default = not rendered in 08b-1 (kept for future per-container grouping, e.g. 08b-2). Wire interface unchanged either way.
2. **Events section position is delegated to ui-ux.** design.md §InspectorView: "vị trí do ui-ux chốt, đề xuất: sau Conditions"; the planner's throwaway spike (fact 7) placed it **after Annotations** and passed 453/453. `ui-ux.md` picks after Annotations (last block, kubectl describe order — Events last; ui-shell.md §19 "dưới nội dung describe"), marked **proposed** there; no test pins the position.
3. **Q2 risk has no UI copy.** design.md offers message/age as the distinguishing cues but pins no wording about StatefulSet name reuse; per the review instruction, no new copy is invented. If the architect wants a user-visible note, it is a copy addition for a later round (no frozen identifier affected).
4. **Section numbering.** CS-17 (§17) and CS-13a-1 (§18) append to ui-shell.md/ipc-contract.md in parallel; this change's appends took §19 and are cited by title as well; renumber on rebase if merge order differs (design.md §"Điểm nóng merge"). This doc pair does not edit those files.
5. **Test-count table verified.** tasks.md §"Trạng thái test" cross-checked against the committed tests at HEAD `5e70278`: E 27 (24 red / 3 green guards incl. gated e2e), W 7 (5/2), H 7 (7/0), U 5 (5/0), V 12 (11/1) — totals Rust 278 (29 red), UI 453 (23 red). Matches; no correction needed.