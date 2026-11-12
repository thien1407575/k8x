# cs-08a-row-keys-describe — Feature description

- Surfaces: **UI** (+ one new read-only IPC command `resource_describe_pod`; no CLI surface — design.md §Zone)
- Depends on: CS-01..06, CS-15, CS-18a, CS-18b — base `ai/cc/p1-integration` @ `389acea` (design.md §Base)
- Source of truth: `proposal.md`, `design.md` (frozen interfaces), `tasks.md`, `specs/inspector/spec.md`; acceptance tests (READ-ONLY, committed `d97d8fd` + `b0e28fc` [red]):
  - Rust: `crates/k8x-kube/tests/describe.rs`, `crates/k8x-core/tests/wire_describe.rs`
  - UI: `ui/src/lib/table/{rowKeys,selection}.test.ts`, `ui/src/lib/inspect/inspect.test.ts`, `ui/src/lib/api.describe.test.ts`, `ui/src/components/PodsTable.select.test.tsx`, `ui/src/components/inspector/InspectorView.test.tsx`, `ui/src/App.inspector.test.tsx`
- Companion doc: `ui-ux.md` (placement, wireframes for every state, interaction, a11y). This doc owns behaviour, the test index, and the architect rulings (§9).
- Foundation docs are cited, not restated. The appended update sections are referenced **by title** (CS-06b-1 is designed in parallel and appends its own §15 to `ui-shell.md` — section numbers may collide): `docs/vi/design/ui-shell.md` "Cập nhật CS-08a — chọn row + phím chữ + Inspector pod", `docs/vi/design/ipc-contract.md` "Cập nhật CS-08a". Stable sections keep their numbers (§3 activity model, §6.3 keybindings, §7 state matrix, §9 untrusted content in ui-shell.md; §6.3 command catalog, §8 security rules in ipc-contract.md).

## 1. Goal

