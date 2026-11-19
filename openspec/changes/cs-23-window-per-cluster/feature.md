# cs-23-window-per-cluster — Feature description

- Surfaces: UI (slice 23-4 is the only slice built from this document; backend slices 23-0..23-3 are context, see §8)
- Depends on: CS-21 (merged in `p1-integration` @ f2f0a93); slices 23-0 (setting schema), 23-2a/2b (binding, lifecycle), 23-3 (`window_open`, `window_take_intent`) must be merged before 23-4 (design.md "23-4 depends on 23-3"; tasks.md order)
- Source of truth: `proposal.md`, `design.md` (frozen interfaces: `decideClusterSwitch`, `workbench.newWindow`, `window_open`, `window_take_intent`), `specs/window-per-cluster/spec.md`, `tasks.md` (Opus rulings OQ-1..10, 39bb9a4). Tests: `crates/k8x-core/tests/window_manager.rs` (17 tests, committed red, slice 23-1). **No committed test exists yet for 23-4** (`ui/src/lib/window/clusterSwitch.test.ts` is written by the planner when the slice is scheduled — tasks.md 23-4); UI behaviours therefore map to that planned test and to evidence items.

## 1. Goal

A user can open each cluster in its own independent window (prod ∥ staging) from a New window button/command, choose in Settings whether picking another cluster in a bound window opens/focuses another window (`newWindow`, default) or switches in place keeping old tabs as stale (`keepTabs`), and always sees which cluster a window is on through a per-window banner and accent.

## 2. Users & entry points

