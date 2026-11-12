# cs-h1-response-hardening — Feature description

- Surfaces: both (Rust IPC error/decode/display layer + UI text rendering and request pacing; no new CLI commands, no new UI controls)
- Depends on: CS-08a (`cs-08a-row-keys-describe`), CS-08b-1 (`cs-08b-inspector-events`), CS-13a-1 (`cs-13a-discovery-generic-table`), CS-15 (`cs-15-logs-viewer`), CS-17 Step A (`cs-17-pod-metrics`) — merged base `ai/cc/p1-integration` @ `65760a8` (design.md header; proposal.md §Why). Must land **before** CS-17 Step B and CS-13a-2 wire the UI callers (design.md; proposal.md).
- Source of truth: `proposal.md`, `design.md` (frozen interfaces §1–§6), `tasks.md` (H1a/H1b allowed files + DoD), `specs/response-hardening/spec.md`; acceptance tests (committed `b73723b`, doc-comment reword `58d844a`):
  - `crates/k8x-kube/tests/response_hardening.rs` (25 tests: 17 red + 8 regression)
  - `crates/k8x-core/tests/echo.rs` (4 tests: 3 red + 1 regression)
  - `crates/k8x-kube/tests/error_body_cap.rs` (4 tests, all `#[ignore]` — variant 6A, pending maintainer)
  - `ui/src/lib/logs/text.invisible.test.ts` (39 tests: 37 red + 2 regression)
  - `ui/src/lib/metrics/usage.hardening.test.ts` (3 tests: 2 red + 1 regression)
  - `ui/src/components/inspector/InspectorEvents.inflight.test.tsx` (2 tests: 1 red + 1 regression)
- Delivery: one change, **two sequential steps on one branch** `ai/oc/cs-h1-response-hardening` — **H1a** (items 1, 2, 6B + CS-17 L1–L3) then **H1b** (items 3, 4, remaining 5), one `[green]` commit per step (tasks.md). Every B-item below is tagged with its step.
- Wire contract: **no IPC wire-shape change** — no new fields/types in `ui/src/lib/bindings.ts`; only string *content* gets stricter (proposal.md §What Changes; ipc-contract.md §20; DoD `git diff --exit-code ui/src/lib/bindings.ts`).

## 1. Goal (1–3 sentences)

After this change, every error message and display string k8x builds from untrusted API responses is bounded and neutralized: server reasons are echoed only as short ASCII tokens, undecodable responses report a static reason, bodies that are already under their byte cap can no longer amplify memory during decode, invisible/bidi/tag characters render as visible U+FFFD in both Rust and the UI, caller input echoed in errors is escaped and capped, and forced discovery / events refresh / metrics polling are paced. This is hardening of existing surfaces — no new user-facing feature — required before CS-17 Step B and CS-13a-2 connect the periodic/UI callers (proposal.md §Why).

## 2. Users & entry points

- Who: cluster operators using the desktop UI (pods table, pod Inspector, logs viewer; generic resource table once CS-13a-2 lands), CLI users (`k8x get pods`, …), and later AI agents via MCP/ACP — all consume the same IPC strings (ipc-contract.md §20 applies to every existing command CS-02..CS-17).
- Entry points (all **existing and frozen**; this change adds no command, flag, or setting):
  - IPC: `resource_discover` / `resource_list_table` (ipc-contract.md §18), `resource_events` (§19), `resource_pod_usage` / `resource_pod_usage_list` (§17), `resource_describe_pod`, log commands (§6.3), and the `cluster_*` / inspect / metrics "not connected" paths in `crates/k8x-app/src/{commands,logs,metrics,discovery,inspect}.rs` (design.md §4).
  - UI: Inspector **Refresh** button (`inspector-refresh`, `ui/src/components/inspector/InspectorView.tsx`) and the Events section (`InspectorEvents.tsx`); logs viewer text (`ui/src/lib/logs/text.ts` via `ring.ts`); metrics polling guard (`ui/src/lib/metrics/usage.ts::RefreshGate`).
  - Rust display helpers: `k8x_kube::sanitize` (new module, stub committed), `k8x_core::echo` (new module, stub committed), `error::status_reason_token`, `table::TableCell`, `DiscoveryCache::try_force_refresh` (design.md §1–§5).

## 3. Behaviour (numbered, testable)

Test names below are the committed acceptance tests; "regression" = green at `[red]`, must stay green without modification (design.md §Test map; tasks.md READ-ONLY). Frozen older tests that constrain the same behaviour are listed in design.md §Superseded tests — **none is superseded**.

### H1a — reason tokens, decode caps, 6B, metrics L1–L3

B1. **[H1a]** Given a `kube::Error::Api(status)`, when `map_kube_error` builds the IPC error, then `reason` is the server token only if it matches `^[A-Za-z]{1,64}$` (`MAX_STATUS_REASON_LEN = 64`); otherwise `reason = "http <code>"`; `Status.message` is never used and hints stay static; the rendered message stays short (< 2048 bytes in the test) and never contains body markers or bidi/zero-width characters. → test: `response_hardening.rs::status_reason_token_accepts_only_short_ascii_letter_tokens`, `response_hardening.rs::map_kube_error_echoes_only_valid_reason_tokens` (design.md §1; `crates/k8x-kube/src/error.rs`).

