# CS-34 — Tasks

> Design gate (DECISIONS #46 G1): `feature.md`, `ui-ux.md` approved by the maintainer (`design-review.md`, Reviewed-Commit d4708c2). This change's `design.md` + `specs/inspector/spec.md` bind at the `docs(cs-34)` commit that added them; any later edit to those files voids that binding until Opus re-approves the diff.
> Each slice: one implementer, one lane, its own G2 (Zone A/B: `security-reviewer` APPROVE; Zone A on Fable 5.2, DECISIONS #41). One fail-closed fix round, then escalate.
> Implementers MUST NOT edit red acceptance tests listed here. A test that seems wrong → stop and report; only the planner/Opus changes a pin (with an `integrity-ack` line below).

## Order and serialization

- Rust lane: 34-2 (Opus, Zone A) · 34-4a · 34-5a — one at a time (each regenerates `ui/src/lib/bindings.ts`).
- UI lane: 34-1a → 34-1b → 34-1c → 34-6 → 34-3 → 34-4b → 34-5b.
- `ui/src/App.tsx`: 34-1b, 34-6, 34-3, 34-4b, 34-5b — never two at once. `ui/src/lib/bindings.ts`: only via `just gen-types` in 34-2, 34-4a, 34-5a.
- 34-3 starts only after 34-2 passed its G2 and merged into the change branch. 34-4b after 34-4a; 34-5b after 34-5a.
- Red tests: committed now for 34-1a, 34-2 (wire part), 34-4a, 34-5a, 34-6. For 34-1b, 34-1c, 34-3, 34-4b, 34-5b the planner writes them at slice kickoff (they need the 34-1a frame or new bindings), committed as `test(cs-34): <slice> … [red]` before the implementer starts.

## Open questions (planner recommendation in bold; Opus may ratify)

- OQ-34-I1 `rememberCollapsed` storage: **in-memory for the app session** (`sectionMemory`); persisting across restarts goes through the layout store in a later change, not localStorage.
- OQ-34-I2 Logs for a second container of a pod with an open logs tab: **focus that tab and switch container** (tabs stay per pod).
- OQ-34-I3 Endpoints order: **by address ascending, plain string order** (e.g. 10.0.0.10 < 10.0.0.2; stable across refreshes; pinned by `tests/service_endpoints.rs`); not-ready rows are not moved to the top.
- Timeouts (34-4a, 34-5a): the red tests require the shared `request_timeout()` error (`K8xError::K8s { reason: "timeout", .. }`).
- OQ-34-I4 `resourceFieldRef` env: **always Unresolved** with the source line; no divisor math.
- OQ-34-I5 Zone A placement: **34-2 stays in this change with its own G2** (no separate change), because only 34-3 depends on it.

## 34-1a Frame building blocks (Zone C — cheap model, Sonnet fallback)

Allowed files:
- `ui/src/components/inspector/frame/InspectorFrame.tsx` (stub exists)
- `ui/src/components/inspector/frame/InspectorSection.tsx` (stub exists)
- `ui/src/components/inspector/frame/SectionJumpBar.tsx` (stub exists)
- `ui/src/components/inspector/frame/InspectorResizeHandle.tsx` (stub exists)
- `ui/src/lib/inspect/panelWidth.ts` (stub exists)
- `ui/src/lib/inspect/sectionState.ts` (stub exists)

Red acceptance tests (frozen): `ui/src/components/inspector/frame/InspectorFrame.test.tsx`, `InspectorSection.test.tsx`, `SectionJumpBar.test.tsx`, `InspectorResizeHandle.test.tsx`; `ui/src/lib/inspect/panelWidth.test.ts`, `ui/src/lib/inspect/sectionState.test.ts`.

Tasks:
- [x] 1. Implement the interfaces in design.md §34-1a exactly (names, props, test ids, aria).
- [x] 2. Tokens only (ui-quality v0.2), no new colours; Lucide icons already in the project; no new dependency.
- [x] 3. `just ui-check` green for 34-1a (remaining failures are only 34-6 red files; see evidence/EVD-cs-34-inspector-ux-1.txt).

## 34-1b Pod inspector on the frame (Zone C — Sonnet)

Allowed files: `ui/src/components/inspector/InspectorView.tsx`, `ui/src/components/inspector/InspectorEvents.tsx`, `InspectorHistory.tsx`, `InspectorUsage.tsx`, `InspectorPodSpec.tsx`, `InspectorPodConfig.tsx` (heading → `InspectorSection`, additive `embedded`/`refreshToken`), `ui/src/App.tsx` (InspectorView branch: `onClose`, width state + `InspectorResizeHandle` replacing `w-95`), new test files written at kickoff.

Must stay green: every existing `InspectorView*.test.tsx`, `InspectorPodConfig.test.tsx`, `InspectorEvents.*`, `InspectorHistory*`, `InspectorPodSpec.loading.test.tsx`, `App*.test.tsx` — adapted to the CS-34 design in commit `test(cs-34): adapt superseded inspector tests to CS-34 design [red]` (files: `InspectorView.test.tsx`, `InspectorView.topology.test.tsx`, `InspectorView.usage.test.tsx`, `InspectorView.podSpec.test.tsx`, `InspectorView.podConfig.test.tsx`, `App.usage.test.tsx`); otherwise unchanged.

Superseded assertions (approved design wins; Opus ruling):
- `InspectorView.test.tsx`: "Refresh reloads while keeping the previous snapshot visible…" (`disabled` while loading) -> the frame header Refresh is disabled only in the deleted state (design.md §34-1a `InspectorFrame`); it keeps one stable "Refresh" name, no mid-refresh disable.
- `InspectorView.topology.test.tsx`: "present: button after load…", "click loads the pod as root once…", "opening a node forwards it" (header button with `aria-pressed`) -> Topology is a menu item in the overflow menu with the same test id (design.md §34-1b, ui-ux §2); the menu is opened first, `aria-pressed` is replaced by panel presence.
- `InspectorView.usage.test.tsx`: every test that reads Usage content or its loading/error state, and "sits right after the summary and before the first container card" -> Usage is closed by default and a closed section renders no body (spec "Default open sections"), so each test opens `section-usage` first; order is summary strip, Containers, then Usage (ui-ux §2 section order rule).
- `InspectorView.podSpec.test.tsx`: every test that reads Pod spec content or its loading/error state -> Pod spec is closed by default (spec "Default open sections"); each test opens `section-spec` first.
- `InspectorView.podConfig.test.tsx`: "toggle appears … after the Pod spec section" -> Config/Environment sits right after Events and Pod spec is a closed section (ui-ux §3.1); the anchor is `section-events`.
- `App.usage.test.tsx`: "Enter opens the inspector, whose Usage section loads podUsage…" -> opens the closed Usage section before asserting.
- IA-34-1b-b (Delete is an overflow-menu item, not a visible header button; design.md §34-1b, ui-ux §2; same `inspector-menu` test id as `InspectorView.frame.test.tsx`) — each test opens the menu before querying `resource-action-delete`; mutation/guard/settings assertions are unchanged:
  - `App.mutation.test.tsx`: "inspector Delete… opens the confirm for the window's cluster; executes only after typing delete", "a denied delete is disabled with its reason; no keyboard path reaches a mutation".
  - `App.mutation.guard.test.tsx`: shared `openMutationDialog()` helper (every test using it).
  - `App.settings.test.tsx`: "delete confirm follows confirm.typedDelete live (DECISIONS #40)".
  - `components/settings/settingsSafety.test.tsx`: shared `clickDelete()` helper (every test using it).
  - Not changed: `App.clusterDelete.test.tsx` (namespace inspector is ObjectInspector, outside 34-1b) and `AppWiring.test.tsx` (toolbar surface).

Tasks:
- [x] 1. Header rows, summary strip, jump bar, overflow menu (Topology, Delete keep their test ids), Close + Esc.
- [x] 2. Section collapse defaults (design.md, spec "Default open sections"); Conditions auto-open when any False.
- [x] 3. Deleted state (404 after a successful load), reveal hooks `maskAll()`.
- [x] 4. Panel width state (default 400, not persisted) + resize handle.

## Red status - 34-1b

Red acceptance tests (frozen; written at kickoff, run by Opus):
- `ui/src/components/inspector/InspectorView.frame.test.tsx`
- `ui/src/components/inspector/InspectorView.sections.test.tsx`
- `ui/src/components/inspector/InspectorView.deleted.test.tsx`
- `ui/src/components/inspector/InspectorPodConfig.embedded.test.tsx`
- `ui/src/App.inspectorWidth.test.tsx`

Type-only stubs (no behaviour): `onClose?` on `InspectorViewProps`, `embedded?` on `InspectorPodConfigProps`.

## 34-1c Object inspector on the frame (Zone C — Sonnet)

Allowed files: `ui/src/components/inspector/ObjectInspector.tsx`, `ui/src/components/inspector/object/ObjectBody.tsx`, `ConfigMapSection.tsx`, `SecretSection.tsx`, `ObjectEvents.tsx`, `ui/src/lib/inspect/objectSections.ts`, new test files written at kickoff.

Must stay green unchanged: every existing `ObjectInspector*.test.tsx`, `object/*.test.tsx`, `objectSections.test.ts`.

Tasks:
- [x] 1. Frame header/summary/jump bar/sections for Service, ConfigMap, Secret and other kinds.
- [x] 2. Service Ports as columns (name | port/proto | target | action), CS-25 forward behaviour and test ids unchanged.
- [x] 3. Deleted state; Secret rows removed and re-masked; collapsing Secret Data re-masks.

Evidence: `evidence/EVD-cs-34-inspector-ux-7.txt`. Open: `just ui-check` tsc fails on ONE frozen red (`ObjectInspector.servicePorts.test.tsx:126`, TS7006 on `(r) =>`); eslint + all 3354 vitest tests pass. Needs Opus: add `(r: HTMLElement)` to that test.

## Red status - 34-1c

Red acceptance tests (frozen; written at kickoff, run by Opus; all render `ObjectInspector` with `loadObject` + `loadEvents` and mock `lib/api` config loaders):
- `ui/src/components/inspector/ObjectInspector.frame.test.tsx` (header, chips, summary, jump bar, single Refresh, Copy name, error state; frame ids prefix `object-inspector-`)
- `ui/src/components/inspector/ObjectInspector.sections.test.tsx` (pinned section ids: Service `ports`, ConfigMap/Secret `data`, all kinds `events`/`metadata`/`json`)
- `ui/src/components/inspector/ObjectInspector.servicePorts.test.tsx` (Ports columns via `role=columnheader` / `role=cell`; CS-25 wiring through the frame)
- `ui/src/components/inspector/ObjectInspector.deleted.test.tsx` (deleted banner, inert snapshot, Secret rows dropped and re-masked)
- `ui/src/components/inspector/ObjectInspector.secretMask.test.tsx` (collapse and header Refresh re-mask)

No type stubs were added. Already green today by design (regression guards): "invalid target" in `.frame`, "non-404 after a successful load is not deleted" in `.deleted`.

Needs Opus ruling (conflicts between ui-ux and the frozen tests; superseded-assertion style as in 34-1b; the reds do NOT pin these):
- Raw JSON default: ui-ux §2/§5 says collapsed, but `ObjectInspector.body.test.tsx`, `ObjectInspector.topology.test.tsx` and `object/ObjectBody*.test.tsx` expect `object-body-json` right after load. The reds only require a `json` section that toggles; its default is open to Opus (either keep open, or adapt those frozen tests).
- Section order: ui-ux puts Data/Ports, Events, Metadata, Raw JSON; frozen `ObjectBody.sections.test.tsx` / `ObjectBody.configData.test.tsx` pin Overview -> kind section -> JSON. The reds pin no order.
- Delete stays in the visible "Object actions" toolbar (`ObjectInspector.test.tsx`, `App.clusterDelete.test.tsx`); moving it into the overflow menu is not pinned and `App.tsx` is not in this slice's file list.
- Frame Close has `aria-label="Close"`; ObjectInspector's frozen label is "Close inspector": the reds use test ids only.
- `object-inspector-name` has no frame equivalent (frame heading has no test id); the frozen test still expects it, the reds assert the frame `h2` text.
- "Actions disabled when deleted" is only pinned for Refresh (the `actions` slot is caller-owned).

Opus rulings 34-1c (provisional, headless 2026-11-24; same superseded-assertion rule as 34-1b: frozen tests win over ui-ux where they conflict, deviations are deferred, not dropped):
- R-1c-1 Raw JSON: stays expanded after load (frozen `object-body-json` tests win). Collapsed-by-default moves to 34-3 (section memory).
- R-1c-2 Section order: keep the frozen order Overview -> kind section (Ports/Data) -> JSON; place Events and Metadata where no frozen test breaks. The ui-ux order is deferred to 34-3.
- R-1c-3 Delete stays in the visible "Object actions" toolbar. No overflow move in this slice (App.tsx is out of scope).
- R-1c-4 Close: keep the frozen accessible name "Close inspector". Use an existing frame prop if there is one; do NOT edit `frame/*` (not in Allowed files). If both labels cannot pass without a frame edit -> stop BLOCKED.
- R-1c-5 Keep an element with test id `object-inspector-name` (for example on the heading text) so the frozen test and the frame `h2` red both pass.
- R-1c-6 Deleted state: Refresh MUST be disabled; disable caller-owned actions too when it needs no extra files.

## 34-2 Inspector settings keys (Zone A — Claude Opus writes; security-reviewer on Fable 5.2)

Allowed files (H10 pattern, commit 6752521):
- `crates/k8x-config/src/settings.rs`, `crates/k8x-config/tests/settings.rs` (Zone A; Opus writes these tests)
- `crates/k8x-app/src/settings.rs` (only if the patch plumbing needs it)
- `ui/src/lib/bindings.ts` (via `just gen-types` only)
- `ui/src/lib/settings/settings.ts`
- Pin updates (integrity-ack below): `ui/src/lib/settings/settings.test.ts`, `ui/src/App.settings.test.tsx`, `ui/src/App.window.test.tsx`, `ui/src/components/settings/SettingsPanel.test.tsx`, `ui/src/components/settings/settingsApp.test.tsx`, `ui/src/components/settings/settingsSafety.test.tsx`, `ui/src/components/settings/SettingsPanel.windowsShell.test.tsx` — ONLY the key count (9 → 16) and the default-snapshot fixtures gaining the 7 new keys with their defaults.

Red acceptance tests (frozen): `crates/k8x-core/tests/wire_settings.rs` (snapshot pin extended to 16 values + width/layout tests).

integrity-ack: planner (cs-34) extends the exact snapshot pin in `crates/k8x-core/tests/wire_settings.rs` with the 7 new keys; the old 9 values are unchanged. The UI count/default pins above are authorised for the same reason only.

Tasks:
- [ ] 1. Keys, types, defaults, constants exactly as design.md §34-2; `SettingKey::ALL` appended in table order.
- [ ] 2. Width: JSON integer 320..=640 on patch (else Err, nothing written); file value invalid → `InvalidValue` warning, default.
- [ ] 3. `crates/k8x-config/tests/settings.rs`: parse/patch/reset/roundtrip for every new key.
- [ ] 4. `just gen-types`, UI mirror, pins. `security-reviewer` (Fable) APPROVE → merge into change branch → unblocks 34-3.

## 34-3 Settings › Inspector + wiring (Zone C — Sonnet; after 34-2 G2)

Allowed files: `ui/src/components/settings/SettingsPanel.tsx`, `ui/src/App.tsx`, `ui/src/components/inspector/InspectorView.tsx`, `ui/src/components/inspector/ObjectInspector.tsx`, `ui/src/components/inspector/object/ObjectBody.tsx`, `ui/src/components/inspector/frame/*.tsx` (additive props only), `ui/src/lib/inspect/sectionState.ts` (additive only), new test files written at kickoff.

Tasks:
- [ ] 1. Inspector group (7 rows, §8 order) + "Reset remembered sections".
- [ ] 2. Layout B (tabs), remember, width persisted via `onCommit` only, endpoints flag, Alt+1..9, Pod Raw JSON (existing manifest loader), keep deleted snapshot (never for Secrets).

## Red status - 34-3

Red acceptance tests (frozen; written at kickoff, run by Opus — not run headless by the planner):
- `ui/src/components/settings/SettingsPanel.inspector.test.tsx` (group `settings-group-inspector`, 7 rows in §8 order, width input clamps and writes on Enter/blur only, "Reset remembered sections" → `sectionMemory.clear()`)
- `ui/src/components/inspector/InspectorView.settings.test.tsx` (Pod: tabs, remember, Alt+1..9, Raw JSON, keep deleted snapshot)
- `ui/src/components/inspector/ObjectInspector.settings.test.tsx` (ui-ux section order from R-1c-2, remember, Alt+1..9, keep deleted snapshot, Secret never kept)
- `ui/src/components/inspector/ObjectInspector.rawJsonDefault.test.tsx` (R-1c-1: Raw JSON collapsed by default — ISOLATED, see below)
- `ui/src/App.inspectorSettings.test.tsx` (saved width = initial width, `onCommit` writes exactly `{ inspectorWidth }` once per gesture, layout/shortcuts/raw JSON reach the Pod inspector)

Type-only stubs (no behaviour; already in the tree): `InspectorViewProps` gains `layout?: "sections" | "tabs"`, `rememberSections?`, `sectionShortcuts?`, `keepDeletedSnapshot?`, `rawJson?`, `loadManifest?`; `ObjectInspectorProps` gains `rememberSections?`, `sectionShortcuts?`, `keepDeletedSnapshot?`, `serviceEndpoints?`. Defaults: remember true, shortcuts false, keep true, rawJson false, layout "sections", endpoints true. App maps the snapshot values onto these props.

Planner-pinned DOM (design.md leaves it open): see the header comment of each file. Notable: tabs = `role=tablist` "Sections" (no `nav`), one `role=tab` per jump section, one `role=tabpanel` with only the selected section's body (other bodies unmounted, so a Secret reveal is re-masked by a tab change); chips get `aria-keyshortcuts="Alt+n"` when shortcuts are on (`InspectorFrame`/`SectionJumpBar` additive); Pod Raw JSON = section `json`, closed, lazy, `inspector-raw-json`, loader called with `podManifestRef`; "Last snapshot not kept" text when no snapshot is shown. ObjectInspector order: Service ports, events, metadata, json; ConfigMap/Secret data, events, metadata, json; others events, metadata, json.

Already green today by design (regression guards): default layout has no tablist, remembered collapse is applied by default, `keepDeletedSnapshot` default keeps the Service snapshot, shortcuts off do nothing.

Needs Opus (frozen-test conflicts; the reds do not resolve them):
- `ObjectInspector.rawJsonDefault.test.tsx` can only pass after the frozen `ObjectInspector.body.test.tsx` and `ObjectInspector.topology.test.tsx` (they read `object-body-json` right after load) are adapted to open `section-json` first (superseded-assertion commit, as in 34-1b). Until then it is the one expected-red file; Opus may instead drop the file and keep Raw JSON open (R-1c-1 reversed). **Opus ruling R-3-1 (2026-11-24): keep R-1c-1 (collapsed); body/topology tests adapted (superseded-assertion commit, wait on `object-body-overview`, open `section-json-toggle` when collapsed). All tests stay READ-ONLY for the 34-3 implementer.**
- Frozen `SettingsPanel.focus.test.tsx` constrains the group: it must sit before "On cluster switch", after the typed-delete row, and every control incl. "Reset remembered sections" must be `disabled` when read-only (the reds pin both).
- The `endpoints` flag (`serviceEndpoints`) is pinned in the 34-5b file (`ObjectInspector.endpoints.test.tsx`), not here; every Service in the 34-3 files passes `serviceEndpoints={false}`.

## 34-4a Pod environment backend (Zone B — Sonnet; security-reviewer)

Allowed files:
- `crates/k8x-kube/src/pod_env.rs` (stub exists)
- `crates/k8x-kube/src/lib.rs` (`pub mod pod_env;` already added)
- `crates/k8x-app/src/pod_env.rs` (new), `crates/k8x-app/src/lib.rs` (only `mod pod_env;` + one line in `collect_commands!`)
- `ui/src/lib/bindings.ts` (via `just gen-types` only)

Red acceptance tests (frozen): `crates/k8x-kube/tests/pod_env.rs`; `crates/k8x-core/tests/window_f1_guard.rs` (`resource_pod_environment` added to `RESOLVED`).

Tasks:
- [x] 1. Implement `get_pod_environment` per design.md rules 1-7 (narrow wire decode, no typed Secret/ConfigMap, one fetch per object, cap 16).
- [x] 2. Command `resource_pod_environment` (validate → `resolve_cluster(` → `connected(` → kube fn → `IpcError::from`).
- [x] 3. No e2e in this slice (the red test file is frozen); if one is wanted, ask the planner.

## 34-4b Environment section (Zone C — Sonnet; after 34-4a)

Allowed files: `ui/src/components/inspector/InspectorPodConfig.tsx` (or a new `ui/src/components/inspector/InspectorEnvironment.tsx`), `ui/src/components/inspector/InspectorView.tsx`, `ui/src/lib/api.ts` (`resourcePodEnvironment` wrapper), `ui/src/lib/mock/demoConfigData.ts` (demo payload, fake data), `ui/src/App.tsx` (prop wiring only), new test files written at kickoff.

Tasks:
- [x] 1. Grouped per container (init/sidecar/main), source line per row, Missing/Forbidden/Unresolved chips, envFrom issue rows, "Mounted as files".
- [x] 2. Secret rows via `useSecretReveal` + `secretReveal` (target `secrets/<object>`, key = source key); re-mask rules unchanged.

## 34-5a Service endpoints backend (Zone B — Sonnet; security-reviewer)

Allowed files:
- `crates/k8x-kube/src/service_endpoints.rs` (stub exists), `crates/k8x-kube/src/lib.rs` (`pub mod` already added)
- `crates/k8x-app/src/service_endpoints.rs` (new), `crates/k8x-app/src/lib.rs` (only `mod` + one `collect_commands!` line)
- `ui/src/lib/bindings.ts` (via `just gen-types` only)

Red acceptance tests (frozen): `crates/k8x-kube/tests/service_endpoints.rs`; `crates/k8x-core/tests/window_f1_guard.rs` (`resource_service_endpoints`).

Tasks:
- [x] 1. One capped LIST via `fetch_capped` (not `list_capped`); 401/403 → `Forbidden`; merge/dedupe/sort/cap 256.
- [x] 2. Command `resource_service_endpoints`.

## 34-5b Endpoints section (Zone C — cheap model, Sonnet fallback; after 34-5a)

Allowed files: `ui/src/components/inspector/object/ObjectBody.tsx` (or new `ui/src/components/inspector/object/ServiceEndpointsSection.tsx`), `ui/src/lib/api.ts` (wrapper), `ui/src/lib/mock/demoNetwork.ts` (demo payload), `ui/src/App.tsx` (prop wiring only), `ui/src/components/inspector/ObjectInspector.tsx` (endpoints section def + jump chip + `serviceEndpoints` prop pass-through only; Opus ruling R-5b-1, 2026-11-24), new test files written at kickoff.

Tasks:
- [x] 1. Rows: IP, Ready/Not ready, pod link (opens the Pod inspector), node; empty and forbidden copies (spec).
- [x] 2. Fetch only when open and the setting is on (default on until 34-3 wires it).

## Red status - 34-5b

Red acceptance test (frozen; written at kickoff, run by Opus — not run headless by the planner):
- `ui/src/components/inspector/ObjectInspector.endpoints.test.tsx` — renders `ObjectInspector` (Service, plus ConfigMap/Secret/Deployment as negatives) with `loadObject` + `loadEvents` and mocks `lib/api` `resourceServiceEndpoints(clusterId, namespace, service)` like the 34-1c reds mock the config loaders (the wrapper is not imported by the test, so it fails on assertions, not on a missing export).

Pinned (design.md leaves it open): section id `endpoints`, title "Endpoints", between Ports and Events (jump bar and DOM), default open, fetched only while open (first open, header Refresh while open); rows `service-endpoint-row` with `service-endpoint-status` ("Ready" | "Not ready"), address, node, pod as a button "Open Pod <name>" calling `onShowResource({ gvr: "v1/pods", namespace, select })` (plain text when the prop is absent), "—" for a null pod/node, rows kept in the order received; `service-endpoints-loading` / `-empty` (exact copy from the spec) / `-forbidden` ("No permission", never the empty copy) / error alert inside the section + `service-endpoints-retry`; cluster strings as text; `serviceEndpoints={false}` (stub from 34-3) removes the section and sends no request. No new type stub was needed.

Notes for Opus:
- The implementer adds the `resourceServiceEndpoints` wrapper in `ui/src/lib/api.ts` (mock mode: demo payload from `ui/src/lib/mock/demoNetwork.ts`). Frozen Service tests that render `ObjectInspector` without mocking this wrapper (default on) will reach it, so the mock-mode wrapper must resolve (or fail inside the Endpoints section only) without breaking them.
- Placement assumes the 34-3 order (ports, endpoints, events, metadata, json); 34-5b lands after 34-3 in the UI lane, so the "sits between Ports and Events" test is red until then even if the section exists.
- Not pinned: the summary-strip "Endpoints 2/3 ready" fact, the `truncated` note, node links.

## 34-6 Per-container Logs/Shell (Zone C — cheap model, Sonnet fallback)

Allowed files: `ui/src/components/inspector/InspectorView.tsx`, `ui/src/components/logs/LogsView.tsx`, `ui/src/App.tsx` (`openLogs(pod, container?)`, container request state, `onContainerShell` → `openExecTab`).

Red acceptance tests (frozen): `ui/src/components/inspector/InspectorView.containerActions.test.tsx`, `ui/src/components/logs/LogsView.containerRequest.test.tsx`.

Tasks:
- [x] 1. Card buttons per design.md §34-6; Shell disabled reason for init/not running.
- [x] 2. `containerRequest` on boot and on `seq` change; logs tab dedupe per pod unchanged.

## Verification (every slice)

```
just check                                   # Rust slices (CARGO_BUILD_JOBS=2)
just ui-check                                # UI slices
just guard                                   # zone-guard + test-integrity
cargo nextest run -p k8x-kube --test pod_env --test service_endpoints   # 34-4a / 34-5a
cargo nextest run -p k8x-core --test wire_settings --test window_f1_guard
just kubeconfig=C:/Users/tutat/AppData/Local/Kiri/kubeconfig it pod_env   # optional e2e on Kiri, only if the planner adds one
```

## Constraints

- No new dependencies. No `unwrap`/`expect`/`panic!`/`todo!` in production paths. No `unsafe`.
- Never log env values, Secret data, request or response bodies. No typed `k8s_openapi` `Secret`/`ConfigMap` decode in 34-4a.
- `k8x-app` has no test targets: logic and tests live in `k8x-kube`.
- Cluster text is rendered as text (no `dangerouslySetInnerHTML`, no markdown).
- Do not touch `docs/vi/TASKS.md`, `zones.toml`, or files outside the slice list.

## Definition of Done

- [ ] All red tests of the slice green, no frozen test edited (`just guard` clean).
- [ ] `just check` / `just ui-check` green.
- [ ] Zone A/B: `security-reviewer` APPROVE recorded in `g2-review.md` (34-2 on Fable 5.2).
- [ ] Evidence: deferred until the first demo (DECISIONS #32); EVD ids in design.md.
- [ ] PR/merge message has AI disclosure (`AI-Assisted:` trailer).
