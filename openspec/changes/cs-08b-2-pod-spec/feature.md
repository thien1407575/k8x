# cs-08b-2-pod-spec — Feature description

- Surfaces: UI (pod Inspector) + one new read-only IPC command. No CLI command, no new MCP tool, no capability/permission change (proposal.md §What Changes / §Impact; design.md §Sự thật đã kiểm 6; tasks.md §Allowed files).
- Depends on (stacked on `ai/cc/p1-integration` @ `26c8a77`, design.md header): CS-08a (describe snapshot + `validate_describe_args`), CS-08b-1 (Events section + section lifecycle), CS-17 (Usage section), CS-H1/H1c (`fetch_capped`, sanitize policy, in-flight cap, StrictMode reset), CS-06b-1 (`copyText`).
- Source of truth: `proposal.md`, `design.md` (frozen interfaces — immutable), `tasks.md`, `specs/inspector/spec.md`; acceptance tests (READ-ONLY, committed at `1cf5fa3`):
  - R1 = `crates/k8x-kube/tests/pod_spec.rs` (31 tests)
  - R2 = `crates/k8x-kube/tests/pod_spec_amplification.rs` (8 tests)
  - R3 = `crates/k8x-core/tests/wire_pod_spec.rs` (1 test)
  - U1 = `ui/src/lib/inspect/podSpec.test.ts` (11 tests)
  - U2 = `ui/src/lib/api.podSpec.test.ts` (5 tests)
  - U3 = `ui/src/components/inspector/InspectorView.podSpec.test.tsx` (18 tests)
  - U4 = `ui/src/components/inspector/InspectorPodSpec.loading.test.tsx` (6 tests = 3 × StrictMode off/on)

## 1. Goal

After CS-08a (status, requests/limits/QoS/OOMKilled, env) and CS-08b-1 (Events), the pod Inspector gains the third part operators look for in `kubectl describe pod`: **Volumes** (which Secret/ConfigMap/PVC/hostPath a pod mounts), per-container **Mounts**, **Liveness/Readiness/Startup probes** (why a pod restarts / is not Ready), and **Tolerations / Node-Selectors / affinity summary** (why a pod is Pending or landed on a node) — plus a **Copy name** button (UXR-16). All of it read-only, bounded, and stripped of secret material (proposal.md §Why; specs/inspector/spec.md).

## 2. Users & entry points

- Who: cluster operator / developer using the desktop UI. AI agents: no new agent surface in this change (no MCP tool, no registry command added — proposal.md §What Changes; ui-shell.md §23 "không đổi enum kind, không đổi `shellStore`").
- Entry points (all existing, unchanged):
  - Pods table row → `Enter` (`resource.openInspector`) or `d` (`resource.describe`) → `inspector` activity in the right zone (ui-shell.md §16.2–3).
  - `Ctrl/Cmd+P` object hit → `Enter` on a pod (ui-shell.md §22.1), or pasted `pod/<name>` path (§22.3).
  - Inside the inspector: the **Pod spec** section loads automatically once the describe snapshot is shown; the shared **Refresh** button reloads it; a section-local **Retry** appears on section error; **Copy name** sits in the content header (design.md §InspectorPodSpec / §InspectorView; ui-shell.md §23).
- IPC: `resource_describe_pod_spec(clusterId, namespace, pod) → PodSpecDescribe` — request/response only, no task/event/state (design.md §Rust — inspect.rs; ipc-contract.md §24.1). `resource_describe_pod` (CS-08a) is **not** modified (frozen by READ-ONLY tests, design.md §Sự thật 1).

## 3. Behaviour

Every acceptance test maps to at least one B-item; every B-item maps to a test or an evidence item. Test aliases R1–R3/U1–U4 above; `it(...)` names quoted verbatim from the committed files.

**Section lifecycle**

