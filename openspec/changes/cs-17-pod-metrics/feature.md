# cs-17-pod-metrics — Feature description

- Surfaces: UI (2 request/response IPC commands + pure display helpers; **no CLI surface** in this change)
- Depends on: Step A builds on base `ai/cc/p1-integration` @ `389acea` (CS-01..06, CS-15, CS-18a, CS-18b — design.md header). Step B (inspector/table wiring, **not this gate**) additionally depends on CS-08a and CS-06b-1, which are not on the base yet (proposal.md §Why).
- Source of truth: `proposal.md`, `design.md` (frozen interfaces — immutable), `tasks.md`, `specs/pod-usage/spec.md`; tests: `crates/k8x-kube/tests/pod_metrics.rs` (32 tests), `crates/k8x-core/tests/wire_metrics.rs` (9), `ui/src/lib/metrics/usage.test.ts` (23), `ui/src/lib/api.metrics.test.ts` (6) — all committed in `621d5a9` + `221006b` ([red]); fixture `ui/src/lib/metrics/fixtures.ts` (READ-ONLY). Stub contracts: module doc of `crates/k8x-kube/src/metrics.rs`, doc comments of `crates/k8x-app/src/metrics.rs`, header of `ui/src/lib/metrics/usage.ts`, CS-17 doc comments in `ui/src/lib/api.ts`.
- **Gate scope: A only** (design.md Q8, architect ruling): Rust `k8x-kube/src/metrics.rs` + `k8x-app/src/metrics.rs`, pure UI lib `ui/src/lib/metrics/usage.ts`, adapters `api.podUsage`/`podUsageList`, `RefreshGate` pacing, and the copy already pinned by tests. Step B is designed later as a `ui-ux.md` addendum after CS-08a merges (tasks.md steps 11–14).

## 1. Goal (1–3 sentences)

