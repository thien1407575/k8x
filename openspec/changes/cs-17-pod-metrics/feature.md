# cs-17-pod-metrics — Feature description

- Surfaces: UI (2 request/response IPC commands + pure display helpers; **no CLI surface** in this change)
- Depends on: Step A built on base `ai/cc/p1-integration` @ `389acea` (CS-01..06, CS-15, CS-18a, CS-18b — design.md header). Step B builds on integration `9d03055` (CS-17 A, CS-08a, CS-08b-1, CS-06b-1, CS-13a-1, CS-H1 + CS-H1c — design.md §Bước B); the rebase is done (tasks.md step 11), so the former CS-08a/CS-06b-1 dependency (proposal.md §Why) is satisfied.
- Source of truth: `proposal.md`, `design.md` (frozen interfaces — immutable), `tasks.md`, `specs/pod-usage/spec.md`; tests: `crates/k8x-kube/tests/pod_metrics.rs` (32 tests), `crates/k8x-core/tests/wire_metrics.rs` (9), `ui/src/lib/metrics/usage.test.ts` (23), `ui/src/lib/api.metrics.test.ts` (6) — all committed in `621d5a9` + `221006b` ([red]); fixture `ui/src/lib/metrics/fixtures.ts` (READ-ONLY). Stub contracts: module doc of `crates/k8x-kube/src/metrics.rs`, doc comments of `crates/k8x-app/src/metrics.rs`, header of `ui/src/lib/metrics/usage.ts`, CS-17 doc comments in `ui/src/lib/api.ts`. **Step B (addendum)** tests: `ui/src/lib/metrics/listScope.test.ts` (7), `ui/src/lib/metrics/usePodUsageList.test.tsx` (18), `ui/src/components/PodsTable.usage.test.tsx` (13), `ui/src/components/PodsUsageTable.test.tsx` (16), `ui/src/components/inspector/InspectorView.usage.test.tsx` (21), `ui/src/App.usage.test.tsx` (6) — 81 tests committed in `ee803fe` ([red]; 76 red, 5 green anti-regression guards) + timing fix `b5ec78b` (count unchanged); Step B stub contracts: headers of `ui/src/lib/metrics/listScope.ts`, `ui/src/lib/metrics/usePodUsageList.ts`, `ui/src/components/PodsTable.tsx` (usage section), `ui/src/components/PodsUsageTable.tsx`, `ui/src/components/inspector/InspectorUsage.tsx`, `ui/src/components/inspector/InspectorView.tsx` (`loadUsage` prop + render slot).
- **Gate scope: A (approved + shipped) + B addendum (this round)** (design.md Q8, architect ruling): Gate A covered Rust `k8x-kube/src/metrics.rs` + `k8x-app/src/metrics.rs`, pure UI lib `ui/src/lib/metrics/usage.ts`, adapters `api.podUsage`/`podUsageList`, `RefreshGate` pacing, and the copy pinned by tests — APPROVED at `99bf5bc` (design-review.md), implemented (tasks.md steps 2–10, EVD-cs-17-1). This extension adds **Step B** (B42–B94 below + ui-ux.md ADDENDUM): inspector Usage section, pods-table usage columns, the `usePodUsageList` poller, and App wiring — Zone C only, no new IPC. **No Step B code before Claude's Gate B `VERDICT: APPROVED` matching the new SHA** (tasks.md step 12b, DECISIONS #28).

## 1. Goal (1–3 sentences)

