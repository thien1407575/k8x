# cs-23-window-per-cluster — UI/UX (slice 23-4, Zone C)

Sources: `design.md` §23-4 (frozen `decideClusterSwitch`, `workbench.newWindow`), `feature.md` (B1–B13), `tasks.md` (Opus rulings OQ-1..10 and Q1–Q7), existing `ui/src/App.tsx` titlebar block (`data-testid="titlebar"`, `ContextPicker`, `stale-label`), `ui/src/components/ContextPicker.tsx`, `ui/src/components/settings/SettingsPanel.tsx`. IPC: only `window_open(cluster|null)` → `{focusedExisting}`, `window_take_intent()`, existing `config_get`/`config_set`, existing `cluster_connect`. **No new IPC** (tasks.md Q2/Q3). Copy marked *(ruled)* is fixed by Opus Q1; other copy is *(proposed)*.

## 1. Placement
- **Titlebar** (existing `header[data-testid=titlebar]`, `App.tsx`): a "New window" icon button in the right cell (`pickerCell`), placed BEFORE `ContextPicker` in DOM order; a per-window **cluster banner** chip next to the logo/breadcrumb.
- **Command** `workbench.newWindow` (29th registry command, `agentAllowed:false`, `mutating:false`), key `mod+shift+n`, `when:"!terminalFocus"`; palette entry "New window". `workbench.switchNamespace` moves to `mod+alt+n` (OQ-4; free-check at 23-4 kickoff, tasks.md Q4/Q5).
- **Settings panel**: one new `SettingRow` (select) for `window.onClusterSwitch`, below existing rows.
- **Accent**: window-level accent on the titlebar (bottom border / banner chip) from design tokens; no hex literals.

## 2. Mockup
### 2.1 Bound window (dark or light; tokens switch via `data-theme`)
```
┌ titlebar ───────────────────────────────────────────────────────────────────────────────┐
│ k8x [ClusterBanner: ● prod-eu] Breadcrumb: prod-eu ▸ default ▸ Pods   [⧉ NewWindowButton] [ContextPicker v] [NamespacePicker] │
├══ accent line (token, per window binding) ══════════════════════════════════════════════┤
```
### 2.2 Unbound window (new empty window, reload — OQ-2)
```
│ k8x [ClusterBanner: No cluster]                          [⧉ NewWindowButton] [ContextPicker v] │
```
Main area shows the existing disconnected/empty state; ContextPicker is the call to action.
### 2.3 Settings row
```
│  On cluster switch              [ Open in a new window  v ]                                  │  SettingRow
```
### 2.4 Stale tab (keepTabs rebind X→Y)
Existing UXR-1 stale presentation is reused unchanged (`data-testid="stale-label"`, `text-warn`, App.tsx:3110). Banner shows Y; the stale tab keeps X's label, no live data.

## 3. Components
| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `ClusterBanner` (titlebar block in `App.tsx` or small component in `ui/src/components/shell/`) | this window's bound context from existing `windowContext` / `cluster_connect` result (Q3 — no new IPC); `null` ⇒ "No cluster" | Text + dot chip + accent token |
| `NewWindowButton` (titlebar) | none; onClick dispatches `workbench.newWindow` via registry (`source:"menu"`) | Opens empty window via `window_open(null)` |
| `ContextPicker` (`components/ContextPicker.tsx`, existing) | `contexts`, `value`, `onChange` → `selectContext` → `decideClusterSwitch` | Pick context; markup unchanged |
| `clusterSwitch.ts` (`ui/src/lib/window/`) | pure `(policy, boundCluster, target)` | Frozen decision function; `ClusterSwitchPolicy` imported from generated `bindings.ts` (Q7) |
| `SettingsPanel` / `SettingRow` (existing) | `config_get`/`config_set` key `window.onClusterSwitch` | 2-option select |
| `registry.ts` / `keybindings.ts` (`ui/src/lib/commands/`) | — | Command #29 + `switchNamespace` rebind |

