# Review 23-0 (Zone A) — security-reviewer (Fable 5.2), diff e996b3f..0d8ed75

VERDICT: APPROVE (Opus ratified). No BLOCKER.

## Findings
- MAJOR-1 (not blocking 23-0; MUST close in 23-3): `core:default` includes `core:event:allow-emit`/`allow-emit-to`.
  A compromised `cw-*` webview could emit fake `watch-batch` / `cluster-connect-progress` / `config-changed`
  to another window (UI listeners use target `Any`). Fix in 23-3: replace `core:default` with an explicit
  permission list without event emit; exact pin in `packaging.rs` (integrity-ack).
- MINOR-1: `core:default` also grants menu/tray/image/app defaults to every `cw-*` → fold into the 23-3 narrowing.
- MINOR-2: pin only locks the string `["core:default"]`, not its expansion → resolved by the explicit list in 23-3.
- MINOR-3: `ui/src/lib/settings/settings.ts` `isSettingsSnapshot` expects 3 keys → 4-key `config-changed` dropped
  (fail-stale; safety issue once a 2nd window exists). Slice 23-0d MUST merge before 23-3 and before integration.
  On a rejected payload, re-fetch via `config_get` instead of silently dropping.
- NIT-1: `known` duplicate-key list in `settings.rs` is hand-written → build from `SettingKey::ALL` or add a loop test (23-0d or CS-H2).
- NIT-2: `gen/schemas/capabilities.json` (generated) accepted; add it to the allowed files of 23-0 and 23-3.

## Binding requirements for 23-3
1. Explicit capability list without `core:event:allow-emit*`; exact pin.
2. Labels only from `WindowManager::allocate()`; check `is_valid_window_label` before `WebviewWindowBuilder::new`;
   `window_open` takes no label/URL from the client; URL fixed `WebviewUrl::App("index.html")`.
3. Guard test: window/webview builders appear in exactly one `k8x-app` file; no `cw-` literal outside `WINDOW_LABEL_PREFIX`.
4. Never add window/webview create, set-focus, close, destroy or set-title permissions; those are Rust-only.
5. No `remote` capability; `cw-*` never navigates outside `index.html`.
6. Labels never contain a cluster/context name; cluster-data events stay `emit_to(label)`; move UI listeners to
   `getCurrentWebviewWindow().listen` and keep the `subscriptionId` filter.
7. 23-0d merged first, with a test that a `confirmTypedDelete` broadcast is applied.
8. `MAX_WINDOWS` cap; one-shot intent per label, cleared on Destroyed; no cluster names in info logs.

## Implementer deviations (accepted)
Generated `capabilities.json` committed; capability description text changed; evidence in a separate commit (amend blocked).

## 23-0d review (Opus, Zone C) — 632e96a..8a6637c: APPROVE
- `isSettingsSnapshot` requires 4 keys + valid `windowOnClusterSwitch`; values derived from `Record<ClusterSwitchPolicy, true>` (drift-checked vs bindings).
- Rejected `config-changed` payload → re-fetch via `config_get`; only a valid snapshot is applied (no fail-open; spoofed payloads become a harmless refetch). Closes MINOR-3.
- tsc clean; ui-check 1759/1759; guard exit 0.
- Pins changed (integrity-ack, additions only): settings.test.ts ×4 (defaults/keys set, isSettingsSnapshot cases, mock store values, onSettingsChanged now expects 2 refetch `get` calls).
- Deferred to 23-4: Settings panel control for "On cluster switch" (use `CLUSTER_SWITCH_LABELS`).