- B1. Given an inspector tab, when it mounts, then the pod spec is requested exactly once and only after the first describe snapshot is shown; if the describe fails or the target is not `pod/<name>`, no pod-spec call is made and no section renders. → U3 "loads the pod spec once, only after the describe snapshot is shown", "makes no pod-spec call when the describe fails or the target is unsupported"; U4 "the first load is shown (no stuck 'Loading pod spec…')" (both StrictMode modes).
- B2. While the first pod-spec load is pending, the section shows `Loading pod spec…` (`inspector-podspec-loading`); on any later reload the previous content stays visible (no loading line). → U3 "shows a loading line until the first load resolves"; U4 "Refresh after the load settled reloads immediately" (×2).
- B3. When the inspector Refresh fires, then describe + usage + events + pod spec all reload, previous content stays visible meanwhile, and at most one pod-spec request is in flight — a Refresh while pending coalesces into one follow-up load. → U3 "Refresh reloads describe AND pod spec, keeping the previous content visible meanwhile"; U4 "in-flight cap: Refresh while pending coalesces into one follow-up" (×2); design.md Q5 (accepted default), CS-H1 §5 / CS-H1c L3.

**Content (kubectl describe vocabulary; exact strings frozen in `ui/src/lib/inspect/podSpec.ts` header + U1/U3)**

- B4. The section is `<section data-testid="inspector-podspec" aria-label="Pod spec">` with exactly one heading `Pod spec`; volumes render in wire order as `⟨name⟩: ⟨volumeSourceText⟩`. → U3 "section root, single heading, volumes in wire order".
- B5. Volume sources show type + reference **names only**, for every variant (secret, configMap, projected, pvc, emptyDir, hostPath, downwardAPI, csi, ephemeral, nfs, the 20 static `OTHER_VOLUME_SOURCES` kinds, unknown), picked in the fixed precedence order of design.md §Frozen interfaces. → R1 `secret_and_configmap_volumes_are_names_only`, `every_volume_source_variant`, `volume_source_precedence_is_fixed`; U1 "renders every source kind (names/types only)".
- B6. A projected volume lists its sources; a service account token shows type + expiry only (`service account token (expires 3607s)`), never audience/path; projected sources are capped at 16. → R1 `projected_service_account_token_is_type_only`; R2 `projected_sources_are_capped_while_decoding`; U1 "projected lists its sources; the service account token shows type + expiry only"; specs/inspector/spec.md scenario "Projected service account token".
- B7. A CSI volume shows only driver name, read-only flag and node-publish Secret **name** — never `volumeAttributes`. → R1 `csi_volume_never_returns_volume_attributes`; specs/inspector/spec.md scenario "CSI secrets volume".
- B8. A hostPath volume is flagged with `⚠` (aria-hidden) + the `hostPath …` text + warn tone — never colour alone (D3); other volumes get no flag. → U3 "hostPath volumes are flagged with icon + text (never colour alone); others are not"; U1 "isHostPathVolume flags only hostPath".
- B9. Per container (wire order main → init → ephemeral), only containers with mounts or a probe are listed, labelled `name` / `name (init)` / `name (ephemeral)`; mounts render `⟨mountPath⟩ from ⟨name⟩ (ro|rw[, subPath ⟨subPath⟩])`, capped at 64/container; `subPath` falls back to `subPathExpr` when absent (stub contract: `crates/k8x-kube/src/pod_spec.rs` module doc + `VolumeMountInfo.sub_path`). → R1 `mounts_per_container_main_init_ephemeral` (pins the `subPathExpr` fallback); R2 `mounts_are_capped_while_decoding`; U1 "kubectl style: path from volume (ro|rw[, subPath])"; U3 "per container: mounts and probes; init containers are labelled", "containers with neither mounts nor probes are not listed".
- B10. Liveness/Readiness/Startup probes render `Liveness: `/`Readiness: `/`Startup: ` + handler text + ` delay=Ns timeout=Ns period=Ns #success=N #failure=N` (kubectl timing; absent → k8s defaults 0/1/10/1/3, negative → 0). Probes exist for main and init containers; ephemeral containers always have none. Handlers: `exec (…)`, `http-get scheme://host:port/path (headers: names)`, `tcp-socket host:port`, `grpc :port[ service=…]`, `unknown handler`. → R1 `tcp_grpc_unknown_handlers_and_timing`, `init_containers_report_probes`, `mounts_per_container_main_init_ephemeral` (ephemeral probes `None` — design.md deviation 5); U1 "handler text per type", "probeText appends kubectl timing"; U3 probe lines in "per container: mounts and probes; init containers are labelled".
- B11. An exec probe shows only the basename of `argv[0]`, and only when it matches `[A-Za-z0-9._+-]{1,64}` (else nothing); no other argv element is ever decoded or shown, no argc. → R1 `exec_probe_shows_only_the_argv0_basename`; R2 `exec_argv_is_not_collected`; design.md deviation 3 (accepted); specs/inspector/spec.md scenario "Probe with a bearer token".
- B12. An httpGet probe path is cut at the first `?` or `#` on the raw string (absent → `/`); header **names only** (values never decoded, ≤ 16); `host` is userinfo-masked. → R1 `http_get_probe_drops_query_fragment_and_header_values`; R2 `probe_headers_are_capped_while_decoding`; design.md deviation 4 (accepted).
- B13. Tolerations render in spec order, kubectl style (`key=value:Effect op=Exists for 300s`), capped at 64. → R1 `tolerations_in_spec_order`; R2 `tolerations_are_capped_while_decoding`; U1 "tolerationText follows kubectl"; U3 "tolerations, node selector and affinity".
- B14. nodeSelector renders `key=value`, sorted by key, keeping the 32 smallest keys when over cap; values are **not** redacted (scheduling labels — kubectl shows them). → R1 `node_selector_sorted_by_key`; R2 `node_selector_is_capped_while_decoding` (100k keys in descending order); U1 "nodeSelectorText = key=value"; U3 "tolerations, node selector and affinity"; design.md deviation 6 / Q3 (accepted).
- B15. Affinity is a counts-only summary (`Affinity: node affinity: 1 required, 0 preferred · pod anti-affinity: 0 required, 1 preferred`), non-zero groups only, each count saturated at 64; term contents are never decoded. → R1 `affinity_is_counts_only`; R2 `affinity_terms_are_only_counted`; U1 "affinityText lists non-zero groups only"; U3 "tolerations, node selector and affinity"; design.md deviation 9 / Q2 (accepted).
- B16. A pod with no volumes, mounts, probes, tolerations, nodeSelector or affinity shows exactly `No volumes, probes or scheduling constraints.` and no lists; a missing `spec` decodes to the same empty payload (not truncated). → R1 `empty_spec_is_empty_not_truncated`, `missing_spec_is_an_empty_payload`; U1 "false only when there is nothing to show"; U3 "empty spec shows the empty line (and no lists)".
- B17. When any cap dropped entries (`truncated`), the section shows `Pod spec truncated — some entries were cut to fit the inspector bounds.`; complete payloads show no note. → R1 `list_caps_keep_the_head_and_set_truncated`; U3 "flags truncated payloads only when truncated", "no truncated note when complete".