- Who: cluster operator / developer using the desktop app. AI agents get **no** entry point (`workbench.newWindow` is `agentAllowed:false`; DECISIONS #34; design.md principle 5).
- Entry points (design.md §23-4):
  - Titlebar "New window" icon button (SVG, DECISIONS #36, `aria-label`, tooltip with the shortcut).
  - Command `workbench.newWindow` (the 29th registry command, `agentAllowed:false`, `mutating:false`), default key `mod+shift+n`, `when:"!terminalFocus"`; handler calls IPC `window_open(null)`.
  - Settings page: select for `window.onClusterSwitch` (read/write through existing `config_get`/`config_set`).
  - `ContextPicker` selection → `decideClusterSwitch(policy, boundCluster, target)` in `ui/src/lib/window/clusterSwitch.ts`.
  - On mount: IPC `window_take_intent` (one-shot) to receive a suggested context in a window created by `window_open`.

## 3. Behaviour (numbered, testable)

Test column: `T-planned` = `ui/src/lib/window/clusterSwitch.test.ts` (not yet committed; planner writes it red, tasks.md 23-4). `EVD` ids are from design.md "Evidence plan".

### 3.1 UI behaviours (built in 23-4)

B1. Given a window bound to no cluster, when the user picks any context (any policy), then the window connects in place: `decideClusterSwitch(_, null, t)` = `{kind:"connectInPlace"}` (OQ-6, spec "Cluster switch policy").   → test: T-planned; EVD-cs23-2
B2. Given a window bound to cluster X and the user picks X again, then nothing happens: `{kind:"noop"}` (design.md frozen type, any policy).   → test: T-planned
B3. Given policy `newWindow` and a window bound to X, when the user picks Y ≠ X, then `{kind:"openOrFocusWindow", cluster:Y}`: the UI calls `window_open(Y)` and the current window stays on X (spec scenario "newWindow policy").   → test: T-planned; EVD-cs23-2
B4. Given policy `keepTabs` and a window bound to X, when the user picks Y ≠ X, then `{kind:"rebindInPlace", staleFrom:X}`: the window connects to Y in place and all tabs holding X are marked `stale` (UXR-1).   → test: T-planned; EVD-cs23-2
B5. Given tabs marked stale after B4, when a stale tab issues a cluster IPC, then the backend returns the static mismatch error and the UI shows the stale state without retrying; no data of the new cluster is rendered under the old tab/banner (design.md §23-4 "App.tsx"; spec "Stale tab after rebind"). Stale tab content is limited to what was already rendered (OQ-10).   → manual: EVD-cs23-2 (+ existing stale tests must keep passing, §9-Q5)
B6. Given the user presses `mod+shift+n` (Ctrl+Shift+N / Cmd+Shift+N) outside a focused terminal, or clicks the titlebar button, then an empty unbound window opens showing "No cluster" + ContextPicker (OQ-4 ruling; design.md §23-4).   → manual: EVD-cs23-1; keybinding pins in `keybindings.test.ts` (integrity-ack)
B7. Given the command registry, then it contains 29 commands including `workbench.newWindow` with `agentAllowed:false`, and `workbench.switchNamespace` is rebound from `mod+shift+n` to `mod+alt+n` (OQ-4 ruling; 23-4 must first verify `mod+alt+n` is free). Pin updates (registry 28→29, `switchNamespace` key) require the `integrity-ack` label (tasks.md 23-4).   → test: updated pin tests `ui/src/lib/commands/keybindings.test.ts` + registry count test (integrity-ack)
B8. Given Settings, then `window.onClusterSwitch` is a 2-option select (`newWindow` default, `keepTabs`); changing it persists via `config_set` and applies to the next cluster pick in every window. An unknown stored value is read as the default with a warning (parser behaviour from 23-0).   → manual: EVD-cs23-2
B9. Given any window, then it shows a cluster banner and an accent derived from **that window's own** binding (prod accent via design tokens, no hex literals); an unbound window shows banner "No cluster" and the ContextPicker (design.md §23-4).   → manual: EVD-cs23-1
B10. **DEFERRED to a follow-up (Q2 ruling, tasks.md).** The 4-window UI warning (OQ-5) is not built in CS-23: there is no window-count IPC. Only the Rust hard cap (16) ships, covered by B13; there is no setting.   → none in CS-23
B11. Given a window just created by `window_open(cluster)`, when it boots, then it calls `window_take_intent`; a returned context triggers the normal `cluster_connect` flow (auth-wait UX unchanged), `null` leaves the window unbound (design.md §23-3/§23-4).   → manual: EVD-cs23-1
B12. Given `window_open` returns `focusedExisting:true` (a window already bound to that cluster, possibly minimized — OQ-8), then the UI creates nothing and shows no error; the existing window is brought to front by Rust.   → manual: EVD-cs23-1
B13. Given `window_open` fails because the cap is reached, then the UI shows the static error (§6) and the current window is unchanged (spec "Cap reached").   → manual: EVD-cs23-1

### 3.2 Backend invariants the UI relies on (built in 23-1..23-3; NOT built in 23-4)

These map every committed acceptance test (`crates/k8x-core/tests/window_manager.rs`) to a B-item. They are listed so the UI contract is complete; the implementer of 23-4 must not touch them.

B14. Labels: only `main` and canonical `cw-<n>` are valid; client can never choose a label.   → test: `only_main_and_canonical_cw_labels_are_valid`
B15. `main` registers exactly once and is known afterwards; can be re-registered after removal.   → test: `register_main_is_once_and_makes_main_known`, `a_removed_main_can_be_registered_again_but_cw_labels_stay_monotonic`
B16. New window labels are monotonic and never reused, even after windows close (spec "Label never reused").   → test: `allocate_is_monotonic_and_labels_are_never_reused`, `a_removed_main_can_be_registered_again_but_cw_labels_stay_monotonic`
B17. The window cap counts registered windows; a failed allocation consumes no label (basis of B13).   → test: `cap_counts_registered_windows_and_a_failed_allocate_consumes_no_label`
B18. Unknown windows cannot bind, unbind or resolve.   → test: `unknown_window_cannot_bind_unbind_or_resolve`
B19. Invalid cluster ids (empty, >253 chars, control characters) cannot be bound.   → test: `bind_rejects_invalid_cluster_ids`
B20. A window binds to one cluster and `resolve` returns it for a matching claim.   → test: `first_bind_and_resolve_round_trip`
B21. A claim for another cluster is rejected (F1; basis of B5).   → test: `resolve_rejects_a_claim_for_another_cluster_f1`
B22. Error messages never echo cluster ids or labels (basis of §6/§7).   → test: `window_errors_never_echo_cluster_ids_or_labels`
B23. Two windows may share one cluster (shared connection; OQ-7).   → test: `two_windows_may_share_one_cluster`
B24. Rebinding to the same cluster is idempotent and never orphans.   → test: `rebind_same_cluster_is_idempotent_and_never_orphans`
B25. Rebinding to another cluster reports the previous cluster and whether it is orphaned (basis of B4 / OQ-10; old claims die atomically).   → test: `rebind_to_another_cluster_reports_previous_and_orphan_state`
B26. `unbind` keeps the window registered and is idempotent (basis of reload fail-closed, OQ-2).   → test: `unbind_keeps_the_window_registered_and_is_idempotent`
B27. Unbinding one of several sharers does not orphan the cluster (closing one window keeps the other's connection).   → test: `unbind_of_one_sharer_does_not_orphan_the_cluster`
B28. Removing a window releases its binding; only the last one orphans the cluster.   → test: `remove_window_releases_the_binding_and_only_the_last_one_orphans`
B29. `remove_window` is idempotent and ignores unknown labels.   → test: `remove_window_is_idempotent_and_ignores_unknown_labels`

Test coverage check: 17/17 tests in `window_manager.rs` appear above (B14–B29; `a_removed_main…` under B15/B16). B-items without a committed test: B1–B13 (T-planned / EVD).

## 4. Flows

Main flow — `newWindow` policy:
1. User, in window W1 bound to `kind-a`, picks `kind-b` in ContextPicker.
2. UI calls `decideClusterSwitch("newWindow", "kind-a", "kind-b")` → `openOrFocusWindow`.
3. UI calls `window_open("kind-b")`. Rust either focuses an existing `kind-b` window (`focusedExisting:true`) or allocates `cw-<n>` and creates it.
4. New window boots, `window_take_intent` returns `kind-b`, window runs `cluster_connect` (auth-wait UX as today); title is set by Rust (OQ-9).
5. W1 is untouched and stays on `kind-a`.

Alternative — `keepTabs`: 1–2 as above → `rebindInPlace{staleFrom:"kind-a"}` → UI runs `cluster_connect("kind-b")` in the same window; Rust stops this window's `kind-a` resources before the new binding takes effect (OQ-10); tabs of `kind-a` become stale.

Alternative — empty window: New window button/`mod+shift+n` → `window_open(null)` → unbound window with "No cluster" banner → user picks context → `connectInPlace` (B1).

Alternative — cap reached / 4-window warning: B13 / B10.

Reload of a window: Rust unbinds fail-closed and stops everything the window owned (OQ-2); the reloaded UI starts unbound ("No cluster" + ContextPicker, or `window_take_intent`). Reload therefore means reconnect (may re-run the exec auth plugin). No cancel/Ctrl+C semantics are added by this change; cancel of a pending connect is existing `cluster_connect` behaviour (window close stops pending connects, design.md §23-2b).

## 5. States & data

| State | Trigger | What user sees | IPC error |
|---|---|---|---|
| unbound | new empty window; reload (OQ-2) | banner "No cluster" + ContextPicker | — |
| connecting | `cluster_connect` after pick/intent | existing connect progress / auth-wait UX | — |
| ok (bound) | connect succeeded | per-window banner + accent of this window's cluster | — |
| stale tab | `keepTabs` rebind from X to Y | tab keeps X's `clusterId` and context label, marked `stale`; no live data | static mismatch (`Invalid`/`NotFound`) |
| warning | ≥ 4 windows | **deferred (Q2)** — not built in CS-23 | — |
| error: cap | 16 windows | static cap message (§6), nothing opens | `IpcError::Invalid` (static) |
| error: invalid input | `window_open` with invalid cluster string (`validate_arg`, ≤ `MAX_CONTEXT_LEN`) | static error | `IpcError::Invalid` |
| error: unreachable / auth / forbidden on connect | existing `cluster_connect` errors | unchanged from CS-21 behaviour | unchanged |

Data: `window.onClusterSwitch` ∈ {`newWindow`,`keepTabs`}, default `newWindow`; binding is Rust-owned, the UI never sends or chooses a window label.

## 6. Errors & messages

- Mismatch (stale tab, cross-window id): "this tab belongs to another cluster — reopen it in the window for that cluster" (design.md §23-2a.3; static, never contains the cluster name).
- Banner for unbound window: "No cluster" (design.md §23-4).
- Button: "New window" (`aria-label` and tooltip; tooltip appends the platform shortcut label).
- Cap reached (Q1 ruling, tasks.md): "Window limit reached (16). Close a window to open another."
- Stale tabs: reuse the existing UXR-1 stale badge/text (`data-testid="stale-label"`); no new string.
- Settings (Q1 ruling): label "On cluster switch"; options "Open in a new window" (`newWindow`) / "Switch this window, keep tabs" (`keepTabs`).
- 4-window warning: deferred (Q2), no string. Full UI copy/layout: `ui-ux.md`.
- Mapping: `WindowError::{ClusterMismatch,NotBound,UnknownWindow}` → `IpcError::Invalid`/`NotFound` with static text; `TooManyWindows` → `IpcError::Invalid` static. Errors never echo cluster names, labels, tokens or request bodies.

## 7. Security & privacy notes

- All values from the webview (`cluster`, `clusterId`) are untrusted; the binding in Rust is the authority (design.md principle 2). The UI must not rely on its own `decideClusterSwitch` for security — it only chooses UX.
- No agent path: `workbench.newWindow` is `agentAllowed:false`; `window_open` is not registered for agents/MCP (DECISIONS #34).
- The UI never passes or reads a window label; `window_open` returns only `focusedExisting` (no label).
- Do not log cluster names at info level in new UI/Rust code (design.md §23-3 threat model); the new-window URL carries no cluster (no query/hash).
- Stale tabs must never render data of the new cluster under the old banner (design.md threat table, "Tab stale").
- Banner/accent use design tokens (no hex), per design.md §23-4.

## 8. Out of scope

Everything listed in `proposal.md` "Ngoài phạm vi": Fleet window, restore multi-window / `window.restorePrevious`, tray menu, agent pause, Sessions panel/re-attach (W5/W7; OQ-1 kill-on-close), "Open in other window", pop-out/re-dock, per-window `layout.json`, `windows.maxParallel` setting (OQ-5), `k8x://` deep link, MCP/ACP, window position persistence. Also out of scope for slice 23-4 specifically: any Rust/Zone A/B change (slices 23-0..23-3: capability, `SettingKey`, `WindowManager`, `resolve_cluster`, lifecycle, `window_open`, title setting by Rust, `clusterId` parameter removal (OQ-3)); a "force reconnect" flag (OQ-7); keeping old-cluster terminal/exec/port-forward sessions alive after rebind (OQ-10).

Allowed files for 23-4 (tasks.md): `ui/src/lib/window/clusterSwitch.ts` (+ test), `ui/src/lib/commands/registry.ts`, `ui/src/lib/commands/keybindings.ts` (+ pin tests), `ui/src/App.tsx`, titlebar and settings components, strings, `ui/src/styles/*` tokens.

## 9. Spec conflicts / open questions

All of Q1–Q7 are **RESOLVED** by the Opus rulings at the end of `tasks.md` ("Opus provisional rulings on feature.md §9"). Full UI detail: `ui-ux.md`.

- Q1 RESOLVED — copy fixed: cap error "Window limit reached (16). Close a window to open another."; stale tabs reuse the existing UXR-1 stale badge/text; Settings label "On cluster switch", options "Open in a new window" (`newWindow`) / "Switch this window, keep tabs" (`keepTabs`). Applied in §6.
- Q2 RESOLVED — the 4-window UI warning (OQ-5) is DEFERRED to a follow-up; no window-count IPC in CS-23; only the Rust hard cap 16 ships. B10 marked deferred.
- Q3 RESOLVED — banner/accent read the existing `windowContext` / `cluster_connect` result; no new IPC.
- Q4 RESOLVED (procedure) — the 23-4 kickoff planner enumerates every `mod+shift+n` pin (`keybindings.ts:41`, `keybindings.test.ts`, palette/cheatsheet tests) and checks `mod+alt+n` is free; changed pins need the `integrity-ack` label.
- Q5 RESOLVED (procedure) — the same kickoff records the `stale`/UXR-1 grep over `App.shell*.test.tsx`, `App.live.test.tsx`, `App.inspector.test.tsx`; existing behaviour must be preserved.
- Q6 RESOLVED — design approval covers 23-0..23-3 only; 23-4 red tests (`clusterSwitch.test.ts`) are written at its kickoff. B1–B4 map to that planned test; B5–B9, B11–B13 rely on EVD.
- Q7 RESOLVED — single source of `ClusterSwitchPolicy` is the generated `ui/src/lib/bindings.ts`; `clusterSwitch.ts` imports it.
