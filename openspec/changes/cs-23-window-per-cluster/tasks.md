# Tasks — cs-23-window-per-cluster

Global rules: no new dependencies; no unwrap/expect/panic/unsafe in production paths; CARGO_BUILD_JOBS=2; never push; READ-ONLY tests may not be edited to pass; escalate after 2 CI failures. Order: 23-0 -> 23-1 (may run in parallel with 23-0) -> 23-2a -> 23-2b -> 23-3 -> 23-4.

## 23-0 [Zone A] label scheme, capability, setting schema — Opus + Fable 5.2 review
Allowed files: `crates/k8x-app/capabilities/default.json`, `crates/k8x-config/src/settings.rs`, `crates/k8x-config/tests/*` (settings), `crates/k8x-core/tests/app_settings_pin.rs`, `crates/k8x-core/tests/wire_settings.rs`, `crates/k8x-core/tests/packaging.rs` (only if the capability pin needs it), `ui/src/lib/bindings.ts` (generated).
Work: design.md section 23-0. Pins updated with integrity-ack. Check: `just check`, `just gen-types`, `just guard`.
DoD: capability windows exactly `["main","cw-*"]`; Fable confirms `core:default` cannot create windows; setting parses/serializes `newWindow|keepTabs`, unknown value -> warning + default.

## 23-1 [Zone B] `k8x_core::window` WindowManager — Sonnet or cheap model
Allowed files: `crates/k8x-core/src/window.rs`, `crates/k8x-core/src/lib.rs` (exports only).
READ-ONLY: `crates/k8x-core/tests/window_manager.rs` (17 tests, committed red). Signatures frozen (design.md section 23-1).
Check: `cargo nextest run -p k8x-core --test window_manager`, `just check`.
DoD: 17/17 green; clippy -D warnings; no new dependency.
- [x] 23-1 implement `WindowManager` — red `4dac405` → green `650a7d9`; nextest `window_manager` 17/17, `just check` exit=0 (862/862 workspace), clippy `-D warnings` clean, `BASE_REF=ai/cc/p1-integration just guard` exit=0 (zoneA=0, test-integrity OK, no new deps). Evidence: `evidence/EVD-cs-23-window-per-cluster-1.txt`.

## 23-2a [Zone B] binding + F1 resolve_cluster — Sonnet + security-reviewer
Allowed files: `crates/k8x-app/src/state.rs`, `crates/k8x-app/src/window.rs` (new), `crates/k8x-app/src/lib.rs`, every `crates/k8x-app/src/*.rs` command file in the checklist, `crates/k8x-core/tests/window_f1_guard.rs` (new), tests only in `crates/k8x-term/*` and `crates/k8x-kube/*` for cross-window owner checks.
Checklist (tick each; each gains `window: tauri::WebviewWindow` and calls `resolve_cluster` before the connection lookup): resource_list_pods, resource_watch_pods, cluster_server_version, cluster_disconnect, resource_discover, resource_list_table, resource_describe_pod, resource_events, resource_describe_pod_spec, resource_pod_containers, resource_pod_usage, resource_pod_usage_list, resource_manifest_view, resource_manifest_dry_run, resource_manifest_apply, resource_mutation_access, resource_mutation_prepare, resource_mutation_execute, resource_object_view, resource_object_events, logs_start, pod_exec_open, port_forward_start, port_forward_list, terminal_open (contextName).
Owner-check only (no resolve): resource_unwatch, and session/ticket-ID commands.
Also: bind in the commit section of `cluster_connect`; audit emits (design.md section 23-2a.6).
Check: `just check`, `just gen-types` (no bindings.ts diff expected), guard test green.
DoD: guard test + cross-window owner tests green; mismatch errors static; security-reviewer APPROVE.