After this change the maintainer can select a row in the live pods table with the keyboard (↑↓/PgUp/PgDn/Home/End) or mouse, and act on it with single-letter keys (UXR-5, P0): `Enter`/`d` open a pinned pod **Inspector** tab in the right zone showing a bounded, sanitized describe snapshot — status, QoS, per-container state/last state, **OOMKilled**, restarts, image, ports, **requests/limits** (raw kube API quantities, labelled with source + fetch time, `—` when unset, never `0`), env (Secrets as references only), conditions, labels, annotations — and `l` opens the pod's logs exactly like the row's Logs button (proposal.md §Why; DECISIONS #30; ui-shell.md §5.2 row Inspector). Keys of unbuilt features (`s`/`y`/`Shift+F`) answer with a visible "not available yet" hint instead of silence (D6).

## 2. Users & entry points

- Who: cluster operator / maintainer (pod status is daily task #1 — proposal.md §Why, research/user-habits §2.1). No AI-agent surface in this change.
- Entry points:
  - UI keyboard: focus the pods grid (`pods-scroll`, `tabIndex=0` when `rowActions` is given) → ↑↓/PgUp/PgDn/Home/End select → `Enter` (`resource.openInspector`) / `d` (`resource.describe`) / `l` (`resource.logs`) / `s` / `y` / `Shift+F` (hint only). Command IDs per ui-shell.md §6.3; registry/`keybindings.json`/cheat-sheet registration is CS-16 (ui-shell.md "Cập nhật CS-08a" item 2).
  - UI mouse: click a row → select + focus grid; the row's **Logs** button (CS-15) is unchanged; inspector **Refresh** / **Retry** buttons.
  - IPC (frozen, design.md §"Frozen interfaces"; ipc-contract.md §6.3 row CS-08a + "Cập nhật CS-08a"): `resource_describe_pod(clusterId, namespace, pod) → PodDescribe` — request/response only, no task/event/state. Pod-specific on purpose; generic `resource_describe {gvr}` will be a **new** command in CS-13a (ruling Q2).
- The pods table without the `rowActions` prop stays byte-for-byte the CS-05/06/15 table (design.md §PodsTable; test P1).

## 3. Behaviour (numbered, testable)

Every acceptance test maps to ≥1 B-item via the index in §3.1 (test names only). B-items or parts without an automated test cite an evidence ID (design.md §"Evidence plan": EVD-cs-08a-1 screenshot, EVD-cs-08a-2 video, EVD-cs-08a-3 logs). Spec traceability: `specs/inspector/spec.md` requirement "Keyboard row selection" → B1–B2; "Single-letter row actions" → B3–B5, B15; "Read-only pod describe" → B6–B7; "Secrets never cross IPC in describe" → B8; "Untrusted describe content is bounded and inert" → B9, B12, B14.

- **B1 — Focusable grid & selection.** Given the live pods view with `rowActions`, when the grid (`pods-scroll`) has focus, then it is focusable (`tabIndex=0`) and starts with **no** selection and no `aria-activedescendant`; ↑↓/PgUp/PgDn/Home/End select exactly one row (`aria-selected="true"` on its `<tr>`, stable non-empty row `id`, `aria-activedescendant` = that id), move keys are `preventDefault`-ed and scroll the row into view (`scrollToIndex`, page = visible rows); clicking a row (not its Logs button) selects it and focuses the grid. Table semantics stay `<table>`/`cell` (never `role="grid"` — frozen by `PodsTable.logs.test.tsx`, design.md §"Sự thật đã kiểm" 6). Without the prop: no tabindex, no selection, no keys, no hint. → tests: P1–P5, A1; real-webview scroll-into-view: manual EVD-cs-08a-2 (jsdom has no layout).
- **B2 — Keyed selection across live updates (ruling Q9).** Selection is keyed `namespace/name` (`rowKey`), never by index. `moveSelection`: empty keys → `null`; no/unknown current → `End` selects the last row, every other move the first; otherwise one row / `max(1, pageSize)` rows, clamped at the edges, no wrap. `reconcileSelection` after rows change: nothing selected → nothing; key still present → follows the row even if it moved; key gone → the row now at the **same cursor index**, clamped (k9s style); empty table → `null`. → tests: S1–S8, P6.
- **B3 — Key map (pure).** `rowActionForKey`: `Enter`→inspect, `d`→describe, `l`→logs, `s`→shell, `y`→yaml, `Shift+F` (`key === "F"` + Shift)→portForward; any Ctrl/Meta/Alt → `null`; exact lowercase only (`Shift+Enter`, `D`, `L`, plain `f` → `null`); `g` (chord prefix), `/`, `r` (view keys), `Delete`/`Backspace` (destructive — D5), unknown letters → `null`. `rowMoveForKey`: arrows/PgUp/PgDn/Home/End (Shift ignored), other modifiers/keys → `null`. `ROW_ACTIONS`/`ROW_ACTION_LABELS`/`ROW_ACTION_KEYS` cover each action exactly once; `notAvailableHint(action)` = `<Label> (<key>) is not available yet`. → tests: K1–K8.
- **B4 — Row action dispatch & hint (ruling Q4).** Given grid focus, keydown is handled **only** when the event target is the grid itself (keys on the row's Logs button or any child never trigger row actions). With a selected row: `Enter`/`d`/`l` call `rowActions[action](pod)` with the selected `PodRow`; an action **without** a handler (`s`/`y`/`Shift+F` in this change) shows `row-action-hint` (`role="status"`) with the exact hint text, calls nothing, opens nothing, and is cleared by the next handled key or after `ROW_HINT_MS = 4000` ms. Without a selected row, action keys do nothing (no hint). Unhandled keys (`/`, `r`, …) are **not** prevented and bubble to the pods view. No key performs a destructive action. → tests: P7–P12, A4–A6, K8; 4 s auto-expiry (timer): manual EVD-cs-08a-2.
- **B5 — Inspector activity & focus split (rulings Q3, Q7).** `Enter` and `d` open the **same** tab: `{ kind: "inspector", clusterId: liveActivity?.clusterId ?? pinned?.id, namespace: pod.namespace, target: "pod/<name>", zone: "right" }`; CS-18a dedupe makes re-opening focus the existing tab (one pinned tab per pod; the inspector does **not** follow the selection — ↑↓ never changes an open inspector's pod). Tab title `Inspector · pod/<name>`. `Enter` keeps DOM focus on the grid (keep browsing with ↑↓); `d` moves focus into `inspector-view` after render — the root is rendered from mount in every state, so `d` can focus it even while loading. The pods tab stays live in main (no `liveId` change, no resubscribe). → tests: A2, A3, I1; focus-while-loading and real-webview focus: manual EVD-cs-08a-2.
- **B6 — Read-only describe IPC & validation.** `resource_describe_pod` validates at the boundary in order `clusterId` (non-empty, non-whitespace, ≤ 253 chars) → `namespace` (DNS-1123 label, ≤ 63) → `pod` (DNS-1123 subdomain, ≤ 253); failures are `IpcError::Invalid` naming the field, echoing ≤ 64 chars of input escaped (`char::escape_default`); unknown cluster → `notFound`, **never auto-connect**; then exactly one `GET /api/v1/namespaces/<ns>/pods/<pod>` bounded by `DESCRIBE_TIMEOUT = 10 s`. `describe_pod` re-validates names **before any request** (`K8xError::IpcValidation`, message starts with `namespace`/`pod`); timeout → `K8s { Unknown, reason: "timeout", hint non-empty }`; undecodable 200 body → `K8s { Unknown, reason: "invalid pod response" }` with a static hint (never server bytes); other API errors → `map_kube_error(&e, "get", "pods", Some(ns))` (reason token only, never the body). Nothing is logged (no pod/ns/payload `tracing`). → tests: W3–W6, D16–D21, D23 (e2e, `K8X_E2E=1`, `just it "-E 'binary(describe)'"`); command-body order (validate → NotFound → network): review + EVD-cs-08a-1/2/3 (`k8x-app` has no test targets, tauri#14580 — design.md §"Test strategy").
- **B7 — Describe content (pure `describe_of`).** Summary: name, namespace, `status` = the kubectl STATUS column (`resources::pod_row`, so header matches the table; no status → `Unknown`), phase, node, podIP, hostIP, `qos_class` (`Guaranteed|Burstable|BestEffort`, unknown string → `None`), serviceAccount, priorityClass, `controlled_by` = first ownerReference with `controller: true`, `createdAt` (jiff Display RFC3339, e.g. `2026-11-12T10:00:00Z`). Containers in order main (spec order) → init → ephemeral, each with kind (CS-15 `ContainerKind`), image, ready, restartCount, current `state` + optional `last_state` (phase/reason/message/exitCode/startedAt/finishedAt; no status → `unknown`, ready false, restarts 0), `oom_killed` = state **or** last state terminated with reason `OOMKilled`, raw `requests`/`limits` Quantity strings sorted by resource name (absent stays absent), ports (spec order), env/envFrom (spec order). → tests: D3–D10, D23.
- **B8 — Secrets never cross IPC (rulings Q5, Q6 — hard rule).** `secretKeyRef` → `{source: "secretKeyRef", name, key}` and `envFrom.secretRef` → `{kind: "secret", name}` carry **references only** — the DTO has no field that can hold a Secret value, and no Secret object is ever read. A literal env `value` whose **name** is sensitive (`k8x_core::redact::is_sensitive_key` — called, never modified) becomes `***REDACTED***` with `redacted: true`; other literal values are shown (kubectl parity). Label/annotation values with sensitive keys are redacted the same way. `kubectl.kubernetes.io/last-applied-configuration` is **never** returned — only its size (`lastAppliedBytes`). Container `command`/`args` are not in the DTO (credential risk). A secret marker planted in all four places never appears in the serialized wire. → tests: D11–D13, W1 (shape), H6, I11.
- **B9 — Bounded & sanitized (untrusted pod object).** `sanitize_text`: `\n`/`\r`/`\t` → space; every other control char (C0, DEL, C1) and bidi/format marks U+061C, U+200E, U+200F, U+202A–202E, U+2066–2069 → U+FFFD; longer than `max_bytes` → longest whole-char prefix ≤ cap + `TRUNCATION_MARKER = " …[truncated]"`; linear time. Every outgoing string is capped (names/keys/reason/timestamps/IPs/quantities small, value/message 1024, env value 256, image 512 bytes). Lists are capped — labels/annotations 64 each (sorted by key, first N kept), conditions 16, containers 64, env 128 / envFrom 32 / ports 32 / resource entries 16 per container — and hitting any list cap sets `truncated: true`. All frozen constants hold. → tests: D1–D2, D14–D15, D22.
- **B10 — Wire shape.** `PodDescribe` serializes camelCase with exactly the frozen fields (wire test literal): `qosClass` PascalCase (kube vocabulary), `kind`/`state` lowercase (`main|init|ephemeral`, `waiting|running|terminated|unknown`), `envFrom.kind` = `secret|configMap`, `EnvSource` internally tagged `source` = `value {value, redacted} | secretKeyRef {name, key} | configMapKeyRef {name, key} | fieldRef {path} | resourceFieldRef {resource} | unknown`, `ConditionInfo.type` (renamed from `type_`); all types derive `specta::Type` (bindings regen, no drift). → tests: W1–W2.
- **B11 — UI adapter & mock mode.** `describePod(clusterId, namespace, pod)` in `lib/api.ts`: under Tauri calls `commands.resourceDescribePod` and rejects with the `IpcError` **unchanged**; in fixture mode (no network, ever) returns a **deep copy** of `MOCK_POD_DESCRIBE[pod]` (looked up with `Object.hasOwn` — prototype keys like `constructor`/`__proto__` are unknown pods), else synthesizes the minimal describe from the `MOCK_PODS` row (`containers: []`, optionals null), else rejects `{kind: "k8s", code: 404, reason: "NotFound", hint}`. → tests: U1–U5.
- **B12 — Display helpers (pure, defence in depth).** `inspectorTarget`/`podOfInspectorTarget` round-trip `pod/<name>` (anything else → `null`). Every cluster string is sanitized **again** in the UI via CS-15 `sanitizeLogText`: `displayText` (`null`/`undefined`/`""` → `—`), `quantityOf` (raw quantity or `—`, **never `0`** — UXR-30 #5), `stateText` (`Running [since <ts>]` / `Waiting [(<reason>)]` / `Terminated [(<reason>[, exit <code>])]` / `Unknown`), `envSourceText` (literal value as-is incl. `""` and `***REDACTED***`; `secret <name>/<key>`; `configmap <name>/<key>`; `field <path>`; `resource <res>`; unknown → `—`), `qosText` (class name or `—`). → tests: H1–H7.
- **B13 — InspectorView lifecycle.** Root `inspector-view` is a labelled region (`role="region"`, `aria-label="Inspector · pod/<name>"`, `tabIndex=-1`) rendered from mount in **every** state. Mount → `loadDescribe(activity.clusterId, activity.namespace, pod)` exactly once; `inspector-skeleton` only while the **first** load is pending. Errors render in `inspector-error` (k8s: `reason` + `hint`; every other kind: `message`) with `inspector-retry` ("Retry") that loads again; a target that is not `pod/<name>` → "Unsupported inspector target", **zero** backend calls. `inspector-refresh` ("Refresh", disabled while loading) reloads while the previous snapshot stays visible; `inspector-fetched` reads `Fetched HH:MM:SS · source: kube API` (local time of the last successful load — DECISIONS #30). Unmount while loading → no state update. Describe is a **snapshot**, not a watch (ruling Q8). → tests: I1–I6.
- **B14 — InspectorView content.** Summary testids `inspector-status`, `inspector-qos`, `inspector-node`, `inspector-pod-ip`, `inspector-controlled-by` (`Kind/name`), `inspector-service-account` — `—` when missing. Per container `inspector-container-<name>`: name + `(init)`/`(ephemeral)` suffix, image, `stateText`, `Restarts <n>`, `Last: <stateText>` when present, `inspector-oom-<name>` badge with text `OOMKilled` **only** when `oomKilled` (text + icon, never colour alone — D3); resource cells `inspector-req-<name>-cpu|memory` / `inspector-lim-<name>-cpu|memory` = raw quantity or `—` (never `0`); env `inspector-env-<name>` as `<ul><li>` (name + `envSourceText`); envFrom rendered `all keys of secret <name>` / `all keys of configmap <name>` (+ ` (prefix <p>)`). `inspector-conditions` (type · status · reason), `inspector-labels` / `inspector-annotations` (`key=value`), `inspector-last-applied` = `last-applied-configuration omitted (<n> bytes)` only when `lastAppliedBytes !== null`, `inspector-truncated` only when `truncated`. All cluster strings through the B12 helpers, rendered as React text nodes — markup stays literal, no element is ever created from it, no `dangerouslySetInnerHTML` (ESLint-enforced). → tests: I7–I14; OOM icon glyph + layout: manual EVD-cs-08a-1.
- **B15 — View keys & stale behaviour.** App's `onViewKeyDown` runs when the target is `pods-view` **or** the grid `pods-scroll` (never while typing in an input/child control): `/` focuses `filter-input`, `r` refreshes (resubscribes) — both keep working while the grid has focus. The `inspector` branch in `renderTabBody` sits **after** the stale check: inspector is a **data kind**, so a window context switch marks the tab (`tab-context` = pinned cluster + `tab-stale`) and its body becomes the CS-18a `stale-tab` — no re-describe; `logs` stays a session kind (unchanged, never stale). → tests: A7, A8, P11.

### 3.1 Test → B-item index (names only)

File keys: **D** = `crates/k8x-kube/tests/describe.rs` · **W** = `crates/k8x-core/tests/wire_describe.rs` · **K** = `ui/src/lib/table/rowKeys.test.ts` · **S** = `ui/src/lib/table/selection.test.ts` · **H** = `ui/src/lib/inspect/inspect.test.ts` · **U** = `ui/src/lib/api.describe.test.ts` · **P** = `ui/src/components/PodsTable.select.test.tsx` · **I** = `ui/src/components/inspector/InspectorView.test.tsx` · **A** = `ui/src/App.inspector.test.tsx`.

| # | Test name | B |
|---|---|---|
| D1 | sanitize_text_replaces_controls_and_bidi | B9 |
| D2 | sanitize_text_truncates_on_char_boundary_with_marker | B9 |
| D3 | summary_fields | B7 |
| D4 | status_matches_pods_table_column | B7 |
| D5 | qos_classes_and_unknown_values | B7 |
| D6 | minimal_pod_has_empty_optionals | B7 |
| D7 | containers_order_kinds_and_state | B7 |
| D8 | oom_killed_flag_from_last_or_current_state | B7 |
| D9 | requests_and_limits_raw_quantities_sorted | B7 |
| D10 | ports_are_listed | B7 |
| D11 | env_sources_are_references_only | B8 |
| D12 | no_secret_marker_ever_serialized | B8 |
| D13 | annotations_sensitive_values_redacted_and_last_applied_dropped | B8 |
| D14 | untrusted_strings_are_sanitized_and_capped | B9 |
| D15 | list_caps_set_truncated | B9 |
| D16 | invalid_names_make_zero_requests | B6 |
| D17 | gets_the_pod_and_describes_it | B6 |
| D18 | forbidden_maps_to_rbac_hint_without_body | B6 |
| D19 | not_found_maps_without_body | B6 |
| D20 | undecodable_body_is_a_static_error | B6 |
| D21 | hung_server_times_out | B6 |
| D22 | frozen_constants | B6, B9 |
| D23 | e2e_describe_kube_system_pod (gated `K8X_E2E=1`) | B6, B7 |
| W1 | pod_describe_wire_shape | B8, B10 |
| W2 | env_source_variants_wire_tags | B10 |
| W3 | validate_accepts_valid_args | B6 |
| W4 | validate_rejects_bad_cluster_id | B6 |
| W5 | validate_rejects_bad_namespace | B6 |
| W6 | validate_rejects_bad_pod_without_echoing_long_input | B6 |
| K1 | maps the UXR-5 letters | B3 |
| K2 | ignores any Ctrl/Meta/Alt chord | B3 |
| K3 | is exact: Shift changes the meaning, plain f is nothing | B3 |
| K4 | never binds the chord prefix, view keys or destructive keys | B3 |
| K5 | maps arrows, paging and home/end | B3 |
| K6 | ignores modifiers other than Shift and every other key | B3 |
| K7 | covers every action exactly once | B3 |
| K8 | formats the not-available hint | B3, B4 |
| S1 | is namespace/name | B2 |
| S2 | returns null for an empty table | B2 |
| S3 | starts at the first row (End starts at the last) | B2 |
| S4 | moves one row and clamps at the edges (no wrap) | B2 |
| S5 | pages by pageSize (min 1) and jumps home/end | B2 |
| S6 | keeps nothing selected when nothing was | B2 |
| S7 | follows the row by key when it moved | B2 |
| S8 | keeps the cursor index when the selected row disappeared | B2 |
| H1 | round-trips pod/<name> | B12 |
| H2 | shows — for missing values and sanitizes the rest | B12 |
| H3 | returns the raw quantity or — (never 0) | B12 |
| H4 | describes each container phase | B12 |
| H5 | sanitizes the reason | B12 |
| H6 | shows literal values and references only | B8, B12 |
| H7 | names the class or — | B12 |
| U1 | resolves a deep copy of the fixture | B11 |
| U2 | synthesizes a minimal describe for other fixture pods | B11 |
| U3 | rejects unknown pods (and prototype keys) with a k8s 404 | B11 |
| U4 | calls the command and returns its data | B11 |
| U5 | rejects with the IpcError unchanged | B11 |
| P1 | without rowActions the table has no selection and no keys | B1 |
| P2 | with rowActions the grid is focusable and starts with no selection | B1 |
| P3 | arrow keys select rows and drive aria-activedescendant | B1 |
| P4 | move keys are preventDefault-ed (no page scroll) | B1 |
| P5 | clicking a row selects it and focuses the grid | B1 |
| P6 | selection follows the row by key across updates and keeps the index when it disappears | B2 |
| P7 | Enter / d / l call their handler with the selected pod | B4 |
| P8 | action keys without a selected row do nothing | B4 |
| P9 | keys of features that do not exist yet show a hint and call nothing | B4 |
| P10 | modifier chords, g, Delete and unknown letters do nothing | B3, B4 |
| P11 | view keys are not swallowed: / and r bubble un-prevented | B4, B15 |
| P12 | Enter on the row's Logs button opens logs only — never the inspector | B4 |
| I1 | is a labelled, programmatically focusable region that loads its pod once | B5, B13 |
| I2 | shows a skeleton until the first load resolves | B13 |
| I3 | renders k8s errors as reason + hint with Retry | B13 |
| I4 | renders other errors by message | B13 |
| I5 | rejects a non-pod target without calling the backend | B13 |
| I6 | Refresh reloads while keeping the previous snapshot visible, with source + time label | B13 |
| I7 | summary: status, QoS, node, IP, owner, service account | B14 |
| I8 | QoS and missing values render — (never 0) | B14 |
| I9 | containers: state, restarts, last state, OOMKilled badge only where it happened | B14 |
| I10 | requests/limits show raw quantities and — when unset | B14 |
| I11 | env shows literal values and secret REFERENCES only | B8, B14 |
| I12 | conditions, labels, annotations, last-applied note | B14 |
| I13 | sanitizes untrusted strings (bidi/escape) and renders them as text | B9, B14 |
| I14 | flags truncated payloads and hides the last-applied note when absent | B14 |
| A1 | the pods grid is keyboard-selectable (↑↓) | B1 |
| A2 | Enter opens a pinned inspector tab in the right zone and keeps focus on the table | B5 |
| A3 | d opens (or re-focuses) the same inspector tab and moves focus into it | B5 |
| A4 | l opens the logs of the selected pod in the bottom zone (same as the Logs button) | B4 |
| A5 | s / y / Shift+F show a not-available hint and open nothing | B4 |
| A6 | no destructive or chord key does anything on a selected row | B4 |
| A7 | / and r still work while the grid has focus (tableFocus) | B15 |
| A8 | an inspector tab of another cluster turns stale after a context switch (data kind) | B15 |

Coverage: 29 Rust + 62 UI = **91 acceptance tests**, each mapped above. Old suites (Rust 211, UI 287) are regression guards and must stay green unmodified (tasks.md §"Trạng thái test"; totals after implementation: Rust 240/240, UI 349/349).

## 4. Flows

Main flow (select → inspect):
1. Connect a context → live pods view in main (CS-05/06). User clicks a row or presses ↑↓ → row selected, grid focused — B1, B2.
2. `Enter` → App `openInspector(pod)` opens/focuses the `inspector` tab in the right zone (pinned cluster/ns, `target = pod/<name>`); focus stays on the grid — B5.
3. `InspectorView` mounts → `describePod(clusterId, ns, pod)` → skeleton → Rust validates, `GET pod` (≤ 10 s), reduces to the bounded/sanitized DTO — B6–B10, B13.
4. Snapshot renders with `Fetched HH:MM:SS · source: kube API`; user reads QoS/requests/limits/OOM/env; `Refresh` re-fetches on demand (old snapshot stays visible meanwhile) — B13, B14.

Alternative flows:
- **`d` instead of `Enter`:** same tab (dedupe), then focus moves into `inspector-view` — even mid-load, the root exists (B5; EVD-cs-08a-2). `Tab` from there reaches Refresh/Retry (real buttons).
- **`l`:** calls the same `openLogs(pod)` as the row's Logs button → `logs` tab in bottom, stream per CS-15 (B4; A4). No new logs behaviour.
- **Unbuilt keys (`s`/`y`/`Shift+F`):** hint `role="status"` for 4 s or until the next handled key; nothing opens, no request (B4; ruling Q4). CS-09/10/11 later attach real handlers to the same `rowActions` prop.
- **Retry after error:** `inspector-retry` re-runs the load with the same activity args; validation errors re-validate, `notFound` never auto-connects — the user reconnects via the banner (CS-05) and retries (B6, B13). There is **no cancel** for an in-flight describe (request/response command, no cancel surface in design.md); the 10 s timeout bounds it, and unmounting the tab while loading discards the result without state updates (B13).
- **Selected row disappears (delete/filter/live update):** selection follows the key if the pod still exists; otherwise the cursor keeps its position, clamped (B2; ruling Q9). An open inspector tab is unaffected — it is pinned to its pod, not to the selection (ruling Q7); if that pod is gone, Refresh/Retry surfaces the 404 (B6, B13).
- **Context switch:** inspector tab of the old cluster shows `tab-context` + `tab-stale`; activating it renders the CS-18a `stale-tab` body (Close / switch-context actions), no re-describe (B15; A8). The pods tab of the new context is live in main; logs tabs keep running on their pinned cluster (CS-15, unchanged).
- **Close tab:** inspector is a data kind with no session — CS-18a close applies directly (no confirm; confirms belong to session kinds, CS-15). Re-opening the same pod later starts a fresh snapshot.
- **Reconnect:** none automatic — describe is a snapshot (ruling Q8); a live inspector waits for generic watch (CS-13a) or CS-08b.

## 5. States & data

| State | Trigger | What user sees | IPC error |
|---|---|---|---|
| loading (first) | inspector mount, `describePod` pending | `inspector-view` region present; `inspector-skeleton` inside; no Retry/Refresh content yet | — |
| loading (refresh) | Refresh pressed | previous snapshot + previous `inspector-fetched` stay visible; `inspector-refresh` disabled | — |
| ok (populated) | load resolved | summary, containers (state/last state/OOM/restarts/image/ports/requests/limits/env/envFrom), conditions, labels, annotations, `Fetched HH:MM:SS · source: kube API` | — |
| ok (truncated) | any list cap hit in Rust | same + `inspector-truncated` note; strings cut show ` …[truncated]` | — |
| empty (pods table) | 0 rows in the live view | CS-06 `pods-empty` ("No pods" / `0 pods in namespace <ns>.`) replaces the table; nothing selectable, action keys do nothing | — |
| error: forbidden (403) | missing `get pods` RBAC | `inspector-error` with reason + hint (verb/resource/ns), Retry — not hidden (D6) | `k8s` code 403 |
| error: not found (pod) | pod deleted between list and describe | `inspector-error` reason `NotFound` + hint, Retry | `k8s` code 404 |
| error: not connected | clusterId not in AppState | `inspector-error` message (e.g. cluster not connected), Retry; never auto-connect | `notFound` |
| error: timeout | apiserver hangs > 10 s | `inspector-error` reason `timeout` + hint, Retry | `k8s` code 0 (Unknown) |
| error: bad response | 200 body not a Pod | `inspector-error` reason `invalid pod response` + static hint, Retry | `k8s` code 0 (Unknown) |
| error: invalid input | bad clusterId/ns/pod at the boundary | `inspector-error` message naming the field | `invalid` |
| error: auth / config | transport/auth failure mapped by `map_kube_error` | `inspector-error` message verbatim, Retry | `auth` / `config` |
| error: unsupported target | activity target not `pod/<name>` | `inspector-error` "Unsupported inspector target"; zero backend calls | — (no IPC) |
| stale | window context switched | tab: `tab-context` (pinned ctx) + `tab-stale`; body: CS-18a `stale-tab`; no describe call | — |
| hint (pods view) | `s`/`y`/`Shift+F` on selected row | `row-action-hint` `role="status"` exact text, 4 s / next handled key | — |
| no selection | grid focused, no row chosen yet | no `aria-selected`, no `aria-activedescendant`; action keys inert | — |

Banner/connection states (`Connecting`/`Reconnecting`/`Disconnected`) remain global per ui-shell.md §4.2/§7 — this change adds no banner behaviour.

## 6. Errors & messages

Exact frozen copy (pinned by tests / stub headers — do not reword):
- Hints (K8, P9, A5): `Shell (s) is not available yet` · `YAML (y) is not available yet` · `Port forward (Shift+F) is not available yet`.
- Tab title & region label (A2, I1): `Inspector · pod/<name>`.
- Fetched label (I6, regex-pinned): `Fetched HH:MM:SS · source: kube API` (local time, 24 h).
- Unsupported target (I5): contains `Unsupported inspector target`.
- Buttons (InspectorView.tsx header): `Retry` (`inspector-retry`), `Refresh` (`inspector-refresh`, disabled while loading).
- Container block (I9, H4): `Waiting (CrashLoopBackOff)` · `Running since 2026-11-12T10:05:00Z` · `Terminated (OOMKilled, exit 137)` · `Terminated (Completed)` · `Terminated (exit 1)` · `Unknown`; `Restarts <n>`; `Last: <stateText>`; `(init)` / `(ephemeral)`; OOM badge text `OOMKilled` (+ icon, D3).
- Resources (I10, H3): raw Quantity strings (`250m`, `256Mi`, `512Mi`); absent → `—`, never `0`.
- Env (I11, H6): literal value verbatim (incl. `***REDACTED***`); `secret db-creds/username` · `configmap flags/features` · `field status.podIP` · `resource limits.memory`; unknown source → `—`; envFrom `all keys of secret api-secrets` / `all keys of configmap <name>` (+ ` (prefix <p>)`).
- Metadata (I12): labels/annotations `key=value`; `last-applied-configuration omitted (2048 bytes)` (exact pattern `last-applied-configuration omitted (<n> bytes)`).
- Missing values (H2, I8): `—`. Truncation marker (D2, D22): ` …[truncated]`. Redaction token: `***REDACTED***` (`k8x_core::redact::REDACTED`).
- Mock 404 (U3): `{ kind: "k8s", code: 404, reason: "NotFound", hint }` (hint present; wording not pinned).

Error rendering rule (design.md §InspectorView; I3/I4): `IpcError.kind === "k8s"` → show `reason` + `hint`; every other kind → show `message`; unknown kinds fall to the default branch (ipc-contract.md §3 rule 5). Validation messages are requirements, not exact copy: `Invalid` must contain the field name (`clusterId`/`namespace`/`pod`), echo ≤ 64 chars escaped (W4–W6); `describe_pod`'s `IpcValidation` message must **start** with `namespace`/`pod` (D16). API errors carry the `map_kube_error` reason token + verb/resource/ns (e.g. contains `get`, `pods`, `checkout` for 403 — D18), never the apiserver body: the marker tests D12/D18/D19/D20 prove no secret/body byte crosses into errors or the DTO. Never echo secrets, tokens, request bodies, or untrusted cluster text into error messages (docs/agent/00-rules.md).

## 7. Security & privacy notes

Per design.md §"Threat model" (Zone B) and ipc-contract.md §8 / ui-shell.md §9:
- **Untrusted IPC args** (`clusterId`, `namespace`, `pod` from the webview): validated at the boundary and again in `describe_pod` **before any request** (0-request tests D16: `default/secrets?`, `../secrets`, `p?watch=1` …) — no path/query injection into the kube URL; only `GET pod`, no write verb, no Secret read; `notFound` never auto-connects.
- **Untrusted pod object:** Secret values structurally impossible (references only, B8); sensitive names/keys → `***REDACTED***` via `is_sensitive_key` (Zone A helper, called not modified); last-applied annotation dropped (size only); command/args omitted; every string sanitized + byte-capped, every list capped, `truncated` flag; 10 s timeout bounds a hung apiserver (D21).
- **Untrusted errors:** `map_kube_error` reason tokens only; serde failures → static message (server bytes never quoted, CS-18a L1 precedent).
- **DOM:** UI sanitizes a second time (`sanitizeLogText` through `displayText`/`stateText`/`envSourceText`), React text nodes only, `dangerouslySetInnerHTML` banned (ESLint); test I13 proves `<img onerror>` stays literal and bidi/ANSI are neutralised; CSP blocks remote images (ui-shell.md §9.2).
- **Keys:** no row key mutates; `Delete`/`Backspace`/chords inert (D5 — destructive always via CS-12 dialog); keys never fire from child controls.
- **No logging** of pod/namespace/payload/body in `inspect.rs`/`describe.rs`; no kubeconfig writes (DECISIONS #29); no new capability (`core:default` suffices); mock mode is fixture-only, no network; no new dependencies.

## 8. Out of scope

Implementer must not build (design.md §"Phạm vi"/§"Lệch", rulings §9, tasks.md §FORBIDDEN):
- `resource_events` + the inspector **Events** section; volumes/mounts, probes, tolerations/nodeSelector; "Copy as kubectl" / copy-name (UXR-16) — all **CS-08b**.
- Real handlers for `s` (shell, CS-10), `y` (YAML, CS-09), `Shift+F` (port-forward, CS-11) — hint only here; `resource_get` / full YAML (CS-09, needs its own spec-redaction rules).
- Generic `resource_describe {gvr}` (new command in CS-13a); live/watching inspector (ruling Q8); inspector following the selection (ruling Q7 — revisit after CS-16).
- Metrics usage columns / `%req`/`%lim` (CS-17, additive); Prometheus history (P2); `secret_reveal` (per-key audited reveal is a separate surface).
- Command registry / `keybindings.json` / `?` cheat-sheet registration (CS-16); layout persistence (CS-07); any change to `activity.ts`, `shellStore.ts`, `TabStrip.tsx`, `LogsView.tsx`, `FilterBar.tsx`, `liveStore.ts`, frozen CS-05/06/15/18a/18b commands/events, Zone A paths, or new dependencies.

## 9. Spec conflicts / open questions

### 9.1 Resolved — architect rulings (Claude; treat as decided)

The nine open questions of design.md §"Câu hỏi mở cho architect" are ruled as follows. They confirm the frozen defaults, so **no interface changes**; they are baked into the B-items above and into `ui-ux.md`.

- **Q1:** split at Events — requests/limits/QoS/OOMKilled stay in CS-08a (same `GET pod`, DTO frozen once). → B7, §8.
- **Q2:** pod-specific `resource_describe_pod`; generic GVR describe = new command in CS-13a. → B6, §2.
- **Q3:** `Enter` and `d` open the same inspector tab in the right zone; `Enter` keeps focus on the table, `d` moves focus into the inspector. → B5.
- **Q4:** keys for unbuilt features (`s`, `y`, `Shift+F`) show a 4 s `role="status"` hint `<Label> (<key>) is not available yet` and do nothing else. → B4.
- **Q5:** literal env values are shown, redacted to `***REDACTED***` when the name is sensitive (`is_sensitive_key`, called not modified); `secretKeyRef`/`envFrom.secretRef` shown as references only, never values. → B8.
- **Q6:** container command/args omitted from describe. → B8.
- **Q7:** the inspector does NOT follow the selection; one pinned tab per pod. → B5.
- **Q8:** describe is a snapshot with a Refresh button, not a live watch. → B13, §4.
- **Q9:** when the selected row disappears the cursor keeps its position, clamped. → B2.

With these rulings, the earlier source deviations are settled, not conflicts: ipc-contract.md §6.3's original generic `resource_describe {gvr}` sketch is superseded by its "Cập nhật CS-08a" section (Q2); ui-shell.md §9.4's general "mask Secret values by default" rule is not violated by Q5 — literal env values are pod-spec data, while Secret **values** still never reach the UI (ui-shell.md "Cập nhật CS-08a" item 5, ipc-contract.md "Cập nhật CS-08a" item 4); the kubectl-parity gap of omitting command/args is accepted (Q6, full YAML = CS-09).

### 9.2 Remaining notes (non-blocking)

1. **`message` fields have no pinned display.** The DTO carries sanitized, bounded `message` on container states and conditions (design.md §Frozen interfaces; D14 caps them), but the frozen `stateText` renders reason/exit/time only (H4) and `inspector-conditions` is pinned as "type · status · reason" (InspectorView.tsx header). No test pins message rendering. Default = the frozen helpers (messages not displayed in 08a); whether to surface them for kubectl parity is flagged for the architect — either way the wire interface is unchanged.
2. **DTO fields without pinned UI slots.** `phase`, `hostIp`, `priorityClass`, `createdAt`, per-container `ports` and per-container `ready` are required in the result by `specs/inspector/spec.md` and tested in the DTO (D3, D6, D7, D10), but no testid/label is pinned for them (summary testids cover status/QoS/node/podIP/owner/SA only). `ui-ux.md` proposes their placement, marked **proposed**; visual check via EVD-cs-08a-1. No new frozen identifiers are introduced.
3. **Section numbering.** CS-06b-1 is designed in parallel and also appends a §15 to `docs/vi/design/ui-shell.md`. This doc pair therefore cites the appended update sections by title, not number, and does not edit `ui-shell.md` (merge resolution keeps both appends; design.md §"Điểm nóng merge").
4. **Test-count table verified.** tasks.md §"Trạng thái test" was cross-checked against the committed tests at HEAD `b0e28fc`: D 23 (20 red / 3 green guards), W 6 (4/2), K 8 (3/5), S 8 (5/3), H 7 (7/0), U 5 (5/0), P 12 (7/5), I 14 (14/0), A 8 (8/0) — totals Rust 240 (24 red), UI 349 (49 red). Matches; no correction needed.