**Bounds, sanitization, secrets (Rust)**

- B18. Decoding is narrow and bounded: a valid body < 4 MiB with ~100k elements in any list (volumes, mounts, tolerations, nodeSelector, exec argv, headers, affinity terms, projected sources) decodes with peak memory < 1 MiB, correct caps and `truncated` — caps apply **during** deserialization, not after. All frozen constants hold (10 s timeout, 4 MiB body, list/byte caps). → R2 all 8 tests (`volumes_are_capped_while_decoding`, `mounts_are_capped_while_decoding`, `tolerations_are_capped_while_decoding`, `node_selector_is_capped_while_decoding`, `exec_argv_is_not_collected`, `probe_headers_are_capped_while_decoding`, `affinity_terms_are_only_counted`, `projected_sources_are_capped_while_decoding`); R1 `frozen_constants`, `list_caps_keep_the_head_and_set_truncated`.
- B19. Every displayed string is sanitized (control/bidi/zero-width → U+FFFD) and byte-capped with a visible truncation marker in Rust, then sanitized again through `displayText` in the UI and rendered as text nodes only — markup like `<img …>`/`<marquee>` appears as literal text, never as DOM. → R1 `untrusted_strings_are_sanitized_and_capped`; U1 "sanitizes cluster strings again (control/bidi → U+FFFD)"; U3 "renders untrusted strings as sanitized text only".
- B20. Secret material never enters the payload: env values, `command`/`args`, exec argv beyond the allowed basename, header values, path query/fragment, `csi.volumeAttributes`, `flexVolume.options`/`secretRef`, SA token audience, gitRepo userinfo, azureFile secretName, imagePullSecrets, annotations/last-applied, managedFields are not declared in the decode structs and never become strings; unread fields are skipped even when huge or wrongly typed. → R1 `poison_pod_never_leaks_secret_material`, `huge_unread_fields_are_skipped`, `secret_and_configmap_volumes_are_names_only`; specs/inspector/spec.md requirement "Pod spec details never expose secret material"; design.md §Threat model.