B2. **[H1a]** Given a response that fails to decode (`kube::Error::SerdeError` or `kube::Error::FromUtf8` — serde's Display quotes body values), when mapped, then the error is `K8s { code: Unknown, reason: "invalid response", hint: <static> }` and no part of the body or serde message is echoed (accepted planner deviation, design.md §1). Other transport variants keep their ≤160-char summary + static reachability hint; per ruling Q2 that summary **may** additionally pass through the shared sanitizer if the implementer finds it necessary (optional, no test; if exercised, record in EVD-cs-h1-4). → test: `response_hardening.rs::decode_errors_never_echo_body_fragments`.

B3. **[H1a]** Given a generic-table list answered **410 Gone** (expired continue token), when `table_api_error` maps it, then a valid reason token is kept, and an empty **or invalid** reason yields the static `"Expired"` (ruling Q1 — matches the module contract and the UI mock adapter `ui/src/lib/api.ts:881` + `ui/src/lib/api.discovery.test.ts:121`); code stays `Gone`; no server text leaks. → test: `response_hardening.rs::table_gone_reason_is_a_token_or_expired`.

B4. **[H1a]** Given a table or events request answered 403 with a hostile reason (spaces, bidi isolates, body marker), when the error is mapped, then `reason = "http 403"` and the message contains none of the server text. → test: `response_hardening.rs::table_and_events_errors_never_echo_an_invalid_reason`.

B5. **[H1a]** Given a logs request answered 401/403 (CS-04 branch in `crates/k8x-kube/src/logs.rs`), when mapped, then the same `status_reason_token` rule applies (`http <code>` fallback, valid token kept). No dedicated acceptance test (same helper as B1; tasks.md step 2 runs the reason filter suite) → evidence: EVD-cs-h1-4 (code review + gate logs; design.md §1 "Nhánh 401/403 của logs.rs").

B6. **[H1a]** Given a metrics list with more than `MAX_POD_METRICS_ITEMS` (2000) items where an element after the cap is malformed (not even an object), when decoded, then at most 2000 items are decoded, elements past the cap are drained with `IgnoredAny` (never decoded, even when mistyped), the list is `Available` with `truncated = true`, and nameless items are dropped as before. → test: `response_hardening.rs::metrics_list_items_beyond_the_cap_are_skipped_not_decoded` (design.md §2 Metrics).

B7. **[H1a]** Given a metrics sample with more than `MAX_SAMPLE_CONTAINERS` (**256**, ruling Q5) containers, when decoded, then `containers` holds at most 256 entries and `containers_truncated = true`; that sample is `Unavailable { reason: InvalidResponse }` in **both** `pod_usage_of` and `usage_summary_of` with zeroed totals (never a partial sum); the surrounding list stays `Available` and other pods are unaffected; exactly 256 containers is a complete sample (`containers_truncated = false`). → test: `response_hardening.rs::metrics_sample_containers_are_capped_during_decode`, `response_hardening.rs::metrics_list_item_with_too_many_containers_is_invalid_but_the_list_survives`.

B8. **[H1a]** Given a container `usage` object with extra keys of any JSON type (e.g. `nvidia.com/gpu: {…}`, `n: 7`), when decoded, then only `cpu`/`memory` are read and every other key is skipped with `IgnoredAny` (decode never fails); a string quantity is kept as-is, `null`/absent means "no figure", a non-string value means "present but unparseable" (feeds B9). → test: `response_hardening.rs::metrics_usage_reads_only_cpu_and_memory_of_any_shape` (design.md §2 Metrics `usage`).

B9. **[H1a]** Given a pod sample where a container **present in the sample** has a missing or unparseable `cpu`/`memory` figure (string `"lots"`, non-string, or absent key), when totals are computed, then that figure's total is `None` for the pod **and** the list row (a partial sum would under-report), while the other figure still sums; a container **absent from the sample** contributes nothing and the remaining rows still sum (frozen CS-17 semantics). → test: `response_hardening.rs::l1_present_but_unparseable_quantity_makes_the_total_unknown`, regression `response_hardening.rs::regression_l1_container_absent_from_the_sample_still_sums_the_others` (design.md §5 L1).

B10. **[H1a]** Given a sample timestamp in any RFC 3339 form (`+07:00` offset, `.500Z`, `.000000000Z`), when returned in `MetricsSample::Available.timestamp`, then it is the normalized jiff UTC form (`…Z`, trailing fractional zeros trimmed: `…30.500Z` → `…30.5Z`, `.000000000Z` dropped) with the same age computation. → test: `response_hardening.rs::l2_sample_timestamp_is_returned_normalized` (design.md §5 L2, fact #7).

B11. **[H1a]** Given a sample timestamped more than `STALE_AFTER_SECS` (300 s) in the future, when evaluated, then the sample is `Unavailable { reason: InvalidResponse }` with zeroed totals (pod and list row); a sample at most 300 s ahead is still clock skew → `Available` with age 0 (frozen `pod_metrics.rs::stale_and_future_samples` kept). → test: `response_hardening.rs::l3_far_future_sample_is_invalid_response` (design.md §5 L3).

B12. **[H1a]** Given a Table cell of any JSON shape (including an array of 1,000,000 elements), when decoded via `TableCell`, then the result equals `cell_text(&value, MAX_CELL_CHARS)` (256 chars incl. the `…` marker; `null` → `None`; strings sanitized; numbers formatted via `serde_json::Number`; arrays/objects as compact JSON with object keys in **document order**), produced by a capped writer that buffers at most `MAX_CELL_CHARS + 1` chars and drains every remaining nested element with `IgnoredAny` (synthetic-Deserializer count: `deserialize_any` ≤ 256, every element consumed exactly once); no `serde_json::Value` is built; `cell_text(&Value)` stays public and unchanged for old tests. → test: `response_hardening.rs::table_cell_is_decoded_by_a_capped_writer_that_drains_past_the_cap`, regression `response_hardening.rs::regression_table_cell_matches_cell_text_for_every_json_shape` (design.md §2 Table, facts #5–#6).

B13. **[H1a]** Given hostile `priority` / `remainingItemCount` values (negatives, floats, `1e12`, strings, null, objects, million-element arrays, integers beyond u32), when a Table page is parsed, then `priority` = non-negative integer saturated into `u32`, anything else → `0`; `remainingItemCount` = non-negative integer saturated into `u32`, anything else → `None`; the page never fails because of these fields. → test: regression `response_hardening.rs::regression_hostile_table_cells_and_numbers_under_the_cap` (design.md §2 Table).

B14. **[H1a]** Given aggregated discovery documents with hostile entries (huge non-string `verbs`, 100k `shortNames`, huge unknown fields) or out-of-order keys (`items` before `kind`, `versions` before `metadata`, `resources` before `version` — the order `serde_json` fixtures produce), when parsed, then entries decode into narrow lenient structs with **no `serde_json::Value` anywhere** in the parse path; a mistyped field drops only that entry (counted in `skipped`, never echoed, never a document failure); `verbs`/`shortNames`/`categories` use filtered-capped visitors (dedupe, keep ≤ N valid, drain the rest — `shortNames` keeps 16 in the test); early `versions`/`resources` buffer at most `MAX_DISCOVERY_RESOURCES + 1` (5000+1) entries per document with `truncated` as today; legacy `kind` + any-shape `items` still yields `aggregated discovery unsupported`; all three out-of-order branches keep working. → test: regression `response_hardening.rs::regression_hostile_discovery_entries_under_the_cap`, regression `response_hardening.rs::regression_discovery_out_of_order_fields_are_still_parsed`; the "no `Value`" property itself is verified by the DoD grep + review (EVD-cs-h1-4; design.md §2 Discovery, fact #4, §Test map "review code: không Value").

B15. **[H1a]** Given an events list whose items carry mistyped or huge fields the reduction never reads (`managedFields: 42`, `labels: [1,2]`, `related: "not-an-object"`, `involvedObject.uid: 5`), when fetched, then items decode into a narrow struct (only the fields `events_of` reads; everything else `IgnoredAny`), the events are shown normally, and `events_of(&List<Event>, …)` keeps its frozen signature; a mistyped **read** field or wrong `apiVersion`/`kind` still yields the static `invalid events response`; fetch cap (>500 served → `truncated`, ≤100 kept) and list identity are unchanged. → test: `response_hardening.rs::events_decode_skips_fields_it_never_reads`, regression `response_hardening.rs::regression_events_fetch_cap_and_list_identity` (design.md §2 Events).

B16. **[H1a]** Given the module docs/comments that today misstate the body-read guarantees (`metrics.rs` §Network + `decode_capped`, `discovery.rs` "Bounded reads only", `table.rs` §list, `events.rs` "never an unbounded Vec/Value tree" / "Nothing here reaches tracing", `log_stream.rs`/`describe.rs` if similar), when 6B is done, then each comment states the **real** read path of that module using the exact per-path wording of design.md §2 (end) / ipc-contract.md §20.3: `request_stream` paths = 2xx capped bytes + element caps, 4xx/5xx read by kube `handle_api_errors` before k8x sees them (bounded only by the call timeout, logged by kube at `debug`); `Api::get`/`Api::list`/`log_stream` paths = no k8x byte cap, timeout only, kube logs the whole body at `warn` on decode error; every "Nothing here reaches tracing" becomes "k8x never traces bodies; kube-client may (see above)". No generic paste-across-modules. No dedicated test (docs-only) → evidence: EVD-cs-h1-4 (tasks.md step 7 `git grep` must find no stale claim + review).

B17. **[H1a, regression guard through H1b]** Given a server that sends headers then trickles the body at 1 byte/100 ms (body-phase slow-loris), when metrics (pod + list), table, events, or discovery are fetched with a 500 ms budget, then the call times out well inside the budget (reason `Timeout` / `timeout`); the timeout bounds the body read, not just the headers. → test: regression `response_hardening.rs::regression_slow_metrics_body_times_out`, regression `response_hardening.rs::regression_slow_table_events_and_discovery_bodies_time_out` (green at `[red]`; design.md §5 "Slow-loris pha body").

### H1b — shared sanitizer, escaped echo, remaining LOWs

B18. **[H1b]** Given any single character, when `k8x_kube::sanitize::neutralize_char` maps it, then: `\t \n \r` U+2028 U+2029 → `' '` (line breaks — accepted planner deviation, keeps frozen `pod_events.rs` `"a\u{2028}b\u{2029}c"` → `"a b c"`); every other C0/DEL/C1 (`char::is_control`), bidi (U+061C, U+200E/200F, U+202A–202E, U+2066–2069), invisible/format (U+00AD, U+034F, U+115F, U+1160, U+180E, U+200B–200D, U+2060–2064, U+206A–206F, U+3164, U+FEFF, U+FFA0 — incl. the accepted extra Hangul fillers), variation selectors (U+FE00–FE0F **and the accepted supplement U+E0100–E01EF**), and tag characters (U+E0000–E007F) → `REPLACEMENT_CHAR` (U+FFFD); everything else (letters, CJK, emoji, U+2027/U+202F/U+2070/U+FE10/U+E0080/U+E01F0 neighbours) is unchanged; `sanitize_display` applies it per char (no cap; callers cap). → test: `response_hardening.rs::shared_sanitizer_neutralizes_invisible_and_control_characters` (design.md §3; `crates/k8x-kube/src/sanitize.rs` contract).

B19. **[H1b]** Given describe text, table text/cells, and event strings, when sanitized, then `describe::sanitize_text`, `table::sanitize_text` (+ `cell_text`, `TableCell`), and `events::sanitize_event_text` all delegate to `neutralize_char` — one source of truth, identical policy per character (the test spells expectations out independently of the helper); events keeps its URL-userinfo masking step and byte caps, describe/table keep their caps/markers; no frozen sanitizer test regresses (design.md §Superseded tests: `pod_events.rs`, `resource_table.rs`, `describe.rs` tests all kept). `metrics` needs no sanitizer (names DNS-1123 validated, timestamp normalized — design.md §3). → test: `response_hardening.rs::describe_table_and_events_apply_the_same_character_policy`.

B20. **[H1b]** Given log/Inspector text in the UI containing invisible characters, when `sanitizeLogText` runs, then the same character set as B18 is replaced with U+FFFD, **except** U+2028/U+2029 which become U+FFFD in the UI (the UI turns line breaks into U+FFFD — self-consistent, accepted deviation); astral neutralized characters (tags U+E0000–E007F, VS supplement U+E0100–E01EF) arrive as UTF-16 surrogate pairs and each pair becomes **exactly one** U+FFFD with no lone surrogate left; ordinary astral emoji (🚀 😀), CJK, accents and neighbouring code points are kept; a lone surrogate already present in the input is untouched (unchanged behaviour); existing ANSI-sequence removal, CR removal and TAB preservation are unchanged. → test: `ui/src/lib/logs/text.invisible.test.ts` — 29 BMP cases "replaces U+XXXX with U+FFFD" + 7 astral cases "replaces the surrogate pair of U+XXXX with exactly one U+FFFD" + "neutralizes an ASCII-smuggling tag run character by character" (37 red), regression "keeps emoji, CJK, accents and neighbouring code points" + "does not touch a lone surrogate it did not create (unchanged behaviour)" (2 green); frozen `ui/src/lib/logs/text.test.ts` stays green (design.md §3 UI).

B21. **[H1b]** Given a caller value echoed into an error, when `k8x_core::echo::escaped_preview` runs, then it returns the first `MAX_ECHO_CHARS` (64) **input chars** (cap counted before escaping), each through `char::escape_default` (`\u{1b}` → the 6 visible chars `\u{1b}`, `é` → `\u{e9}`, `'` → `\'`, newline → `\n`); plain ids (`prod-eu-west`, `kind-k8x-test`, `arn.aws_eks.1`, `""`) are unchanged; `not_connected_message(id)` = exactly ``cluster `<escaped_preview(id)>` is not connected`` — never raw control/bidi characters, bounded length. → test: `crates/k8x-core/tests/echo.rs::control_bidi_and_non_ascii_chars_are_escaped`, `echo.rs::the_cap_counts_input_chars_before_escaping`, `echo.rs::not_connected_message_never_carries_raw_input` (red), regression `echo.rs::plain_ids_are_echoed_unchanged` (design.md §4; `crates/k8x-core/src/echo.rs` contract).

B22. **[H1b]** Given any `k8x-app` "not connected" / echo path, when the command runs, then all call sites use the B21 helpers: `commands.rs` ×5, `logs.rs` ×3, `metrics.rs` (`connected` + replace local `echo()` with `escaped_preview`), `discovery.rs` (`connected`), `inspect.rs` (2 places, delete the local `preview()`); optionally `events.rs::invalid_name` uses `escaped_preview` (design.md §4). Plain ids produce byte-identical messages (UI fixtures unchanged). `k8x-app` has no test target (`autotests = false`, tauri#14580 — design.md fact #8) → evidence: EVD-cs-h1-4 (tasks.md step 11 clippy + DoD H1b `git grep "is not connected"` leaves only doc comments).

B23. **[H1b]** Given forced discovery refresh attempts, when `DiscoveryCache::try_force_refresh(id, now)` is called, then it grants at most once per `DISCOVERY_MIN_FORCED_REFRESH` (10 s) **per cluster id**; a denied attempt does not reset the window; the grant at exactly +10 s succeeds; tracking is bounded to `max_clusters` ids (expired grants pruned first, then oldest evicted) and a fresh grant for a tracked id is still honoured afterwards; reconnect never resets the throttle (a reconnect is a plain cache miss, never throttled). → test: `response_hardening.rs::forced_discovery_refresh_is_throttled_per_cluster` (design.md §5 Discovery throttle; `crates/k8x-kube/src/discovery.rs` doc comment contract).

B24. **[H1b]** Given the `k8x-app` wiring of B23, when `resource_discover(refresh=true)` is throttled, then it is handled as `refresh=false` (cache hit → return cached discovery; miss → fetch — a miss is never throttled); when the unknown-GVR retry of `resource_list_table` is throttled, then it returns the original `NotFound "resource type not found"` error unchanged; command signatures stay frozen. No dedicated acceptance test (app crate has no test target) → evidence: EVD-cs-h1-4 (review + tasks.md step 12 `binary(discovery)` regression suite; design.md §5).

B25. **[H1b]** Given a `RefreshGate` constructed with a non-finite floor (`NaN`, `+Infinity`, `-Infinity`), when automatic refresh is attempted, then the floor falls back to `USAGE_REFRESH_FLOOR_MS` (15 s, `Number.isFinite` check): 1 s after a start is throttled, exactly 15 s later is allowed; a finite smaller floor is still clamped up as before; manual refresh keeps its own `MANUAL_REFRESH_MIN_MS` (1 s) guard. → test: `ui/src/lib/metrics/usage.hardening.test.ts` — "treats a floor of NaN as the default floor" (red), "treats a floor of Infinity as the default floor" (red), "treats a floor of -Infinity as the default floor" (regression — `Math.max(-Infinity, 15000)` already yields 15000) (design.md §5 RefreshGate L4; `ui/src/lib/metrics/usage.ts`).

B26. **[H1b]** Given an Inspector events load in flight, when the user presses Refresh (bumping `reloadToken`) one or more times, then **no** additional `loadEvents` call starts while the load is pending; the refresh is remembered and **exactly one** follow-up load runs after the pending load settles (many clicks coalesce into that single follow-up, so the result is never stale); a Refresh after the load settled reloads immediately (unchanged); the error-only **Retry** button keeps its CS-08b-1 behaviour (`load` clears the error, so the button disappears); the `InspectorView` Refresh button keeps its CS-08a behaviour — disabled only while the **describe** is loading, never disabled because of events (accepted deviation: in-flight cap instead of disabling Refresh; frozen `InspectorView.test.tsx` untouched; `InspectorView.tsx` must not be edited — tasks.md FORBIDDEN). → test: `ui/src/components/inspector/InspectorEvents.inflight.test.tsx` — "Refresh while the first events load is pending starts no second call; one follow-up after it settles" (red), regression "a Refresh after the load settled reloads immediately (unchanged)" (design.md §5 Events in-flight).

### Deferred — not built by H1a/H1b

B27. **[DEFERRED — variant 6A, pending maintainer (ruling Q3)]** Given a 4xx/5xx error body that stalls (403 + `Content-Length: 64 MiB`, 256 KiB sent then silence), when metrics/table/discovery/events are fetched, then a capped error-body reader would stop at its cap and classify on the HTTP status alone (`Forbidden` / `http 403`) well before the call timeout. **This behaviour is NOT implemented in this change**: it needs a direct `http-body`/`http-body-util` dependency (maintainer decision; rules forbid new dependencies). The implementer does **6B only** (B16). The four acceptance tests stay `#[ignore = "pending maintainer decision: http-body-util (CS-H1 item 6A)"]`; they may be un-ignored only in the same commit that adds the dependency after maintainer approval (PR label `integrity-ack`). → test (ignored, mapped for completeness): `crates/k8x-kube/tests/error_body_cap.rs::metrics_error_body_is_capped_not_awaited`, `table_error_body_is_capped_not_awaited`, `discovery_error_body_is_capped_not_awaited`, `events_error_body_is_capped_not_awaited`; evidence: design.md §6 integrity justification + EVD-cs-h1-1 (gate logs show 4 ignored).

**Coverage check:** every committed acceptance test maps to a B-item — `response_hardening.rs` 25 → B1–B4, B6–B15, B17–B19, B23; `echo.rs` 4 → B21; `error_body_cap.rs` 4 → B27; `text.invisible.test.ts` 39 → B20; `usage.hardening.test.ts` 3 → B25; `InspectorEvents.inflight.test.tsx` 2 → B26. Every B-item maps to a test or an evidence ID (EVD-cs-h1-1..4, §8 of ui-ux.md and tasks.md step 16).

## 4. Flows

### Main flow 1 — Inspector Refresh with events coalescing (H1b, B26)

```mermaid
sequenceDiagram
    participant U as User
    participant IV as InspectorView (unchanged)
    participant IE as InspectorEvents
    participant R as resource_events (IPC, frozen)
    U->>IV: click Refresh (inspector-refresh)
    IV->>IV: reload describe (CS-08a; button disabled while describe loads)
    IV->>IE: reloadToken++
    alt an events load is pending
        IE->>IE: remember refresh (no loadEvents call)
    else idle
        IE->>R: loadEvents(clusterId, ns, pod)
    end
    R-->>IE: pending load settles (ok or error)
    IE->>R: exactly ONE coalesced follow-up loadEvents
    R-->>IE: result → render (previous list stays visible during reload)
```

Five clicks while the first load is pending ⇒ describe reloads per click (frozen CS-08a), events calls stay at 1 until it settles, then exactly 2 total (test `InspectorEvents.inflight.test.tsx`). No new visual indicator — see ui-ux.md §4/S4.

### Main flow 2 — forced discovery throttle (H1b, B23/B24)

1. Caller invokes `resource_discover(clusterId, refresh=true)` (or `resource_list_table` hits "resource type not found" on cached data and retries discovery once).
2. `DiscoveryCache::try_force_refresh(clusterId, now)`: **granted** → cache-bypassing fetch, grant timestamp recorded; **denied** (< 10 s since last grant for this id) → treat as `refresh=false`: cache hit → return cached discovery; cache miss → fetch anyway (a miss is never throttled).
3. For the `resource_list_table` retry path, a denied throttle returns the original `NotFound "resource type not found"` unchanged.
4. Reconnect = plain cache miss; it neither resets nor consumes the throttle window.

### Alternative flows

- **Expired continue token (B3):** table list with stale `continueToken` → 410 → `k8s { Gone, "Expired" }` → UI restarts pagination (mock adapter already models this: `ui/src/lib/api.ts:881`).
- **Hostile reason / undecodable body (B1/B2/B4):** error frame shows `http <code>` or `invalid response` + static hint; nothing from the body is rendered.
- **Slow body (B17):** call aborts at its timeout (metrics/events 10 s, discovery 15 s, table 30 s — ipc-contract.md §20.3) with reason `timeout` / `Timeout`; no partial data is shown.
- **Retry / reconnect:** events **Retry** (error state only) unchanged; metrics manual refresh keeps the 1 s key-repeat guard (B25); reconnect flows unchanged (ui-shell.md §4.2) — throttle survives reconnect (B23).
- **Cancel/Ctrl+C:** no new long-running CLI surface is added; existing command timeouts and cancellation behaviour are unchanged (no new task/event IPC — ipc-contract.md §18.1, §19.2).

## 5. States & data

State matrix per ui-shell.md §7 (cited, not redefined). This change alters **content and pacing**, not states, wire shapes, or copy of state frames.

| State | Trigger | What user sees / CLI prints | Exit code / IPC error |
|---|---|---|---|
| loading | command pending | unchanged: skeleton (describe), `Loading events…` only on first events load; reload keeps previous list | — |
| empty | 0 events / 0 rows | unchanged copy (`No events found — Kubernetes keeps events for about 1 hour by default.`) | — |
| ok | data decoded | sanitized text: invisible/bidi/tag chars → U+FFFD (Rust: line breaks → space; UI logs: → U+FFFD); `sample.timestamp` normalized RFC 3339 UTC; `truncated` flags as before; cell ≤ 256 chars incl. `…` | — |
| error: k8s (auth/forbidden/not found/…) | API error | reason = valid token, else `http <code>`; 410 table → `Expired`; hint static (RBAC/name-check/reachability…) | `K8sErrorCode` unchanged (`Forbidden`, `Gone`, …) |
| error: undecodable | serde/UTF-8 decode failure | static `invalid response` + static hint; never body fragments | `K8s { Unknown }` |
| error: notFound (cluster) | unknown/disconnected `clusterId` | ``cluster `<escaped ≤64 chars>` is not connected`` (plain ids byte-identical) | `notFound`, no auto-connect |
| error: timeout / too large | slow or oversized body | `timeout` / `response too large` (unchanged) | `k8s` / metrics `UnavailableReason` |
| metrics-unavailable | > 256 containers in sample, or sample > 300 s in the future (new triggers); existing: no metrics-server, 403, stale, … | `—` + reason + fix (never `0`, UXR-30 #5); UI copy `invalid metrics response` (unchanged `reasonLabel`) | `unavailable { reason: invalidResponse, hint }` — not an `IpcError` (ipc-contract.md §17.3) |
| metrics figure unknown | present container, missing/unparseable figure (B9) | that figure's total `null` → `—`; other figure still shown | wire `cpuMillis`/`memoryBytes: null` |

## 6. Errors & messages

Exact user-facing content (English; rendering frames unchanged). Mapping source: `crates/k8x-kube/src/error.rs`, `table.rs`, `events.rs`, `logs.rs`, `crates/k8x-core/src/echo.rs`, ipc-contract.md §20.

| Condition | reason / message | Notes |
|---|---|---|
| Server reason matches `^[A-Za-z]{1,64}$` | token kept (`Forbidden`, `NotFound`, `BadRequest`, `Expired`, …) | `Status.message` never used |
| Server reason empty/invalid (any other code) | `http <code>` (e.g. `http 403`) | table, events, logs 401/403, `map_kube_error` |
| Table 410, reason empty/invalid | `Expired` | ruling Q1; code `Gone` |
| `SerdeError` / `FromUtf8` | `invalid response` | code `Unknown`, static hint; never serde Display (quotes body values) |
| Other transport errors | ≤160-char transport summary (URL/host only) + static hint `cluster unreachable or request failed — check server URL, VPN/proxy and TLS settings in kubeconfig` | unchanged; Q2: may pass through shared sanitizer if needed (optional) |
| Events wrong `apiVersion`/`kind` or mistyped read field | `invalid events response` | unchanged static |
| Slow body | `timeout` (metrics: `UnavailableReason::Timeout`) | unchanged |
| Over byte cap | `response too large` | unchanged |
| Legacy discovery | `aggregated discovery unsupported` | unchanged |
| Unknown GVR (retry throttled) | `resource type not found` (`NotFound`) | returned unchanged when throttled (B24) |
| Unknown/disconnected cluster | ``cluster `<escaped_preview(id)>` is not connected`` | first 64 input chars, `char::escape_default` each; `\u{1b}` shown as visible `\u{1b}`, `é` as `\u{e9}` |

Never echoed: `Status.message`, serde messages, response bodies/fragments, tokens, auth headers, Secret values (error.rs module doc; docs/agent/00-rules.md). Hints remain static/actionable (D7). Metrics unavailable hints stay static (ipc-contract.md §17.3); UI `reasonLabel` copy is unchanged (`ui/src/lib/metrics/usage.ts`).

## 7. Security & privacy notes

Untrusted inputs: API server / aggregated API / metrics-server / hostile CRD responses (reason, message, cells, discovery entries, events, timestamps), caller IPC arguments (`clusterId`, names), log lines. Controls (design.md §Threat model):

1. **Decode amplification (DoS):** bounded `SeqAccess` + `IgnoredAny` drains (metrics items/containers), capped `TableCell` writer (≤ 257 chars buffered), narrow lenient discovery structs and narrow event structs — no `serde_json::Value` in any parse path (DoD grep). Single strings still scale 1:1 with the body, which is already byte-capped.
2. **Error-body reads (residual, documented — 6B):** 4xx/5xx bodies are read by kube-client `handle_api_errors` **uncapped**, bounded only by the call timeout; kube logs them at `debug` (`request_stream` paths) or `warn` (`Api::get` decode errors). k8x has no tracing subscriber today; when one is added it MUST filter `kube_client` to `error`/`off` (CS-08a M2 — separate change). Capped error-body read = variant 6A, deferred (B27).
3. **Spoof / terminal injection via errors:** `status_reason_token` + static decode reasons; transport summary ≤ 160 chars.
4. **Display spoof / ASCII smuggling:** one shared character policy in Rust (`sanitize.rs`) and UI (`text.ts`), incl. tag characters and VS supplement; accepted UX cost: VS16/ZWJ emoji and ZWNJ render U+FFFD (design.md §3; possible future emoji allowlist — out of scope).
5. **Echo of caller input:** `escaped_preview` ≤ 64 chars, `char::escape_default` (no raw control/bidi, bounded length).
6. **Request amplification:** forced discovery ≤ 1/10 s/cluster (bounded tracking); events ≤ 1 in-flight + 1 coalesced follow-up; metrics auto-refresh floor 15 s even against a non-finite constructor floor, manual 1 s guard.
7. **Log leakage:** k8x never traces bodies/names/selectors; no new `tracing` calls (tasks.md DoD).

Limits (all existing constants unless marked; sources: `crates/k8x-kube/src/{metrics,table,discovery,events}.rs`, `crates/k8x-core/src/echo.rs`, `ui/src/lib/metrics/usage.ts`, ipc-contract.md §17–§20):

| Limit | Value |
|---|---|
| Byte caps (2xx, `request_stream`) | metrics sample 256 KiB / list 8 MiB; events 2 MiB; discovery 16 MiB/document; table 16 MiB/page |
| Timeouts | metrics/events/describe 10 s; discovery 15 s; table 30 s |
| Metrics items decoded | 2000 (`MAX_POD_METRICS_ITEMS`), rest drained |
| Sample containers | **256** (`MAX_SAMPLE_CONTAINERS`, ruling Q5); over → `InvalidResponse` |
| Table cell / columns | 256 chars incl. `…` (`MAX_CELL_CHARS`), buffer ≤ 257; 32 columns |
| Discovery resources | 5000 (`MAX_DISCOVERY_RESOURCES`), buffer ≤ 5001 |
| Events | fetch ≤ 500, keep ≤ 100; text byte caps reason 128 / message 1024 / source 512 / fieldPath 253 + ` …[truncated]` (ipc-contract.md §19.3) |
| Reason token / echo | 64 ASCII letters (`MAX_STATUS_REASON_LEN`); 64 input chars (`MAX_ECHO_CHARS`) |
| Pacing | discovery forced ≥ 10 s/cluster; events 1 in-flight; metrics floor 15 s / manual 1 s |
| Sample clock skew | future > 300 s → `InvalidResponse`; ≤ 300 s → age 0 |

Memory amplification is not observable from safe tests (no allocator hook; `unsafe` forbidden — ruling Q4): red tests use functional discriminators (mistyped element past the cap, unread-field tolerance, synthetic Deserializer counting `deserialize_any` vs `deserialize_ignored_any`); the rest is regression guards + code review (design.md fact #9).

## 8. Out of scope

The implementer must NOT build:

- **Variant 6A** (capped error-body read via `Client::send` + `poll_frame`): pending maintainer approval of a direct `http-body`/`http-body-util` dependency (ruling Q3). No dependency additions; the 4 `error_body_cap.rs` tests stay `#[ignore]`; no `cargo generate-lockfile`.
- Moving `Api::get`/`Api::list`/`log_stream` paths to a capped helper (separate follow-up, CS-17 Q5); adding a tracing subscriber / `kube_client` log filtering (separate change).
- Any wire-shape change: new IPC commands, fields, types, specta overrides, `bindings.ts` drift; new settings/flags/keybindings.
- Zone A: `client.rs`, `auth/*`, `kubeconfig/*`, `*redact*`, capabilities, `tauri.conf.json`, `zones.toml`, `docs/agent/**` (tasks.md FORBIDDEN).
- New `Api::get`/`Api::list`/`Client::request`/`request_text` call sites; `tracing` of bodies/names/selectors; `unwrap`/`expect`/`panic!`/`unsafe` in production paths; `#[allow(...)]`/`eslint-disable`/`.skip`/new `#[ignore]`.
- Editing `InspectorView.tsx` or disabling Refresh because of events (the cap lives inside `InspectorEvents`); any new UI control, indicator, or layout change (ui-ux.md).
- CS-17 Step B / CS-13a-2 UI callers; emoji allowlist follow-up; unsafe counting-allocator tests (ruling Q4).
- Modifying any acceptance test or frozen older test (tasks.md READ-ONLY; test-integrity guard).

## 9. Spec conflicts / open questions

**No unresolved conflict** was found between proposal.md, design.md, specs/response-hardening/spec.md, tasks.md and the committed acceptance tests (checked test-by-test against the frozen interfaces; design.md §Superseded tests confirms no frozen test is superseded). The items below were open questions in design.md §Câu hỏi mở; the architect (Claude) has **ruled** on them in the review round — recorded here as decided, not open:

- **Q1 — DECIDED:** 410 with an empty/invalid reason → `Expired` (design default confirmed; consistent with `ui/src/lib/api.ts:881` and `ui/src/lib/api.discovery.test.ts:121`). Implemented in B3.
- **Q2 — DECIDED (not blocking):** the ≤160-char transport-error summary may go through the shared sanitizer if the implementer finds it necessary; optional, no test (B2 note).
- **Q3 — PENDING MAINTAINER, deferred:** item 6A (direct `http-body`/`http-body-util` dependency) awaits the maintainer; the implementer does **6B only**; the 4 `#[ignore]` tests in `error_body_cap.rs` stay ignored (integrity justification in design.md §6, PR label `integrity-ack`). This is the only pending decision; it is explicitly outside both steps' scope and does not block H1a/H1b (B27, §8).
- **Q4 — DECIDED:** no `unsafe impl GlobalAlloc` counting allocator in tests; amplification is covered by functional discriminators + regression guards + review (design.md fact #9).
- **Q5 — DECIDED:** `MAX_SAMPLE_CONTAINERS = 256`; a sample over the cap → `InvalidResponse` (B7).

**Accepted planner deviations** (architect-accepted; already reflected in the frozen tests — not conflicts): U+2028/U+2029 → space in Rust but U+FFFD in the UI; `SerdeError`/`FromUtf8` → static `invalid response`; events in-flight cap instead of disabling the Refresh button; extra Hangul fillers (U+115F, U+1160, U+3164, U+FFA0) and the variation-selector supplement (U+E0100–E01EF) in the shared set.