## 23-2b [Zone B] window-scoped lifecycle — Sonnet + security-reviewer
Allowed files: `crates/k8x-app/src/{state,lib,cluster,watch,logs,pod_exec,port_forward,terminal,manifest,mutation}.rs`, `close_window_cluster` additions in `crates/k8x-term/src/*` and `crates/k8x-kube/src/*` with domain tests (new `crates/k8x-term/tests/window_cluster.rs`, `crates/k8x-kube/tests/window_cluster.rs`), optional `just it window-binding` test in `crates/k8x-kube/tests/`.
Work: design.md section 23-2b. Check: `just check`, `just it window-binding`.
DoD: closing/reconnecting/rebinding one window never stops another's resources; orphaned cluster closes its connection.

## 23-3 [Zone A] window_open + window_take_intent — Opus + Fable 5.2 review
Allowed files: `crates/k8x-app/src/window.rs`, `crates/k8x-app/src/lib.rs`, `crates/k8x-app/capabilities/default.json` (only if needed), `ui/src/lib/bindings.ts` (generated).
Depends on 23-0 + 23-2b. design.md section 23-3. DoD: async command, no label arg or return, cap enforced, focus-existing, intent one-shot.

## 23-4 [Zone C] UI — cheap model (escalate Sonnet)
Allowed files: `ui/src/lib/window/clusterSwitch.ts` (+ test), `ui/src/lib/commands/registry.ts`, `ui/src/lib/commands/keybindings.ts` (+ pin tests, integrity-ack: registry 28 -> 29, switchNamespace key), `ui/src/App.tsx`, titlebar and settings components, strings, `ui/src/styles/*` tokens.
Planner writes `clusterSwitch.test.ts` (red) when scheduling this slice. Check: `just ui-check`. DoD: web demo shows button, per-window banner, stale tab for keepTabs.

## Open questions
OQ-1..OQ-10 with defaults: see design.md. OQ-4 (`mod+shift+n` already bound to `workbench.switchNamespace`) needs maintainer confirmation before 23-4.

## Opus provisional rulings (2026-11-16, interactive 060af4bf — maintainer ratifies per CS, no gate)

OQ-1..OQ-10: **all accepted as the proposed defaults in design.md**:
OQ-1 kill-on-close (re-attach deferred) · OQ-2 reload = stop all + unbind + disconnect if unused ·
OQ-3 keep `clusterId` as an assertion, binding is authority (param removal = follow-up) ·
OQ-4 `workbench.newWindow` takes `mod+shift+n`; `workbench.switchNamespace` moves to `mod+alt+n`
(23-4 must verify it is free; `keybindings.test.ts` change → integrity-ack) ·
OQ-5 UI warns at 4 windows, Rust hard cap 16, no setting · OQ-6 unbound window connects in place ·
OQ-7 shared cluster reconnect reuses the live connection · OQ-8 focus-or-open (unminimize + focus) ·
OQ-9 Rust sets title `k8x — <context>` truncated to 80 chars · OQ-10 keepTabs rebind stops old-cluster sessions; old tabs stale.
Integrity-ack pins: `SettingKey::ALL` 3→4, command registry 28→29.

### Opus provisional rulings on feature.md §9 (Q1–Q7)
- Q1 copy: cap error "Window limit reached (16). Close a window to open another."; stale tabs reuse the existing UXR-1 stale badge/text; setting label "On cluster switch" with options "Open in a new window" (newWindow) / "Switch this window, keep tabs" (keepTabs).
- Q2 the 4-window UI warning (OQ-5) is DEFERRED to a follow-up — no window-count IPC in CS-23; only the Rust hard cap 16 ships.
- Q3 banner/accent reads the existing `windowContext` / `cluster_connect` result — no new IPC.
- Q4/Q5 the 23-4 kickoff planner enumerates every `mod+shift+n` pin (keybindings/palette/cheatsheet tests) and records the stale-behaviour grep; changed pins → integrity-ack.
- Q6 design approval now covers 23-0..23-3; 23-4 red tests (`clusterSwitch.test.ts`) are written at its kickoff.
- Q7 single source of `ClusterSwitchPolicy` = generated `ui/src/lib/bindings.ts`; `clusterSwitch.ts` imports it.