After Step A, k8x can report a pod's current CPU (millicores) and memory working set (bytes) from metrics-server, joined in Rust with the pod spec's requests/limits, with separate `% of request` / `% of limit`, a source + sample-time label on every usage number, and an explained `—` (never a fake `0`) whenever usage is missing — exposed as two bounded, read-only IPC commands plus pure UI formatting/refresh helpers (proposal.md; specs/pod-usage/spec.md; UXR-30 / DECISIONS #30). The user-visible inspector section and table columns consume this contract in Step B.

## 2. Users & entry points

- Who: cluster operator / maintainer checking pod health daily (proposal.md §Why, UXR-30). No MCP/CLI entry in this change.
- Entry points (Step A):
  - IPC `resource_pod_usage(clusterId, namespace, pod) → PodUsage` — inspector payload (design.md §k8x-app; ipc-contract.md §6.3/§17).
  - IPC `resource_pod_usage_list(request: PodUsageListRequest) → PodUsageList` — table payload; request `{clusterId, namespace?, allNamespaces, labelSelector?}` (design.md; `crates/k8x-core/tests/wire_metrics.rs` `list_request_deserializes_camel_case`).
  - TS adapters `podUsage(clusterId, namespace, pod)` / `podUsageList(args)` in `ui/src/lib/api.ts` (the only Tauri-touching module — DECISIONS #14, ipc-contract.md §2); bindings `commands.resourcePodUsage` / `commands.resourcePodUsageList` (`ui/src/lib/bindings.ts` lines 155/157, regenerated at [red], must not drift — tasks.md step 5).
  - Mock mode (`VITE_K8X_MOCK` / `!isTauri()`, ipc-contract.md §8.7): fixtures in `ui/src/lib/metrics/fixtures.ts`; `kind-k8x-test` has usage, `prod-eu-west` models a cluster without metrics-server (Q9 ruling; `api.metrics.test.ts`).
- Step B entry points (addendum): the inspector **Usage** section (open a pod: `Enter` on a selected row — `resource.openInspector`, ui-shell.md §6.3), the `CPU (metrics-server)` / `MEM (metrics-server)` columns of the live pods table, and manual refresh via `r` (`workbench.refresh`, when `tableFocus`) / the `refresh-pods` button. No new IPC command, activity, or keybinding — layout and states: ui-ux.md ADDENDUM §B.1–B.4; code gated by tasks.md step 12b.

## 3. Behaviour (numbered, testable)

All 70 Step A acceptance tests map below (32 `pod_metrics.rs` + 9 `wire_metrics.rs` + 23 `usage.test.ts` + 6 `api.metrics.test.ts`); the 81 Step B tests map in B42–B94 (addendum). Test names are exact; UI tests are `describe › it`.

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

**Step B — scope & poller (addendum; `ui/src/lib/metrics/listScope.ts`, `usePodUsageList.ts`)**

B42. Given live pods watch args, when `usageListArgsOf` maps them, then `clusterId`/`allNamespaces` pass through; `namespace = watch.namespace ?? null` but always `null` when `allNamespaces` (Rust rejects both); `labelSelector` passes through, empty string → `null`; `fieldSelector`/`allowLarge` are dropped (metrics.k8s.io has no field selector; extra items are harmless — the table indexes by key). → test: `listScope.test.ts › usageListArgsOf` (4 its: `maps a namespaced watch to the same namespace`, `an all-namespaces watch never sends a namespace`, `no namespace and not all-namespaces → null (connection default)`, `passes the label selector, drops the field selector; empty selector → null`).
B43. Given usage list args, when `usageScopeKey` runs, then equal content → equal key (fresh objects), every one of the 4 fields takes part in the identity, and separators inside values cannot forge a collision (`namespace "a" + selector "b"` ≠ `namespace "a\0b" + null selector`). The poller restarts (dispose + fresh `RefreshGate`) when the key changes. → test: `listScope.test.ts › usageScopeKey` (3 its: `equal content → equal key (fresh objects)`, `every field takes part in the identity`, `is not fooled by separators inside values`).
B44. Given `args === null`, when `usePodUsageList` mounts, then no call and view = `IDLE_USAGE_VIEW`; given args, then exactly one immediate load with those args (state/index/itemCount/receivedAt/everAvailable populated); an equal-content args object on re-render does not reload (scope identity = `usageScopeKey`, not object reference). → test: `usePodUsageList.test.tsx › usePodUsageList — loading › args === null → idle: no call`, `› mount → exactly one immediate load with the scope args`, `› an equal-content args object on re-render does not reload`.
B45. Given a list result, when surfaced, then `truncated` and `itemCount = items.length` pass through, and `receivedAt` is the time the result arrived (`Date.now()` at settle, not at start). → test: `usePodUsageList.test.tsx › usePodUsageList — loading › surfaces the truncated flag`; `› usePodUsageList — results › receivedAt is the time the result arrived`.
B46. Given a mounted poller, when ticks run (`USAGE_TICK_MS` = 1000), then no second load before 15 s from the previous **start** and one per floor interval after; no automatic load while `document.visibilityState === "hidden"`, resuming on the next tick after visible; polling continues while the list is `unavailable` (Q11 ruling — an installed metrics-server lights the columns up without a reconnect). → test: `usePodUsageList.test.tsx › usePodUsageList — automatic refresh (15 s floor) › no second load before 15 s; one more once the floor has passed`, `› no automatic load while the document is hidden; resumes when visible`, `› keeps polling while the list is unavailable (Q11)`.
B47. Given a load in flight, when ticks fire, then never a second concurrent load; after it settles the next tick may load. → test: `usePodUsageList.test.tsx › usePodUsageList — automatic refresh (15 s floor) › never a second concurrent load while one is in flight`.
B48. Given a `refreshToken` change, when manual refresh runs, then it loads again but not within 1 s of the previous start (`MANUAL_REFRESH_MIN_MS`); a token change while a load is in flight is **dropped — never queued** (no follow-up after settle); manual refresh works while the document is hidden. → test: `usePodUsageList.test.tsx › usePodUsageList — manual refresh (r / Refresh) › a token change loads again, but not within 1 s of the previous start`, `› a token change while a load is in flight is dropped — never queued`, `› manual refresh works while the document is hidden`.
B49. Given an `available` result, when later results arrive, then `everAvailable` latches `true` for the scope (a later `unavailable` keeps it, index empties); a scope change resets it to `false`. → test: `usePodUsageList.test.tsx › usePodUsageList — results › everAvailable latches for the scope; a later unavailable result keeps it`; `› usePodUsageList — scope changes and teardown › everAvailable resets on a scope change`.
B50. Given `podUsageList` rejects (`IpcError`), when the result is surfaced, then `state = {state:"unavailable", reason:"error", hint: USAGE_LIST_ERROR_HINT}` (`press r to retry — check the cluster connection`), index empty, `itemCount` 0, `receivedAt` set — the error text itself is **never** shown (marker absent from the serialized state). → test: `usePodUsageList.test.tsx › usePodUsageList — results › a rejection becomes unavailable/error with the static hint — never the error text`.
B51. Given a scope change, when the new args arrive, then the old gate is disposed, the view resets, one load starts immediately with the new args, and the old scope's late result is dropped (state stays `null` until the new result). → test: `usePodUsageList.test.tsx › usePodUsageList — scope changes and teardown › a new scope resets the view, loads immediately, and drops the old scope's late result`.
B52. Given `args → null` or unmount, when teardown runs, then polling stops (gate disposed, tick cleared), the view returns to idle (`args null`), and a pending result after unmount is dropped without a console error. → test: `usePodUsageList.test.tsx › usePodUsageList — scope changes and teardown › args → null stops polling and returns to idle`, `› unmount stops polling; a pending result after unmount is dropped`.

**Step B — pods table columns (addendum; `ui/src/components/PodsTable.tsx`)**

B53. Given no `usage` prop, when `PodsTable` renders, then the columns are exactly the frozen set `Status · Name · Ready · Restarts · Node · IP · Age` and no usage cells exist (CS-05/06/08a/15 behaviour unchanged). → test: `PodsTable.usage.test.tsx › PodsTable usage columns — presence › absent \`usage\` → frozen columns only (no usage cells)`.
B54. Given `usage`, when rendered, then `CPU (metrics-server)` / `MEM (metrics-server)` sit right after `Restarts` (before `Node`); each `th` carries `title` = `Current CPU usage · source: metrics-server` / `Current memory working set · source: metrics-server`; `Namespace` stays after `Name` and `Actions` last; every row has one cell per header (cells 4/5 = `pod-cpu-<name>` / `pod-mem-<name>`). → test: `PodsTable.usage.test.tsx › PodsTable usage columns — presence › given \`usage\` → CPU / MEM columns right after Restarts, header names the source`, `› keeps the Namespace column (after Name) and the Actions column (last)`, `› every row has one cell per header (cells line up)`.
B55. Given any list/sample state, when a usage cell renders, then it is exactly `usageCell(index.get(rowKey(pod)), kind, state, elapsedMs)` — `text` as text node, `title` as attribute: available → value + tooltip with source, window and live age (`140m · metrics-server · 30s window · 17s ago` at elapsedMs 5000; memory adds `working set`); no item → `—` / `no sample for this pod`; item unavailable → `—` / `<reasonLabel> — <hint>`; `state null` → `—` / `metrics not loaded`; list unavailable → every cell `—` with the list reason (e.g. `no permission for metrics.k8s.io — grant get/list on pods.metrics.k8s.io (RBAC)`). → test: `PodsTable.usage.test.tsx › PodsTable usage columns — cells (usageCell)` (6 its: `available sample → value + tooltip with source, window and live age`, `a pod without a sample → — with 'no sample for this pod' (never 0)`, `a pod whose sample is unavailable → — with reason — hint`, `state null (not loaded yet) → — 'metrics not loaded'`, `list unavailable → every cell — with the list reason`, `matches usageCell for every row and kind`).
B56. Given a same-named pod in another namespace, when joined, then the key is `namespace/name` — the other pod has no sample (`—` / `no sample for this pod`). → test: `PodsTable.usage.test.tsx › PodsTable usage columns — cells (usageCell) › joins by namespace/name — a same-named pod in another namespace has no sample`.
B57. Given `cpuMillis = 0` with `memoryBytes = null`, when rendered, then the real zero stays a number (`0m`) and the missing figure is `—` — never `0` (DECISIONS #30). → test: `PodsTable.usage.test.tsx › PodsTable usage columns — cells (usageCell) › a real zero stays a number (0m), a missing one is —`.
B58. Given an untrusted hint (`<img src=x onerror=alert(1)>`), when rendered, then it stays inert text in the `title` attribute — no markup element is created. → test: `PodsTable.usage.test.tsx › PodsTable usage columns — cells (usageCell) › untrusted hint text stays inert (text + title only, no markup)`.

**Step B — wrapper (addendum; `ui/src/components/PodsUsageTable.tsx`)**

B59. Given the first load still pending, when rendered, then the table shows without usage columns and without a notice; `load` was called once with `usageArgs`. → test: `PodsUsageTable.test.tsx › PodsUsageTable — columns › no columns and no notice before the first result`.
B60. Given an `available` result, when rendered, then the CPU/MEM columns show values (`140m` / `176Mi`) and no notice; the tooltip age follows the time since the list arrived (`elapsedMs = max(0, Date.now() − receivedAt)`, recomputed each render — 12s → 17s after 5 s). → test: `PodsUsageTable.test.tsx › PodsUsageTable — columns › available → CPU/MEM columns with values; no notice`, `› the tooltip age follows the time since the list arrived`.
B61. Given columns already shown (`everAvailable`), when a later refresh is `unavailable`, then the columns **stay** for this scope — cells `—` with `<reasonLabel> — <hint>` in the tooltip, no notice (no flicker; Q7 latch). → test: `PodsUsageTable.test.tsx › PodsUsageTable — columns › columns stay once shown: a later unavailable refresh shows — + reason, no notice`.
B62. Given any other `PodsTable` prop (e.g. `onOpenLogs`), when wrapped, then it passes through unchanged (Actions column renders). → test: `PodsUsageTable.test.tsx › PodsUsageTable — columns › passes PodsTable props through (Actions column)`.
B63. Given the scope has **never** been `available` and the state is `unavailable`, when rendered, then both columns are hidden and one notice `pods-usage-notice` (`role="status"`) shows `<reasonLabel(reason)> — <hint>` — never two columns of `—` (Q7 ruling). → test: `PodsUsageTable.test.tsx › PodsUsageTable — no metrics-server (ruling Q7) › never available → columns hidden + one notice (reason — hint)`.
B64. Given the notice, when `pods-usage-notice-dismiss` ("Dismiss") is clicked, then it hides for the **current scope** (`usageScopeKey`), also across later polls; a new scope shows it again when still applicable (Q10 ruling). → test: `PodsUsageTable.test.tsx › PodsUsageTable — no metrics-server (ruling Q7) › Dismiss hides the notice for this scope, also across later polls`, `› a new scope shows the notice again`.
B65. Given a dismissed/hidden state, when a later poll returns `available` (metrics-server installed), then the columns appear and the notice goes away — no reconnect needed (Q11). → test: `PodsUsageTable.test.tsx › PodsUsageTable — no metrics-server (ruling Q7) › metrics-server appears later → columns appear, notice goes away`.
B66. Given the list call rejects, when rendered, then the notice shows the static copy `metrics request failed — press r to retry — check the cluster connection`; the error text never reaches the DOM (marker absent from `document.body`); columns stay hidden. → test: `PodsUsageTable.test.tsx › PodsUsageTable — no metrics-server (ruling Q7) › a rejected list call → notice with the static error copy, never the error text`.
B67. Given an untrusted notice hint, when rendered, then it is inert text (no `img` element; the raw string visible as text). → test: `PodsUsageTable.test.tsx › PodsUsageTable — no metrics-server (ruling Q7) › notice hint is inert text`.
B68. Given `truncated` with columns shown, when rendered, then `pods-usage-truncated` (`role="status"`) reads `Usage shown for <itemCount> pods only — the metrics list was truncated.`; a complete list shows no note. → test: `PodsUsageTable.test.tsx › PodsUsageTable — truncation and refresh › truncated list → a note with the item count`, `› no truncated note for a complete list`.
B69. Given a `usageRefreshToken` bump, when manual refresh runs, then one reload ≥1 s after the previous start; `usageArgs null` → no call, no columns; unmount stops polling. → test: `PodsUsageTable.test.tsx › PodsUsageTable — truncation and refresh › usageRefreshToken bump → manual reload (≥ 1 s after the previous start)`, `› usageArgs null → no call, no columns`, `› unmount stops polling`.

**Step B — inspector Usage section (addendum; `ui/src/components/inspector/InspectorUsage.tsx`, `InspectorView.tsx`)**

B70. Given the inspector opens, when describe is pending, then no usage call and no `inspector-usage` section; once the describe snapshot is shown, `loadUsage(clusterId, namespace, pod)` runs exactly once (Q12 ruling — sequential after describe, like events). → test: `InspectorView.usage.test.tsx › InspectorView usage — loading › loads usage once, only after the describe snapshot is shown`.
B71. Given describe fails or the target is unsupported, when rendered, then 0 usage calls and no section (`inspector-error` instead). → test: `InspectorView.usage.test.tsx › InspectorView usage — loading › makes no usage call when the describe fails or the target is unsupported`.
B72. Given the first usage load pending, when rendered, then `inspector-usage-loading` shows `Loading usage…` (`role="status"`) while the describe summary stays visible; the line disappears when the result arrives. → test: `InspectorView.usage.test.tsx › InspectorView usage — loading › shows a loading line until the first usage load resolves`.
B73. Given `loadUsage` rejects with an `IpcError`, when rendered, then `inspector-usage-error` (`role="alert"`) shows `⚠ <errorText(err)>` (k8s → `reason — hint`, e.g. `Forbidden — check RBAC: get pods`) plus `inspector-usage-retry` ("Retry") which reloads **usage only**; the describe stays visible (no `inspector-error`); after a successful retry the error box is gone. → test: `InspectorView.usage.test.tsx › InspectorView usage — loading › a usage error shows reason — hint with its own Retry; the describe stays visible`.
B74. Given the inspector Refresh button, when clicked, then describe AND usage reload, the previous figures stay visible meanwhile (no loading line), and the new result replaces them (available → unavailable line when the sample is gone). → test: `InspectorView.usage.test.tsx › InspectorView usage — loading › Refresh reloads describe AND usage, keeping the previous figures visible meanwhile`.
B75. Given a usage load in flight, when Refresh is pressed 5 times, then describe reloads each time (6 calls) but usage starts no second call; after it settles exactly **one** coalesced follow-up runs (2 total) — the `InspectorEvents` in-flight cap pattern (CS-H1 §5). → test: `InspectorView.usage.test.tsx › InspectorView usage — loading › Refresh while a usage load is pending starts no second call; one coalesced follow-up`.
B76. Given React StrictMode, when double-mounted, then the section settles with no stuck loading line and ≤2 loads (StrictMode-safe cleanup, CS-H1c L3 pattern). → test: `InspectorView.usage.test.tsx › InspectorView usage — loading › settles under React StrictMode (no stuck loading line)`.
B77. Given the section shown, when 120 s pass, then still exactly 1 load — **no automatic usage refresh** (S2 superseded: each load also GETs the pod via `Api::get`, ipc-contract.md §20.8 residual; the inspector is a snapshot). → test: `InspectorView.usage.test.tsx › InspectorView usage — loading › no automatic usage refresh (each load also GETs the pod)`.
B78. Given no `loadUsage` prop, when rendered, then the default `podUsage` adapter is used (App passes nothing — same pattern as `loadEvents`; fixture mode returns the pod's fixture). → test: `InspectorView.usage.test.tsx › InspectorView usage — loading › uses the fixture adapter when no loader is passed (App wiring unchanged)`.
B79. Given usage loaded, when placed, then `<section data-testid="inspector-usage" aria-label="Usage">` with `<h3>Usage</h3>` sits right after the summary grid and before the first container card. → test: `InspectorView.usage.test.tsx › InspectorView usage — content › sits right after the summary and before the first container card`.
B80. Given an available sample, when labelled, then `inspector-usage-source` = `sampleLabel(sample, Date.now() − receivedAt)` = `metrics-server · 30s window · 12s ago`; no unavailable line. → test: `InspectorView.usage.test.tsx › InspectorView usage — content › labels the source, window and sample age`.
B81. Given the fixture pod (api main + envoy native sidecar), when the CPU table renders, then `inspector-usage-cpu` (caption `CPU`) has headers `Container · Usage · Request · Limit · % req · % lim` and rows: `api` = 125m/250m/500m/50%/25%; `envoy (sidecar)` = 15m/100m/—/15%/no limit; `Pod total` = 140m/350m/—/40%/no limit. → test: `InspectorView.usage.test.tsx › InspectorView usage — content › CPU table: usage | request | limit | % req | % lim per container, sidecar labelled, pod total`.
B82. Given the same pod, when the memory table renders, then `inspector-usage-memory` (caption `Memory (working set)`): `api` = 128Mi/256Mi/512Mi/50%/25%; `envoy (sidecar)` = 48Mi/64Mi/128Mi/75%/38%; `Pod total` = 176Mi/320Mi/640Mi/55%/28%. → test: `InspectorView.usage.test.tsx › InspectorView usage — content › Memory table is the working set`.
B83. Given container rows, when ordered, then they follow wire order with the total last (`…-cpu-api`, `…-cpu-envoy`, `…-cpu-total`). → test: `InspectorView.usage.test.tsx › InspectorView usage — content › rows follow wire order, total last`.
B84. Given the sample unavailable (`noSample`), when rendered, then `inspector-usage-unavailable` (`role="status"`) = `<reasonLabel> — <hint>`, the source line reads `metrics-server · unavailable`, requests/limits still show, and every usage/% cell is `—` — never `0`. → test: `InspectorView.usage.test.tsx › InspectorView usage — content › no sample → reason — hint; requests/limits still shown; usage and % are — (never 0)`.
B85. Given a container with no request/limit (`EMPTY_FIGURES`), when rendered, then the % columns spell out `no request` / `no limit` (row `app` = —/—/—/no request/no limit; same for the total). → test: `InspectorView.usage.test.tsx › InspectorView usage — content › no request / no limit are spelled out in the % columns`.
B86. Given `truncated`, when rendered, then `inspector-usage-truncated` (`role="status"`) reads `Showing <n> containers — the pod has more; the total covers these <n> only.`; a complete list shows no note. → test: `InspectorView.usage.test.tsx › InspectorView usage — content › flags truncated container lists`, `› no truncated note when complete`.
B87. Given an available sample shown, when time passes, then the age keeps counting (`USAGE_AGE_TICK_MS` = 1000 re-render; 12s → 17s after 5 s) — every number stays labelled with a true sample time (DECISIONS #30). → test: `InspectorView.usage.test.tsx › InspectorView usage — content › the sample age keeps counting while the section is shown`.
B88. Given the Usage section, when rendered, then the CS-08a raw requests/limits block is unchanged (`inspector-req-api-cpu` = `250m`, `source: kube API` label) — spec and metrics sources are never mixed. → test: `InspectorView.usage.test.tsx › InspectorView usage — content › keeps the CS-08a raw requests/limits block (source: kube API) unchanged`.
B89. Given untrusted strings (hint `<img src=x onerror=alert(1)>`, container name `<marquee>api</marquee>`), when rendered, then they are text only — no `img`/`marquee` elements. → test: `InspectorView.usage.test.tsx › InspectorView usage — content › renders untrusted strings as text only`.

**Step B — App wiring (addendum; `ui/src/App.tsx`, exactly 3 changes — design.md §Bước B)**

B90. Given the live pods tab active, when App renders, then `PodsUsageTable` polls `podUsageList` for exactly the live subscription's scope (`usageListArgsOf(buildArgs(liveActivity, appliedAst, false))` — pinned namespace) and the columns show values. → test: `App.usage.test.tsx › App — pods usage columns (CS-17 Step B) › polls podUsageList for the live tab's pinned namespace and shows the columns`.
B91. Given filter changes, when the subscription scope changes, then usage follows: `-A` → `{namespace: null, allNamespaces: true}`; `-n checkout -l app=web` → `{namespace: "checkout", allNamespaces: false, labelSelector: "app=web"}`. → test: `App.usage.test.tsx › App — pods usage columns (CS-17 Step B) › follows the subscription scope: -A and -l`.
B92. Given a cluster without metrics-server, when the pods view renders, then columns are hidden + one notice (`metrics-server not available — <hint>`); the pods rows themselves still show. → test: `App.usage.test.tsx › App — pods usage columns (CS-17 Step B) › a cluster without metrics-server: columns hidden + one notice`.
B93. Given `r` on the grid or the `refresh-pods` button, when pressed, then `usageRefreshToken` bumps and usage reloads too (manual floor 1 s — shared `refresh` path). → test: `App.usage.test.tsx › App — pods usage columns (CS-17 Step B) › \`r\` on the grid refreshes usage too (manual floor 1 s)`, `› the Refresh button refreshes usage too`.
B94. Given `Enter` on a selected pod, when the inspector opens, then its Usage section loads `podUsage` for that pod via the default loader (App passes none) and the total row renders. → test: `App.usage.test.tsx › App — inspector usage (CS-17 Step B) › Enter opens the inspector, whose Usage section loads podUsage for that pod`.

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

**Step B flows (addendum — layout/interaction detail: ui-ux.md ADDENDUM §B.1/§B.5):**

Pods table polling (`PodsUsageTable` + `usePodUsageList`):

1. App `renderPodsView` mounts `PodsUsageTable` only while the live pods tab is the active tab of its zone; otherwise `usageArgs = null` → idle, no call (B44/B69/B90).
2. `usageListArgsOf(buildArgs(liveActivity, appliedAst, false))` derives the scope from the live subscription (B42/B91); one immediate load per scope (B44).
3. A 1 s tick (`USAGE_TICK_MS`) calls `gate.tryStart(false)` — a new load at most every 15 s from the previous start, only while `document.visibilityState !== "hidden"` (B46); polling continues while unavailable (Q11 — B46/B65).
4. `r` / `refresh-pods` bumps `usageRefreshToken` → `tryStart(true)`: 1 s floor, in-flight → dropped (never queued), works while hidden (B48/B93).
5. Result → view `{state, index, receivedAt, truncated, itemCount, everAvailable}` (B45/B49); `PodsTable.usage` is passed **only when `everAvailable`** (Q7 — B60/B61/B63); cells render via `usageCell` (B55). Rejection → static `unavailable/error` view (B50) → notice (B66).
6. Scope change → dispose old gate, reset view, immediate load, drop late results (B51); unmount / disconnect / `args null` → dispose, nothing runs afterwards (B52). No Rust task exists (ipc-contract.md §17.1).

Inspector (`InspectorUsage` inside `InspectorView`):

1. `Enter` on a pod row → inspector activity → describe loads (CS-08a). Describe pending / failed / unsupported target → 0 usage calls (B70/B71 — Q12).
2. Describe snapshot shown → `InspectorUsage` mounts → `loadUsage(clusterId, namespace, pod)` once (default `podUsage` — B78); `Loading usage…` on the first load only (B72).
3. Result → source line + CPU / Memory (working set) tables (+ unavailable line / truncated note), or error frame + Retry (B73/B80–B86). The sample age ticks every 1 s while an available sample is shown (B87).
4. Inspector Refresh (`loadTick`) → reloads describe + events + usage; in-flight cap + exactly one coalesced follow-up; previous figures stay visible (B74/B75). Retry reloads usage only (B73). **No automatic refresh** (B77 — S2).
5. Unmount / target change → late results dropped; StrictMode-safe (B76).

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

**Step B rendering states (addendum — ASCII wireframes: ui-ux.md ADDENDUM §B.2):**

| State | Trigger | What user sees | Behaviour |
|---|---|---|---|
| table: loading | first result pending (`state null`, `everAvailable false`) | frozen columns, no usage cells, no notice | B59 |
| table: available | list `available` (latched `everAvailable`) | CPU/MEM columns after Restarts; values + source/window/age tooltips | B54/B55/B60 |
| table: never available | `!everAvailable && state unavailable` | columns hidden + `pods-usage-notice` `<reasonLabel> — <hint>` + Dismiss | B63/B64 |
| table: notice dismissed | Dismiss clicked for this scope | no notice; polling continues; new scope → notice again if applicable | B64 |
| table: later unavailable | `everAvailable` + unavailable refresh | columns stay; cells `—` + reason tooltip; no notice | B61 |
| table: per-pod missing | no item / item sample unavailable (incl. `stale`) | `—` + `no sample for this pod` / `<reasonLabel> — <hint>` | B55 |
| table: truncated | columns shown + `truncated` | `pods-usage-truncated` note with itemCount | B68 |
| table: list rejected | `podUsageList` rejects (`IpcError`) | notice `metrics request failed — press r to retry — check the cluster connection`; never the error text | B50/B66 |
| inspector: loading | first usage load pending | `Loading usage…` (role=status); describe stays visible | B72 |
| inspector: available | sample `available` | Usage section: source line + 2 tables, `(sidecar)` label, `Pod total` | B79–B83 |
| inspector: unavailable | sample unavailable (any reason, incl. `stale`) | `<reasonLabel> — <hint>` line; spec numbers kept; usage/% `—` | B84 |
| inspector: truncated | `usage.truncated` | `Showing <n> containers — the pod has more; the total covers these <n> only.` | B86 |
| inspector: error | `loadUsage` rejects (`IpcError`) | `⚠ <errorText(err)>` (role=alert) + Retry; describe stays visible | B73 |
| inspector: reloading | Refresh while figures shown | previous figures stay; no loading line | B74 |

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

**Step B copy (addendum — frozen in design.md §Bước B + the stub headers; pinned by the 81 tests):**

- List notice (`pods-usage-notice`, `role="status"`): `<reasonLabel(reason)> — <hint>`; on a rejected call the reason is `error` → `metrics request failed — press r to retry — check the cluster connection` (`USAGE_LIST_ERROR_HINT`, `usePodUsageList.ts`). The `IpcError` text of `podUsageList` is **never** rendered (B50/B66; tasks.md §FORBIDDEN Bước B).
- List truncation note (`pods-usage-truncated`, `role="status"`): `Usage shown for <itemCount> pods only — the metrics list was truncated.` (B68). Dismiss button label: `Dismiss` (B64).
- Inspector loading: `Loading usage…` (`role="status"`, first load only — B72). Error frame: `⚠ <errorText(err)>` (`role="alert"`) + `Retry` (B73). `errorText` (InspectorView.tsx, CS-08a pattern): `k8s` → `reason — hint` (static tokens from `map_kube_error`; empty hint → reason alone); other kinds → `message` verbatim (k8x's own static messages, e.g. `cluster <id> is not connected`); unrecognised → `Unexpected error`. Metrics failures never reject (they arrive as `sample unavailable`), so this frame can only carry k8x-generated text — never a server body.
- Inspector unavailable line (`inspector-usage-unavailable`, `role="status"`): `<reasonLabel> — <hint>`; source line `metrics-server · unavailable` (B84). Truncation note (`inspector-usage-truncated`, `role="status"`): `Showing <n> containers — the pod has more; the total covers these <n> only.` (B86).
- Table headers: `CPU (metrics-server)` / `MEM (metrics-server)`; header `title`s: `Current CPU usage · source: metrics-server` / `Current memory working set · source: metrics-server`; inspector table captions: `CPU` / `Memory (working set)`; column headers `Container · Usage · Request · Limit · % req · % lim`; row labels `<name>` / `<name> (sidecar)` / `Pod total` (B54/B81–B83).
- Missing numbers keep the Gate A copy: `—`, `no request`, `no limit`, `metrics not loaded`, `no sample for this pod` — never `0` (B57/B85).

## 7. Security & privacy notes

From design.md §Threat model (Zone B) and tasks.md §Constraints:

- **Untrusted IPC args**: DNS-1123 label (namespace) / subdomain (pod) + selector rules validated **before any request** (0-request tests B16/B20/B26); clusterId ≤253 chars; `labelSelector` ≤4096 bytes, no control chars; validation echo ≤64 chars escaped; `notFound` never auto-connects.
- **Untrusted bodies**: metrics read only via `kube::core::Request` + `Client::request_stream` + `take(cap+1)` (256 KiB single / 8 MiB list) + `k8s_openapi::serde_json` — never `Api::get`/`Client::request` for metrics (kube logs raw bodies at `warn` on decode errors). Caps: ≤2000 items, ≤64 rows/pod, quantity ≤64 bytes; integer-only overflow-safe arithmetic (`None`, never panic); container names filtered DNS-1123; unknown sample containers ignored; another pod's sample → `invalidResponse`.
- **Error bodies**: classification uses only `code`/`reason`/`details.group`; hints static; MARKER tests prove no server text crosses IPC. Residual kube-internal logging (`handle_api_errors` reads error bodies uncapped, logs at `debug`; `Api::get` on the pod path logs at `warn` on decode error) is a **recorded follow-up** (Q5 ruling) — metrics must use the capped path as designed.
- **Clock skew**: `ageSecs = max(0, now − ts)`; >300 s → `stale`, numbers hidden (B11).
- **Polling**: no Rust task/event/state; `RefreshGate` floor 15 s auto / 1 s manual, ≤1 in flight, `dispose` on unmount/disconnect; each request ≤10 s (B38).
- Read-only GET only; no secrets/tokens over IPC; no kubeconfig writes (DECISIONS #29); no shell-out; no new dependencies (`k8s_openapi::serde_json` re-export, existing `futures`); never log pod/namespace names, bodies, or quantities (tasks.md §Constraints).
- Mock fixtures are synthetic, no real cluster data, no network in mock mode (fixtures.ts header; ipc-contract.md §8.7).

**Step B (Zone C — design.md §Threat model Bước B):**

- **Polling amplification**: `RefreshGate` 15 s auto / 1 s manual, ≤1 in flight, manual-while-in-flight dropped; auto only while the wrapper is mounted (live pods tab active) **and** the document is visible; dispose on unmount / scope change / `args null`; late results dropped (B46–B52).
- **Inspector `GET pod` amplification**: no auto-refresh (S2 — B77); Refresh coalesces to 1 call + 1 follow-up (B75). Residual: the pod GET inside `pod_usage` still goes through `Api::get` (ipc-contract.md §20.8) — recorded follow-up; Step B does not increase its frequency.
- **DOM**: text nodes + `title` attributes only; `dangerouslySetInnerHTML` forbidden (ESLint); inert-hint tests B58/B67/B89; list rejection → static hint, the marker never renders (B50/B66).
- **Step A security findings are closed on the integration base before Step B** (design.md §Bước B, checked against `9d03055`): M1 → CS-H1c-1 (`Client::send` + 64 KiB error-body cap); M2 → CS-H1a (bounded `SeqAccess` + `IgnoredAny`, `MAX_LIST_SAMPLE_CONTAINERS`); L1/L2/L3 → CS-H1a (`response_hardening.rs`); L4 → `Number.isFinite` in `usage.ts`; L5 → `escaped_preview`; L6 → CS-H1 slow-loris test.
- **Missing numbers**: `null` → `—` / `no request` / `no limit`; a real `0` stays `0m` (B57/B85; DECISIONS #30).

## 8. Out of scope

Implementer must not build these in Step A (tasks.md §Allowed/§FORBIDDEN; design.md):

- **Step B UI**: inspector Usage section, optional CPU/MEM table columns, `App.tsx` wiring — gate B addendum after CS-08a merges (Q8 ruling). No Step A file touches CS-08a/CS-06b-1 files.
- **Prometheus** history/throttling — P2; `k8x-metrics` crate stays reserved for it (Q4 ruling; DECISIONS #30).
- **request/limit in table-cell tooltips** — follow-up (Q3 ruling); CS-17 tooltip = usage · source · window · sample age.
- **Shared capped GET helper / kube tracing filter** for the residual body-logging risk — separate follow-up (Q5 ruling).
- No CLI commands, no events, no long-lived Rust tasks, no settings, no capability/Zone A changes, no new dependencies, no write verbs, no `dangerouslySetInnerHTML`.

**Step B (addendum — tasks.md §Allowed/§FORBIDDEN Bước B; design.md §Superseded):** the implementer must not build:

- **Sort by usage** (S3): `ui/src/lib/filter/**` is READ-ONLY — CS-06b-1 sort is a whitelist of `kubectl get` JSONPaths over `PodRow` fields; usage has no such path (only `kubectl top --sort-by`), and adding one would break "Copy as kubectl". Header-click sort = CS-06b-2 follow-up.
- **User column show/hide or resize** (S1): the CS-06b-1 column mechanism does not exist (it only filters by column; resize/hide = CS-06b-2, ui-shell.md §15.6). Visibility here is solely the `usage` prop + the Q7 `everAvailable` rule.
- **Inspector auto-refresh** (S2) — the inspector is a snapshot: load on mount + shared Refresh only.
- **request/limit in table-cell tooltips** (Q3 — follow-up); **Prometheus** history/throttling (P2).
- New IPC commands/bindings, new dependencies, any Rust change, Zone A, `ui/src/index.css`, `InspectorEvents.tsx`, or any file outside tasks.md §Allowed files Bước B; App gets **exactly** the 3 frozen changes (import; `usageRefreshToken` state + bump in `refresh`; `PodsTable` → `PodsUsageTable` in `renderPodsView`).
- Rendering the `IpcError` text of `podUsageList` (static hint only).

## 9. Spec conflicts / open questions

**No unresolved conflicts.** proposal.md, design.md (frozen interfaces), specs/pod-usage/spec.md and all 70 Step A + 81 Step B committed acceptance tests agree; every B-item above maps to a test or an evidence ID. The questions Q1–Q9 listed as open in design.md §"Câu hỏi mở cho architect" are **resolved by architect ruling (Claude, 2026-11-12 review round)** — recorded here for traceability, not blockers:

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

**Step B rulings (addendum — Claude; design.md §Bước B freeze `f2eb0c4` + Gate B review round; decided, recorded for traceability, not blockers):**

- **Q7 (instantiated)** — columns hidden + one notice until the scope has **ever** been `available` (`everAvailable` latch); once shown, columns stay for the scope (cells `—` + reason in the tooltip, no flicker). B60/B61/B63.
- **Q10** — notice Dismiss is **per scope** (`usageScopeKey`); a new scope shows the notice again when still applicable. B64.
- **Q11** — keep polling every 15 s while the list is `unavailable` (only while the table is shown + document visible); installing metrics-server lights the columns up without a reconnect. B46/B65.
- **Q12** — the inspector loads usage **after** describe (sequential, like events); describe error / unsupported target → 0 usage calls. B70/B71.
- **S1–S4 superseded items accepted**: S1 no column hiding via CS-06b-1 (mechanism does not exist) → `usage` prop + Q7 rule, user toggle = CS-06b-2; S2 no inspector auto-refresh; S3 no sort by usage; S4 file names `InspectorUsage.tsx`, `PodsUsageTable.tsx`, `lib/metrics/{listScope,usePodUsageList}.ts`; no `index.css` change.
- **Q3** — request/limit in table tooltips stays a follow-up (CS-17 tooltip = usage · source · window · sample age).
- **Evidence** — GUI EVD-cs-17-2/3 **deferred** (DECISIONS #32: waived until the first demo); Step B evidence = automated logs **EVD-cs-17-2** (`pnpm -C ui exec vitest run` — the 81 new tests + all existing, `just ui-check`, `BASE_REF=<integration> just guard` with zoneA=0 / test-integrity OK) — design.md §Evidence plan, tasks.md step 14.
- **No unresolved Step B conflicts**: design.md §Bước B frozen interfaces, the stub headers and all 81 Step B tests agree; the Gate A mock-mode simplifications above are unchanged.