**Request path & errors (Rust)**

- B21. Namespace (DNS-1123 label) and pod (DNS-1123 subdomain) are validated before any request — invalid names produce a validation error naming the field and **zero** requests; a valid call sends exactly one `GET /api/v1/namespaces/<ns>/pods/<pod>` (no query, no subresource) through the capped read path and reduces the body. → R1 `invalid_names_make_zero_requests`, `gets_the_pod_once_and_reduces_it`; specs/inspector/spec.md scenario "Invalid name".
- B22. Errors are static, never echo the server body: 403 → `Forbidden` with an RBAC hint naming `get`/`pods`/namespace; 404 → `NotFound`; undecodable body / wrong kind / wrong read-field type → `invalid pod response`; body > 4 MiB → `response too large` (a body exactly at the cap is accepted); a server hung before headers or stalled mid-body → `timeout` (one 10 s timeout covers send + body read). → R1 `forbidden_maps_to_rbac_hint_without_body`, `not_found_maps_without_body`, `undecodable_body_is_a_static_error`, `undecodable_bodies_are_static_errors`, `oversized_body_is_rejected_without_echo`, `body_exactly_at_cap_is_accepted`, `hung_server_times_out`, `stalled_body_times_out`; specs/inspector/spec.md scenarios "Oversized or hung response", "Forbidden".
**Section error & copy-name (UI)**

- B23. When the describe succeeds but the pod-spec read fails, the describe stays visible and the section shows its own error frame (`role="alert"`, `reason — hint` via `errorText`) with a **Retry** that reloads only the pod spec. → U3 "an error shows reason — hint with its own Retry; the describe stays visible"; specs/inspector/spec.md scenario "Pod spec cannot be read".
- B24. The content header offers a real `<button>` `Copy name`; clicking copies the pod name parsed from `activity.target` (`podOfInspectorTarget`) — never the cluster-provided `data.name` — and then shows `Copied` or `Copy failed` in `inspector-copy-status` (`role="status"`); no status exists before the first click; a clipboard rejection never throws. → U3 "copies the pod name from the activity target and reports success", "reports a failed clipboard write without throwing", "no copy status before the first click"; specs/inspector/spec.md scenario "Copy name"; design.md deviation 8 (accepted).

**Adapter & command**