## 4. States
- **unbound**: banner "No cluster" + ContextPicker; neutral accent token.
- **connecting**: existing connect/auth-wait UX; banner never shows the target before the connect succeeds.
- **bound (ok)**: banner = this window's context name; accent per window.
- **picking in a bound window**: `newWindow` → `window_open(target)`, current window unchanged; `focusedExisting:true` ⇒ no UI change, no error (B12). `keepTabs` → in-place `cluster_connect`, old tabs stale (B4/B5).
- **error: cap** (`window_open` fails at 16 windows): static message *(ruled)* "Window limit reached (16). Close a window to open another." on the existing error surface; current window unchanged (B13).
- **error: invalid input**: static `IpcError::Invalid` text; no cluster name echoed.
- **stale tab**: existing UXR-1 stale badge/text *(ruled, Q1)*; mismatch IPC error shown as the static text "this tab belongs to another cluster — reopen it in the window for that cluster"; no retry.
- **4-window warning (B10)**: **DEFERRED** (Q2) — no window-count IPC in CS-23; only the Rust hard cap 16 ships; no toast is built in 23-4.
- Loading / long data: unchanged; this change adds no lists.

## 5. Interaction
- Mouse: NewWindowButton click; ContextPicker select; Settings select.
- Keyboard: `Ctrl/Cmd+Shift+N` → new window (not while a terminal is focused); `Ctrl/Cmd+Alt+N` → switch namespace; palette "New window". NewWindowButton is a `<button>` in tab order after the breadcrumb and before ContextPicker (verify against `App.shell*.test.tsx` focus-order pins at kickoff).
- Focus: the new OS window takes focus (Rust); the old window keeps its focus owner.
- Settings copy *(ruled)*: label "On cluster switch"; options "Open in a new window" (`newWindow`, default) / "Switch this window, keep tabs" (`keepTabs`); option values are the frozen setting values.
- No agent entry point.

## 6. Accessibility
- NewWindowButton: SVG icon (`aria-hidden`), `aria-label="New window"`, tooltip "New window" + platform shortcut label.
- ClusterBanner: text always present (never colour-only); accent is additive; tokens must keep contrast in light and dark.
- Settings select: native `<select>` with associated label.
- Stale state: textual badge (existing), not colour-only.

## 7. Untrusted content rendering
Context/cluster names (banner, tooltip, tabs) render as React text only, truncated with ellipsis, full name in `title`. Error texts are static and never echo cluster names or labels (feature.md §6, B22). The UI never reads or sends a window label.

## 8. Test & evidence mapping
- Unit (red tests written at 23-4 kickoff, Q6): `ui/src/lib/window/clusterSwitch.test.ts` — B1 (unbound ⇒ `connectInPlace`, both policies), B2 (`noop`), B3 (`openOrFocusWindow`), B4 (`rebindInPlace{staleFrom}`).
- Pin updates (integrity-ack): `keybindings.test.ts`, registry count 28→29, palette/cheatsheet label pins for `mod+shift+n`→`mod+alt+n` (B7; Q4).
- Existing stale/UXR-1 tests in `App.shell*.test.tsx`, `App.live.test.tsx`, `App.inspector.test.tsx` must keep passing (Q5).
- Evidence: EVD-cs23-1 (video ≤ 90 s, 2 real windows, own banner/accent, closing one keeps the other's watch; B6, B9, B11–B13); EVD-cs23-2 (Settings select, keepTabs stale, newWindow flow; B1, B3–B5, B8). Light + dark. Deferred to the CS demo (DECISIONS #32; batched review).

## 9. Out of scope / open questions
- Out of scope: 4-window warning toast (Q2), window-count IPC, window label in UI, Fleet window, restore multi-window, tray, agent controls; everything in feature.md §8.
- Not done: self-check against `docs/agent/ui-quality-checklist.md` `[doc]` items was not run in this revision; planner to confirm at 23-4 kickoff.
- Open: exact `ClusterBanner` home (inline in `App.tsx` vs new component) is left to the implementer within allowed files.
- Open: `data-testid`s for banner / new-window button are not pinned by any test yet; planner freezes them when writing the 23-4 red tests.