After Step A, k8x can report a pod's current CPU (millicores) and memory working set (bytes) from metrics-server, joined in Rust with the pod spec's requests/limits, with separate `% of request` / `% of limit`, a source + sample-time label on every usage number, and an explained `—` (never a fake `0`) whenever usage is missing — exposed as two bounded, read-only IPC commands plus pure UI formatting/refresh helpers (proposal.md; specs/pod-usage/spec.md; UXR-30 / DECISIONS #30). The user-visible inspector section and table columns consume this contract in Step B.

## 2. Users & entry points

- Who: cluster operator / maintainer checking pod health daily (proposal.md §Why, UXR-30). No MCP/CLI entry in this change.
- Entry points (Step A):
  - IPC `resource_pod_usage(clusterId, namespace, pod) → PodUsage` — inspector payload (design.md §k8x-app; ipc-contract.md §6.3/§17).
  - IPC `resource_pod_usage_list(request: PodUsageListRequest) → PodUsageList` — table payload; request `{clusterId, namespace?, allNamespaces, labelSelector?}` (design.md; `crates/k8x-core/tests/wire_metrics.rs` `list_request_deserializes_camel_case`).
  - TS adapters `podUsage(clusterId, namespace, pod)` / `podUsageList(args)` in `ui/src/lib/api.ts` (the only Tauri-touching module — DECISIONS #14, ipc-contract.md §2); bindings `commands.resourcePodUsage` / `commands.resourcePodUsageList` (`ui/src/lib/bindings.ts` lines 155/157, regenerated at [red], must not drift — tasks.md step 5).
  - Mock mode (`VITE_K8X_MOCK` / `!isTauri()`, ipc-contract.md §8.7): fixtures in `ui/src/lib/metrics/fixtures.ts`; `kind-k8x-test` has usage, `prod-eu-west` models a cluster without metrics-server (Q9 ruling; `api.metrics.test.ts`).
- Step B entry points (inspector Usage section, optional CPU/MEM columns, App wiring) are **not part of this gate** — see ui-ux.md §9.1.

## 3. Behaviour (numbered, testable)

All 70 committed acceptance tests map below (32 `pod_metrics.rs` + 9 `wire_metrics.rs` + 23 `usage.test.ts` + 6 `api.metrics.test.ts`). Test names are exact; UI tests are `describe › it`.

**Rust — pure parsing & classification (`crates/k8x-kube/src/metrics.rs`)**

B1. Given a Kubernetes CPU quantity string, when parsed, then the result is integer millicores rounded **up** (`250m`→250, `1`→1000, `123456789n`→124, `1u`→1, `0.0001`→1, `2k`→2 000 000, `1Ki`→1 024 000); a non-zero usage never becomes 0. → test: `cpu_quantities_parse_to_millicores_rounding_up`, `invalid_or_overflowing_quantities_are_none` (pod_metrics.rs).
B2. Given a memory quantity, when parsed, then the result is integer bytes rounded up (`128Mi`, `1Ti`, `15Ei` exact; `0.5`→1, `100m`→1); empty/negative/whitespace/unknown-or-doubled suffix/missing digits/>64 bytes/u64-overflow → `None`; huge exponents (`1e999999999`) return `None` in O(len) (<1 s). → test: `memory_quantities_parse_to_bytes_rounding_up`, `invalid_or_overflowing_quantities_are_none`.
B3. Given used/reference values, when `percent_of` runs, then it is `round_half_up(used*100/ref)` in u128 (`1/3`→33, `2/3`→67, `1/201`→0), saturates at `u32::MAX`, and is `None` when either side is `None` or `ref == 0` (no division by a zero request). A computed `0%` with known usage is legitimate; "never 0" applies to **missing** data only. → test: `percent_of_rounds_half_up_and_needs_a_positive_reference`, `percent_of_saturates_instead_of_overflowing`.
B4. Given a Go duration window (`h/m/s/ms`, decimal fractions), when parsed, then whole seconds rounded half up (`15.003s`→15, `1m30.5s`→91, `500ms`→1, `400ms`→0); empty/negative/unknown unit/no unit/u32 overflow → `None`. → test: `window_parses_go_durations_to_whole_seconds`.
B5. Given a `kube::Error`, when classified on the **raw HTTP status**, then 401/403→`forbidden`; 404 with `Status.details.group == "metrics.k8s.io"`→`noSample`; any other 404 (JSON or plain-text `404 page not found`, core-group NotFound) and 503→`metricsApiUnavailable`; everything else (500, 429, transport)→`error`. → test: `metrics_errors_are_classified_on_the_raw_http_status`.
B6. Given any of the 10 reasons, when `unavailable_hint` is called, then the hint is a static `&'static str` ≥10 chars and actionable; `forbidden` contains `metrics.k8s.io` **and** `RBAC`; `metricsApiUnavailable` contains `metrics-server`; hints never contain server text. → test: `every_reason_has_a_static_actionable_hint` (+ MARKER assertions in B17/B25 tests).

**Rust — join spec ↔ sample**

B7. Given a running pod (2 main + 1 plain init + 1 native sidecar + 1 ephemeral) and a fresh sample, when joined, then rows = main containers in spec order, then native sidecars (`initContainers[].restartPolicy == "Always"`) in spec order, labelled `sidecar`; plain init/ephemeral/sample-only containers are excluded and never counted; each row carries usage (sample), requests/limits (spec), `pctOfRequest`/`pctOfLimit` separately; totals: usage = Σ rows present in the sample, requests = Σ declared requests (missing counts 0, scheduler semantics), limits = Σ **only if every row declares one**; `source = metricsServer`; sample = `available {timestamp, windowSecs, ageSecs}`. → test: `pod_usage_joins_spec_and_sample_per_container_and_total`; spec.md scenarios "Pod with a sidecar", "Container without a limit".
B8. Given a container without request/limit, when joined, then that row's requests/limits and both `%` are `null` (UI: "no request"/"no limit"); the pod total still sums the other rows' requests, and the total limit is `null` (pod unbounded). → test: `missing_request_counts_zero_but_missing_limit_makes_the_pod_unbounded`.
B9. Given any unavailable reason, when joined, then every usage and every `%` (rows + total) is `null` — never `0` — while spec requests/limits are kept, and the sample carries `{reason, hint}`. A metrics failure never fails the pod request. → test: `unavailable_sample_keeps_spec_numbers_and_never_reports_zero_usage`; spec.md "Missing metrics are explained, never shown as zero".
B10. Given `noSample` from metrics-server, when refined from the pod, then phase ≠ `Running` → `podNotRunning`; else `status.startTime` (fallback `metadata.creationTimestamp`) < 90 s before now → `podTooNew`; else `noSample`. → test: `no_sample_is_refined_from_the_pod_phase_and_age`, `metrics_server_not_found_is_refined_with_the_pod_age`; spec.md "Pod just started".
B11. Given a sample older than 300 s, when joined, then it is `unavailable {reason: stale}` and all numbers are hidden (`—` + "sample too old", Q6 ruling); exactly 300 s is still `available`; a future sample (clock skew) gets `ageSecs = 0`. → test: `stale_and_future_samples`.
B12. Given a sample with a bad/missing RFC 3339 timestamp or `metadata.name/namespace` of another pod, when joined, then `invalidResponse` (a sample for another pod is never shown); given one unparsable usage quantity, then only that figure is `null`, the rest of the row stays. → test: `invalid_samples_are_invalid_response`.
B13. Given a pod with invalid container names or >64 containers, when joined, then non-DNS-1123-label names are dropped and rows are capped at 64 with `truncated = true`. → test: `container_rows_are_filtered_and_capped`.
B14. Given one `PodMetrics` list item, when summarised, then usage = Σ of **every** container in the sample; stale/invalid sample → usage `null` + sample unavailable (item kept); missing/invalid namespace or invalid name → item dropped (`None`). → test: `list_item_summary_sums_every_sample_container`.

**Rust — network (read-only GET, bounded)**

B15. Given a connected cluster, when `pod_usage` runs, then exactly two requests are sent — `GET /api/v1/namespaces/<ns>/pods/<pod>` and `GET /apis/metrics.k8s.io/v1beta1/namespaces/<ns>/pods/<pod>` — concurrently, and the result joins them (no write verbs). → test: `pod_usage_reads_the_pod_and_its_metrics_with_get_only`.
B16. Given an invalid namespace (DNS-1123 label) or pod (DNS-1123 subdomain), when `pod_usage` is called, then it fails with `K8xError::IpcValidation` naming the field (`namespace`/`pod`) and **0 requests** are sent. → test: `pod_usage_rejects_bad_names_before_any_request`; spec.md "Invalid name".
B17. Given metrics returns 403 with a marker in the body, when `pod_usage` runs, then the result is `Ok` with `sample unavailable {forbidden}`, spec requests/limits still present, and the marker never appears in the serialized wire payload. → test: `forbidden_metrics_are_unavailable_not_an_error_and_never_echo_the_body`; spec.md "RBAC forbids metrics".
B18. Given the metrics API group is not served (plain-text 404) or the APIService is not ready (503), when `pod_usage` runs, then the sample is `unavailable {metricsApiUnavailable}` — not an `Err`. → test: `missing_metrics_api_is_reported_as_such`; spec.md "metrics-server not installed".
B19. Given a one-pod metrics body > 256 KiB, when fetched, then reading stops at the cap and the reason is `tooLarge`; given undecodable JSON, then `invalidResponse`. → test: `oversized_metrics_body_is_too_large_and_garbage_is_invalid`; spec.md "Oversized response".
B20. Given `fetch_pod_metrics` (public), when called, then it GETs exactly `{METRICS_API_PATH}/namespaces/<ns>/pods/<pod>` via the capped `request_stream` path and parses the sample; it **re-validates** ns/pod itself: invalid → `Err(UnavailableReason::Error)` with 0 requests, valid names still reach the server. → test: `fetch_pod_metrics_uses_the_metrics_path_and_parses_the_sample`, `fetch_pod_metrics_revalidates_names_before_any_request`.
B21. Given a hung metrics endpoint, when the timeout (argument, default `USAGE_TIMEOUT` = 10 s, covering send + body read) elapses, then the sample is `unavailable {timeout}` and the pod request still succeeds; given a hung pod GET, then `K8xError::K8s {code: Unknown, reason: "timeout", hint: non-empty}`. → test: `hung_metrics_time_out_without_failing_the_pod`, `pod_errors_are_mapped_errors`.
B22. Given the pod GET fails (e.g. 404 with a marker body), when `pod_usage` runs, then the error is mapped via `map_kube_error(e, "get", "pods", Some(ns))` (`K8sErrorCode::NotFound`) and the marker never appears in the error string. → test: `pod_errors_are_mapped_errors`.
B23. Given a namespace + label selector, when `pod_usage_list` runs, then exactly one `GET …/namespaces/<ns>/pods?labelSelector=…` is sent (selector URL-encoded, passed through), items with invalid names are dropped, order kept. → test: `list_reads_one_namespace_with_the_selector_passed_through`.
B24. Given `namespace = None`, when listed, then the path is `…/pods` (all namespaces); at most 2000 items are returned with `truncated = true` beyond; list body cap 8 MiB. → test: `list_all_namespaces_and_item_cap` (+ caps in `frozen_constants`).
B25. Given any metrics list failure (group not served → always `metricsApiUnavailable`, 403 → `forbidden`, hang → `timeout`), when listed, then the result is `Ok {state: unavailable {reason, hint}, items: []}` — never `Err` — and no server marker crosses the wire. → test: `list_failures_are_an_unavailable_state_not_an_error`; spec.md "Namespace without metrics-server".
B26. Given an invalid namespace or label selector (blank, >4096 bytes, control chars), when `pod_usage_list` is called, then `IpcValidation` naming `namespace`/`labelSelector`, 0 requests. → test: `list_rejects_bad_arguments_before_any_request`.

**Rust — wire & command boundary (`k8x-app`)**

B27. Given the wire DTOs, when serialized, then camelCase + tag `state` (`available`/`unavailable`), reason strings `metricsApiUnavailable…error`, roles `main`/`sidecar`, source `metricsServer`; 8 GiB memory is an **exact JSON integer** (specta `Option<f64>` override, safe to 2^53 — not the `Option<i32>` precedent); `PodUsageListRequest` deserializes camelCase. `bindings.ts` must not drift (regen only). → test: `pod_usage_wire_shape`, `memory_above_4_gib_is_an_exact_json_number`, `unavailable_sample_and_reason_strings`, `pod_usage_list_wire_shape`, `list_request_deserializes_camel_case` (wire_metrics.rs); drift gate: tasks.md step 5 (`just gen-types && git diff --exit-code ui/src/lib/bindings.ts`, part of EVD-cs-17-1).
B28. Given command arguments, when validated, then order is clusterId (blank/whitespace/>253 chars) → namespace (DNS-1123 label) → pod (DNS-1123 subdomain); list: clusterId → `allNamespaces && namespace.is_some()` (message contains `allNamespaces`) → namespace → labelSelector; `Invalid` messages name the camelCase field and echo ≤64 chars `escape_default`-escaped (no control chars); valid names incl. ARN-style context names are accepted. → test: `validate_usage_args_accepts_valid_names`, `validate_usage_args_names_the_field_in_order`, `validate_never_echoes_long_input`, `validate_usage_list_request_rules`.
B29. Given the frozen constants, when checked, then Rust: `METRICS_API_PATH`, `METRICS_GROUP`, `USAGE_TIMEOUT` 10 s, caps 256 KiB / 8 MiB / 2000 items / 64 rows / 64-byte quantity, `STALE_AFTER_SECS` 300, `NEW_POD_GRACE_SECS` 90; TS: `USAGE_SOURCE_LABEL = "metrics-server"`, `NO_VALUE = "—"`, `USAGE_REFRESH_FLOOR_MS = 15000`, `MANUAL_REFRESH_MIN_MS = 1000`. → test: `frozen_constants` (pod_metrics.rs); `usage.test.ts › constants › are frozen`.
B30. Given the command bodies (`resource_pod_usage`, `resource_pod_usage_list`), when invoked, then: validate → clone `Arc<ClusterConnection>` and **release the lock** → unknown cluster = `notFound` "cluster `<id>` is not connected" (never auto-connect) → delegate to `k8x_kube::metrics` with `USAGE_TIMEOUT` → `IpcError::from`; list resolves `namespace None && !allNamespaces` to `conn.default_namespace()`, `allNamespaces` to all-ns. No task/event/state ⇒ nothing to clean up (like `cluster_server_version`). → no unit test target (`k8x-app` autotests=false, tauri#14580 — design.md §Test strategy); evidence: **EVD-cs-17-1** (real logs on kind) + code review + security-reviewer (tasks.md steps 8–10); behaviour exercised end-to-end by `e2e_coredns_usage_has_spec_requests_and_a_labelled_sample_state` via `pod_usage`/`pod_usage_list`.

**UI — pure helpers (`ui/src/lib/metrics/usage.ts`)**

B31. Given CPU millicores, when formatted, then `<1000` → `"<ceil>m"` (`12.2`→`13m`), `≥1000` → cores with ≤2 decimals trimmed (`1500`→`1.5`, `2050`→`2.05`, `12000`→`12`); `null`/negative/NaN → `—`. → test: `usage.test.ts › formatCpuMillis` (3 its).
B32. Given memory bytes, when formatted, then `<1 MiB` → `"<ceil>Ki"`, `<1 GiB` → Mi 1 decimal trimmed, else Gi 2 decimals trimmed (`8Gi` exact above 4 GiB); `null`/negative/NaN → `—`. → test: `usage.test.ts › formatMemoryBytes` (4 its).
B33. Given a percentage + reference, when formatted, then `reference === null` → `"no request"`/`"no limit"` (names the missing reference, never a computed %); `pct === null` → `—`; else `"<pct>%"` (may exceed 100: `310%`; a real `0%` is allowed). → test: `usage.test.ts › formatPercent` (2 its).
B34. Given a reason, when labelled, then the frozen copy of design.md §TypeScript applies (first 4 pinned verbatim: `metrics-server not available`, `no permission for metrics.k8s.io`, `pod too new — first sample pending`, `sample too old`); all 10 labels distinct, >5 chars, no digits; unknown (additive) reason → `"metrics unavailable"`. → test: `usage.test.ts › reasonLabel` (3 its).
B35. Given a sample, when labelled, then available → `"metrics-server · <w>s window · <age> ago"` (window segment omitted when `windowSecs === null`; age = `ageSecs + floor(elapsedMs/1000)`, `<s>s` below 60, `<m>m` below 3600, else `<h>h`); unavailable → `"metrics-server · unavailable"`. → test: `usage.test.ts › sampleLabel` (2 its); spec.md "Sample label".
B36. Given a list payload, when indexed, then keys are `"<namespace>/<name>"` (same shape as the table row key) and every item is retrievable. → test: `usage.test.ts › usageKey / indexUsage › keys by namespace/name like the table row key`.
B37. Given `(summary, kind, state, elapsedMs)`, when `usageCell` runs, then the frozen decision table applies in order: `state === null` → `—` / `metrics not loaded`; list `unavailable` → `—` / `<reasonLabel> — <hint>`; no summary → `—` / `no sample for this pod`; summary sample unavailable → `—` / `<reasonLabel> — <hint>`; available → formatted number, title cpu `<text> · <sampleLabel>`, memory `<text> working set · <sampleLabel>`. Missing data is never `0`. → test: `usage.test.ts › usageCell` (2 its).
B38. Given a `RefreshGate`, when paced, then: at most 1 request in flight (`tryStart` false while `inFlight`, even manual); automatic floor 15 s measured from the previous **start** (a smaller constructor floor is clamped up to 15 s); manual bypasses the auto floor but not the 1 s manual minimum; `dispose()` refuses everything permanently (unmount/disconnect/window close — Q2 ruling). → test: `usage.test.ts › RefreshGate` (5 its).

**UI — adapters (`ui/src/lib/api.ts`, mock mode pinned by tests)**

B39. Given mock mode, when `podUsage` is called, then a fixture pod returns a **deep copy** of `MOCK_POD_USAGE[pod]` (mutation-safe, `Object.hasOwn` — prototype keys like `constructor` never resolve); a pod of `MOCK_PODS` without a fixture returns `sample unavailable {metricsApiUnavailable, MOCK_METRICS_HINT}` with `EMPTY_FIGURES` (never zero); an unknown pod rejects with typed `{kind: "k8s", code: 404, reason: "NotFound"}`. Tauri mode: `commands.resourcePodUsage`, `IpcError` rethrown as-is. → test: `api.metrics.test.ts › api.podUsage — fixture mode` (3 its).
B40. Given mock mode, when `podUsageList` is called, then `prod-eu-west` (in `MOCK_METRICS_UNAVAILABLE_CLUSTERS`) returns `{state: unavailable {metricsApiUnavailable, MOCK_METRICS_HINT}, items: []}` — not an error (Q9 ruling); otherwise `state: available` with one summary per fixture pod of the namespace (`usage = total.usage`, fixture order), namespace filter applies unless `allNamespaces` or `namespace === null`; `labelSelector` ignored in mock. Tauri mode: `commands.resourcePodUsageList(request)`. → test: `api.metrics.test.ts › api.podUsageList — fixture mode` (3 its).

**End-to-end (kind, `K8X_E2E=1`)**

B41. Given the kind test cluster, when `just it "-E 'binary(pod_metrics)'"` runs, then coredns rows carry spec requests 100m/70Mi; the sample is `available` (metrics-server installed) or `unavailable {metricsApiUnavailable | podTooNew}` (default kind has none); a list `unavailable` state is always `metricsApiUnavailable`. → test: `e2e_coredns_usage_has_spec_requests_and_a_labelled_sample_state`; evidence: **EVD-cs-17-1** (design.md §Evidence plan).

## 4. Flows

Main flow — one pod (`resource_pod_usage`; design.md §Frozen interfaces, ipc-contract.md §17):

1. UI adapter `podUsage(clusterId, namespace, pod)` → `commands.resourcePodUsage` (mock mode: B39 instead, no network).
2. `k8x-app` validates clusterId → namespace → pod (B28); any failure → `IpcError::Invalid`, 0 requests.
3. Look up connection in `AppState`; clone the `Arc<ClusterConnection>`, release the lock; unknown → `notFound`, **no auto-connect**.
4. `k8x_kube::metrics::pod_usage` re-validates names (B16), then concurrently: `GET pod` (via `Api::get`, mapped errors) and `fetch_pod_metrics` (capped `request_stream` + `take(cap+1)` + `k8s_openapi::serde_json`; never `Client::request`/`Api::get` for metrics — kube logs bodies on decode errors). Each bounded by `USAGE_TIMEOUT` (10 s) including body read.
5. Join with `pod_usage_of(pod, sample, Timestamp::now())` (B7–B14). Metrics failure of any kind → `sample: unavailable {reason, hint}` with spec numbers kept — the command still returns `Ok`.
6. `PodUsage` crosses IPC (camelCase, exact integers); UI formats via `usage.ts` (B31–B37). Step B renders it; Step A ships the contract.

List flow (`resource_pod_usage_list`): validate (B28) → resolve namespace (`None && !allNamespaces` → `conn.default_namespace()`; `allNamespaces` → all-ns) → one capped LIST GET with `labelSelector` (B23–B26) → `usage_summary_of` per item, invalid items dropped, ≤2000 items (`truncated`) → any metrics failure → `Ok {state: unavailable, items: []}`.

Refresh pacing (UI concern — no Rust task; design.md §Lệch #2, Q2 ruling):

1. View wants data → `gate.tryStart()` (automatic) or `gate.tryStart(true)` (manual). `false` → do nothing (no stacking, floor respected).
2. `true` → send exactly one request; on settle (success or error) call `gate.finish()`.
3. Automatic retry no sooner than 15 s from the previous start; manual no sooner than 1 s; never while `inFlight`.
4. Unmount / disconnect / namespace or cluster switch / window close → `gate.dispose()`; all later `tryStart` return `false`. Nothing runs in Rust after the response (request/response only — ipc-contract.md §17.1), so no teardown hook is needed.

Alternative flows:

- **Metrics unavailable** (any reason): steps 4–5 produce `unavailable`; UI shows `—` + reason + hint, requests/limits still shown (B9, B17, B18, B25). Retry = a new paced call; no error frame.
- **Cancel**: there is no cancel command — each request is bounded ≤10 s and the result of a disposed view is simply not acted on (gate refuses new starts; Step B owns response handling). No long-lived Rust task exists to cancel.
- **Reconnect**: `notFound` never auto-connects; the user reconnects via the existing `cluster_connect` flow (CS-05, ipc-contract.md §6.2), then refreshes through a fresh gate.
- **Pod GET error/timeout**: the only `Err` paths besides validation/not-connected (B21, B22) → rendered per the shell error matrix (ui-shell.md §7), not as a metrics reason.

## 5. States & data

| State | Trigger | What user sees / CLI prints | Exit code / IPC error |
|---|---|---|---|
| loading (not loaded) | list state `null` — no fetch completed yet | cell `—`, tooltip `metrics not loaded` (B37; skeleton rules of ui-shell.md §7 apply at render time, Step B) | — |
| empty | list `available`, `items: []` (no pod sampled) | per-pod cell `—`, tooltip `no sample for this pod` (B37) | — |
| ok | sample `available` | numbers + `metrics-server · <w>s window · <age> ago`; memory labelled working set (B35, B37) | — |
| unavailable: metricsApiUnavailable | group not served / 503 (B18, B25) | `—` + `metrics-server not available` + static hint; spec numbers kept | `Ok` (never `IpcError`) |
| unavailable: forbidden | 401/403 on metrics.k8s.io (B17) | `—` + `no permission for metrics.k8s.io` + RBAC hint | `Ok` |
| unavailable: podTooNew / podNotRunning / noSample | 404 refined by phase/age (B10) | `—` + `pod too new — first sample pending` / `pod not running` / `no sample for this pod` | `Ok` |
| unavailable: stale | sample age > 300 s (B11, Q6) | `—` + `sample too old`; numbers hidden | `Ok` |
| unavailable: timeout / tooLarge / invalidResponse / error | B19, B21, B12, B5 | `—` + corresponding label (§6) + static hint | `Ok` |
| truncated | >64 rows/pod or >2000 list items (B13, B24) | `truncated: true` on the wire (rendering the notice = Step B) | `Ok` |
| error: invalid input | bad clusterId/namespace/pod/allNamespaces/labelSelector (B16, B26, B28) | message names the camelCase field; echo ≤64 chars escaped | `IpcError::Invalid` |
| error: not connected | clusterId not in `AppState` (B30) | `cluster <id> is not connected`; no auto-connect | `IpcError::NotFound` |
| error: pod GET | apiserver error / timeout on the pod itself (B21, B22) | code + reason + hint via `map_kube_error`; timeout reason `timeout` | `IpcError::K8s` |

## 6. Errors & messages

**Metrics failures are never `IpcError`** (design.md §Lệch #3; ipc-contract.md §17.3): they arrive as `sample`/`state` = `unavailable {reason, hint}` while requests/limits still show.

Frozen reason labels (design.md §TypeScript; pinned by `usage.test.ts › reasonLabel`; ui-shell.md §17.3):

| reason | label |
|---|---|
| `metricsApiUnavailable` | `metrics-server not available` |
| `forbidden` | `no permission for metrics.k8s.io` |
| `podTooNew` | `pod too new — first sample pending` |
| `stale` | `sample too old` |
| `podNotRunning` | `pod not running` |
| `noSample` | `no sample for this pod` |
| `timeout` | `metrics request timed out` |
| `tooLarge` | `metrics response too large` |
| `invalidResponse` | `invalid metrics response` |
| `error` | `metrics request failed` |
| any other (additive enum) | `metrics unavailable` |

- Cell tooltip on unavailable: `<reasonLabel> — <hint>` (B37, pinned). Sample line: `metrics-server · unavailable` (B35).
- **Hints**: static, actionable, ≥10 chars; `forbidden` must name `metrics.k8s.io` + `RBAC`; `metricsApiUnavailable` must name `metrics-server`; never any server text (B6; MARKER tests B17/B25). The exact Rust hint wording beyond these constraints is not test-pinned — the implementer chooses within them. The one fully frozen hint string is the mock `MOCK_METRICS_HINT` = `metrics.k8s.io is not served — install metrics-server (kind: add --kubelet-insecure-tls) and retry` (`ui/src/lib/metrics/fixtures.ts`).
- Missing-number copy: `—` (`NO_VALUE`), `no request` / `no limit` (B33), `metrics not loaded`, `no sample for this pod` (B37). Never `0` for missing data; a computed `0%`/`0m` with known data is valid (B3).
- `IpcError` messages: `Invalid` names the field (`clusterId`, `namespace`, `pod`, `allNamespaces`, `labelSelector`), echoes ≤64 chars `escape_default`-escaped (B28); `NotFound` = `cluster <id> is not connected` (design.md §k8x-app); `K8s` carries `code/reason/hint` from `map_kube_error` or `{Unknown, "timeout", hint}` (B21/B22) — never the server body (MARKER assertion).
- No secrets, tokens, request bodies, or untrusted cluster text in any message (design.md §Threat model; docs/agent/00-rules.md).

## 7. Security & privacy notes

From design.md §Threat model (Zone B) and tasks.md §Constraints:

- **Untrusted IPC args**: DNS-1123 label (namespace) / subdomain (pod) + selector rules validated **before any request** (0-request tests B16/B20/B26); clusterId ≤253 chars; `labelSelector` ≤4096 bytes, no control chars; validation echo ≤64 chars escaped; `notFound` never auto-connects.
- **Untrusted bodies**: metrics read only via `kube::core::Request` + `Client::request_stream` + `take(cap+1)` (256 KiB single / 8 MiB list) + `k8s_openapi::serde_json` — never `Api::get`/`Client::request` for metrics (kube logs raw bodies at `warn` on decode errors). Caps: ≤2000 items, ≤64 rows/pod, quantity ≤64 bytes; integer-only overflow-safe arithmetic (`None`, never panic); container names filtered DNS-1123; unknown sample containers ignored; another pod's sample → `invalidResponse`.
- **Error bodies**: classification uses only `code`/`reason`/`details.group`; hints static; MARKER tests prove no server text crosses IPC. Residual kube-internal logging (`handle_api_errors` reads error bodies uncapped, logs at `debug`; `Api::get` on the pod path logs at `warn` on decode error) is a **recorded follow-up** (Q5 ruling) — metrics must use the capped path as designed.
- **Clock skew**: `ageSecs = max(0, now − ts)`; >300 s → `stale`, numbers hidden (B11).
- **Polling**: no Rust task/event/state; `RefreshGate` floor 15 s auto / 1 s manual, ≤1 in flight, `dispose` on unmount/disconnect; each request ≤10 s (B38).
- Read-only GET only; no secrets/tokens over IPC; no kubeconfig writes (DECISIONS #29); no shell-out; no new dependencies (`k8s_openapi::serde_json` re-export, existing `futures`); never log pod/namespace names, bodies, or quantities (tasks.md §Constraints).
- Mock fixtures are synthetic, no real cluster data, no network in mock mode (fixtures.ts header; ipc-contract.md §8.7).

## 8. Out of scope

Implementer must not build these in Step A (tasks.md §Allowed/§FORBIDDEN; design.md):

- **Step B UI**: inspector Usage section, optional CPU/MEM table columns, `App.tsx` wiring — gate B addendum after CS-08a merges (Q8 ruling). No Step A file touches CS-08a/CS-06b-1 files.
- **Prometheus** history/throttling — P2; `k8x-metrics` crate stays reserved for it (Q4 ruling; DECISIONS #30).
- **request/limit in table-cell tooltips** — follow-up (Q3 ruling); CS-17 tooltip = usage · source · window · sample age.
- **Shared capped GET helper / kube tracing filter** for the residual body-logging risk — separate follow-up (Q5 ruling).
- No CLI commands, no events, no long-lived Rust tasks, no settings, no capability/Zone A changes, no new dependencies, no write verbs, no `dangerouslySetInnerHTML`.

## 9. Spec conflicts / open questions

**No unresolved conflicts.** proposal.md, design.md (frozen interfaces), specs/pod-usage/spec.md and all 70 committed acceptance tests agree; every B-item above maps to a test or an evidence ID. The questions Q1–Q9 listed as open in design.md §"Câu hỏi mở cho architect" are **resolved by architect ruling (Claude, 2026-11-12 review round)** — recorded here for traceability, not blockers:

- **Q1** — extra `GET pod` when the inspector opens (describe + usage): **accepted** (two small bounded GETs; join stays in Rust).
- **Q2** — refresh pacing: **15 s auto floor / 1 s manual minimum, max 1 in flight, `dispose()` on unmount/disconnect** (B38).
- **Q3** — request/limit in table tooltips: **follow-up**; CS-17 tooltip = usage · source · window · age (B37).
- **Q4** — logic lives in **`k8x-kube`**; `k8x-metrics` reserved for Prometheus P2.
- **Q5** — kube `Api::get`/`handle_api_errors` body logging: **recorded follow-up** (shared capped GET helper or `kube_client` tracing filter); metrics use the capped `request_stream` path as designed (§7).
- **Q6** — samples older than 300 s: **hide the numbers** — `—` + `sample too old` (B11).
- **Q7** — cluster without metrics-server: **hide both columns + one-time notice**; rendering detail belongs to the Step B addendum.
- **Q8** — design gate: **split** — this document pair covers Step A only; Step B = ui-ux.md addendum + re-review after CS-08a rebase.
- **Q9** — mock default: **keep** `MOCK_METRICS_UNAVAILABLE_CLUSTERS = ["prod-eu-west"]`; mock context `kind-k8x-test` shows usage (B40).
- Standing ruling: **metrics errors are never `IpcError`** — `sample unavailable {reason, hint}` while requests/limits still show (§6).

Documented mock-mode simplifications (frozen in `api.ts` doc comments + `api.metrics.test.ts`, **not** conflicts): mock `podUsageList` treats `namespace === null` as "no filter" while the real command resolves the connection's default namespace (B30/B40); mock `podUsage` fallback uses `EMPTY_FIGURES` (no spec numbers) while the real path always keeps spec requests/limits (B9/B39).