- B25. `describePodSpec` in Tauri mode calls `commands.resourceDescribePodSpec(clusterId, namespace, pod)` and rejects with the `IpcError` unchanged; in mock mode it resolves a deep copy of `MOCK_POD_SPEC[pod]` (`Object.hasOwn`), else a fresh deep copy of `EMPTY_POD_SPEC` for other `MOCK_PODS` pods, else rejects a k8s 404 like `describePod` (prototype keys rejected) — no network. `InspectorView` defaults `loadPodSpec = describePodSpec` and `copyName = copyText`, so `App.tsx` is unchanged. → U2 all 5 tests ("resolves a deep copy of the fixture", "resolves an empty spec (fresh copy) for other fixture pods", "rejects unknown pods (and prototype keys) with a k8s 404", "calls resource_describe_pod_spec and returns its data", "rejects with the IpcError unchanged"); U3 "uses the fixture adapter when no loader is passed (App wiring unchanged)".
- B26. The wire shape is stable: camelCase fields, internally-tagged enums (`type`), full JSON shape pinned; `bindings.ts` regenerated without drift. → R3 `pod_spec_describe_wire_shape`; R1 `frozen_constants`; design.md §Sự thật 5; tasks.md step 4 (BINDINGS-NO-DRIFT).
- B27. On a kind cluster, the CoreDNS pod round-trips end-to-end (configMap volume, projected SA token, httpGet liveness/readiness, tolerations). → R1 `e2e_pod_spec_of_coredns` (runs with `K8X_E2E`); manual: EVD-cs-08b-2-3 (`just it "-E 'binary(pod_spec)'"`).
- B28. The command body mirrors `resource_describe_pod`: `validate_describe_args` → clone `Arc<ClusterConnection>` and release the lock (`NotFound` when not connected, no auto-connect) → `describe_pod_spec(.., POD_SPEC_TIMEOUT)` → `IpcError::from`; no task/event/state. `k8x-app` has no test targets (tauri#14580) → manual: EVD-cs-08b-2-3 (gate logs) + code review + security-reviewer (tasks.md steps 3, 9; design.md §Test strategy).

Coverage: 80 acceptance tests (R1 31 + R2 8 + R3 1 + U1 11 + U2 5 + U3 18 + U4 6) — all mapped above; the only test-less behaviour is B28 (command body), covered by EVD-cs-08b-2-3 + review per design.md §Test strategy.

## 4. Flows

Main flow (design.md Q5 accepted default; ui-shell.md §23.1):
1. User opens a pod inspector (Enter/`d` on a pods row, Ctrl+P object hit, or pasted `pod/<name>`).
2. `InspectorView` loads the describe snapshot (CS-08a, unchanged). While pending: skeleton; no Pod spec section, no pod-spec call (B1).
3. Describe renders → `InspectorPodSpec` mounts and issues one `loadPodSpec` call; Usage and Events load in parallel, each section independent with ≤ 1 request in flight (B1, B3).
4. Pod spec resolves → volumes / per-container mounts+probes / tolerations / nodeSelector / affinity render (B4–B17); or the empty line (B16); plus the truncated note when applicable (B17).

Alternative flows:
- Refresh: reload is triggered only by the inspector's own buttons — the shared `⟳ Refresh` (`inspector-refresh`) bumps `InspectorView`'s internal `loadTick` → describe + usage + events + pod spec reload; previous content stays visible; a pod-spec Refresh while pending coalesces into one follow-up (B2, B3). The section-local Retry reloads only the pod spec (B23). `r` refreshes the **pods table** only (App.tsx `onViewKeyDown` → `refresh`; ui-shell.md §16.1/§20.3) — it never bumps `loadTick` or reloads the inspector.
- Section error: describe visible + section error frame with Retry; Retry reloads only the pod spec (B23). Describe-level errors keep CS-08a behaviour (whole-view error frame, no pod-spec call — B1).
- Copy name: click → `copyName(podOfInspectorTarget(target))` → `Copied` / `Copy failed` status (B24).
- Cancel/close: there is no user-facing cancel; unmount or a superseded load discards late results (no state update after unmount — `InspectorPodSpec.tsx` header contract, U4 both StrictMode modes); the request itself is bounded by the 10 s timeout (B22).
- Context switch: the inspector tab is a data kind pinned to its cluster — switching the window context marks it `stale` and does not re-call describe or pod spec (ui-shell.md §3/§7/§16.3; inherited, unchanged).

## 5. States & data

| State | Trigger | What user sees | Exit code / IPC error |
|---|---|---|---|
| describe loading | inspector mount, first describe pending | CS-08a skeleton; **no** Pod spec section, no call (B1) | — |
| pod spec loading | first pod-spec load pending, describe shown | `Loading pod spec…` line inside the section (B2) | — |
| ok | payload with details | volumes, per-container mounts/probes, tolerations, nodeSelector, affinity — kubectl wording (B4–B15) | — |
| empty | `!hasPodSpecDetails` | `No volumes, probes or scheduling constraints.` (B16) | — |
| truncated | any cap dropped entries | content + `Pod spec truncated — some entries were cut to fit the inspector bounds.` (B17) | — |
| reloading | Refresh after settled | previous content stays visible; Refresh button `⟳ Refreshing…` disabled (B2/B3; CS-08a header) | — |
| error: forbidden | apiserver 403 | section frame `Forbidden — check RBAC: …` + Retry; describe stays (B22/B23) | `k8s { code: 403, reason: "Forbidden", hint }` |
| error: not found | apiserver 404 / pod gone | section frame `NotFound — verify the name and namespace …` + Retry | `k8s { code: 404, reason: "NotFound", hint }` |
| error: timeout | server hung / stalled > 10 s | section frame `timeout — <static hint>` + Retry | `k8s { Unknown, reason: "timeout" }` |
| error: too large | body > 4 MiB | section frame `response too large — <static hint>` + Retry | `k8s { Unknown, reason: "response too large" }` |
| error: invalid response | undecodable / wrong kind / wrong read-field type | section frame `invalid pod response — <static hint>` + Retry | `k8s { Unknown, reason: "invalid pod response" }` |
| error: invalid input | bad namespace/pod at the boundary | section frame with the validation `message` + Retry (names validated before any request, B21) | `invalid { message }` starting `namespace`/`pod` |
| error: cluster not connected | no live connection for `clusterId` | section frame with `message` + Retry (no auto-connect) | `notFound { message }` |
| stale / disconnected | window context switched | tab marked stale per ui-shell.md §3/§7; no re-call (inherited) | — |

## 6. Errors & messages

UI frame text = `errorText` (frozen, `InspectorView.tsx`): `k8s` → `reason — hint`; every other kind → `message` verbatim; unrecognised → `Unexpected error`. Section strings (frozen, design.md §InspectorPodSpec): `Loading pod spec…`, `No volumes, probes or scheduling constraints.`, `Pod spec truncated — some entries were cut to fit the inspector bounds.`, `Retry`, `Copy name`, `Copied`, `Copy failed`.

Exact Rust wording (sources: `crates/k8x-kube/src/error.rs` `map_kube_error`, `crates/k8x-app/src/inspect.rs` `validate_describe_args`, `crates/k8x-kube/src/pod_spec.rs` module doc):
- Forbidden/Unauthorized hint: ``check RBAC: your user needs `get` on `pods` in namespace `<ns>` — verify with `kubectl auth can-i get pods` or ask the cluster admin`` (reason = apiserver reason token, e.g. `Forbidden`).
- NotFound hint: ``verify the name and namespace in namespace `<ns>` — list first: `k8x get pods` ``.
- Static reasons (code Unknown): `timeout`, `response too large`, `invalid pod response`. Their hints are static and non-empty (R1 asserts non-empty + no server bytes); the exact hint wording is not pinned by tests — implementer chooses static text, never server content (design.md §Frozen interfaces "Hint tĩnh").
- Validation: `namespace "<x>" is invalid: must be a DNS-1123 label (lowercase letters/digits or '-', start/end alphanumeric, max 63 chars)`; `pod "<x>" is invalid: must be a DNS-1123 subdomain (lowercase letters/digits, '-' or '.', labels start/end alphanumeric, max 253 chars)`; empty/overlong `clusterId` messages per `validate_describe_args` (CS-08a, reused unchanged).

No error message ever contains the apiserver body, Secret values, tokens, or request payloads (R1 marker assertions; design.md §Threat model).

## 7. Security & privacy notes

Binding rules from design.md §Threat model / §Frozen interfaces and specs/inspector/spec.md (Zone B; security-reviewer mandatory before merge, tasks.md step 9):
- Untrusted inputs: IPC args, the whole pod object, error bodies, every displayed string. Args validated at the boundary (`validate_describe_args`) **and** DNS-1123-validated before any request; URL built only from validated names; one read-only `GET pod`, no query/subresource/write verb, no Secret object read.
- Bounded read: `fetch_capped` (CS-H1c) — 2xx ≤ 4 MiB, 4xx/5xx ≤ 64 KiB, kube client never sees/logs the body; one 10 s timeout covers send + body read; no `Api::get`/`Client::request*`.
- Allow-list decode: private narrow `Raw*` structs declare only displayed fields; secret-bearing fields (env, command/args, header values, query/fragment, volumeAttributes, flexVolume options, audience, items, annotations, managedFields, …) are never declared, never become strings; lists/maps capped **during** deserialization (R2 proves memory bound < 1 MiB at ~100k elements).
- Secret safety (binding, Claude review): volume/Secret/ConfigMap references are **names only**; exec shows **only** the `argv[0]` basename when it matches `[A-Za-z0-9._+-]{1,64}`; httpGet headers are names only; paths cut at `?`/`#` on the raw string.
- Sanitization: Rust `sanitize_text` (hosts: `sanitize_event_text`, userinfo masked) + byte caps + truncation marker; UI `displayText` second pass; text nodes only, no `dangerouslySetInnerHTML`.
- Clipboard: copies the route-validated name from `activity.target`, never a cluster string; `copyText` does not log (design.md §Sự thật 7, deviation 8).
- No logging of names/payloads/bodies; no kubeconfig writes (DECISIONS #29); no new dependencies, capabilities, or Zone A changes (proposal.md §Impact; design.md §Zone A follow-up: none).

## 8. Out of scope

Implementer must not build (design.md §Phạm vi, Q7–Q10 accepted defaults):
- "Copy as kubectl" in the inspector (CS-16 `cliEquivalent` / CS-20).
- `message` of container state/condition (needs a ruling on the frozen `PodDescribe` — 08a follow-up 1).
- Lifecycle hooks, securityContext, imagePullSecrets, topologySpreadConstraints, affinity term contents.
- Secret/configMap `items` (key→path) display.
- Any change to `PodDescribe` / `resource_describe_pod`, `describe.rs`, `events.rs`, `discovery.rs`, `App.tsx`, capabilities, or any Zone A file (tasks.md §FORBIDDEN).
- Live/watch updates of the pod spec (snapshot only; one extra `GET pod` per Refresh is accepted — design.md Q5).
- New dependencies, new keybindings/registry commands, MCP tools.

## 9. Spec conflicts / open questions

**No open conflicts.** Claude's review of planner commit `1cf5fa3` accepted design.md deviations 1–9 and the Q1–Q10 defaults; they are recorded here as RESOLVED (review instruction, this change's design gate):

Deviations (design.md §Lệch có chủ đích) — all RESOLVED (accepted):
1. RESOLVED — pure function takes bytes (`pod_spec_of(&[u8])`), so tests exercise the security-critical decode itself.
2. RESOLVED — 4 MiB body cap (≠ events' 2 MiB), justified by etcd ~1.5 MiB protobuf + JSON overhead.
3. RESOLVED — exec = `argv[0]` basename only when matching `[A-Za-z0-9._+-]{1,64}`, else `None` (stricter than 08b-1 Q10); never argv[1..], no argc.
4. RESOLVED — httpGet path cut at first `?`/`#` on the raw string; host via `sanitize_event_text`; header names only, values never decoded.
5. RESOLVED — ephemeral container probes always `None` (API forbids them).
6. RESOLVED — nodeSelector not redacted by key name (scheduling labels; kubectl shows them).
7. RESOLVED — secret/configMap `items` not shown (kubectl describe omits them too; smaller surface).
8. RESOLVED — copy-name copies from `activity.target`, never from sanitized `data.name`.
9. RESOLVED — affinity counts capped at 64/group (over → 64 + `truncated`), decode never allocates per term.

Open questions (design.md §Câu hỏi mở) — defaults accepted:
- Q1 RESOLVED — exec probe: basename argv[0] with the allow-list above (= deviation 3).
- Q2 RESOLVED — affinity: counts only; expressions are a follow-up if needed.
- Q3 RESOLVED — nodeSelector: no key-based redaction (= deviation 6).
- Q4 RESOLVED — 4 MiB body cap is sufficient.
- Q5 RESOLVED — load after describe is shown, parallel with Usage/Events; each section ≤ 1 in-flight; +1 `GET pod` per Refresh accepted.
- Q6 RESOLVED — position delegated to ui-ux: proposed in `ui-ux.md` §1 (after the Containers block, before Conditions), consistent with ui-shell.md §23.1; tests do not pin position (design.md §Sự thật 8).
- Q7 RESOLVED — "Copy as kubectl" deferred to CS-16/CS-20.
- Q8 RESOLVED — secret/configMap `items` not shown (= deviation 7).
- Q9 RESOLVED — state/condition `message` out of scope (needs a ruling on frozen `PodDescribe`).
- Q10 RESOLVED — lifecycle hooks / securityContext / imagePullSecrets / topologySpreadConstraints out of scope.

No contradiction was found between proposal.md, design.md, specs/, the committed acceptance tests, and ipc-contract.md §24 / ui-shell.md §23 while writing this document.
