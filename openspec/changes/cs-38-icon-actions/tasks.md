# CS-38 — Tasks: icon-first action buttons

Spec: `design.md` (frozen: section 2 icons, section 3 `IconButton`, section 4 per-button decisions), `specs/icon-actions/spec.md`, `ui-ux.md`, `feature.md`. Branch per slice from `ai/cc/cs-38-icon-actions`. Acceptance tests are planner-owned and **READ-ONLY**: do not edit them to pass; escalate after 2 CI failures. No new dependencies. Never edit existing tests; a failing existing test that queries removed visible text goes to Integrity-ack below, it is not edited by the implementer.

Rules for every slice:
- Convert only buttons marked I / IT in `design.md` section 4.1 for that slice. Anything marked K stays byte-identical.
- The accessible name of a converted button equals its old visible text (or its existing `aria-label`). Keep every `data-testid`, handler, `aria-pressed`, `aria-expanded`, `disabled` logic and safe-cluster wiring.
- Use `IconButton` (after 38-1). Do not inline new `<svg>`; add drawings only to `Icon.tsx` (38-1).
- Lane `ui`: the slice diff may only contain paths under `ui/` and `openspec/changes/cs-38-icon-actions/`; never `ui/src/lib/bindings.ts`, `ui/package.json`, `ui/pnpm-lock.yaml`.
- `App.tsx` is a hot file: only slice 38-2 edits it; no parallel change may touch it.

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Blocking? |
|---|---|---|---|---|---|
| 38-1 Icons + IconButton | C | ui | Sonnet `implementer` | red tests | yes (defines the interface later slices use) |
| 38-2 Shell, App.tsx toolbar and Inspector header buttons | C | ui | Sonnet | 38-1 | no |
| 38-3 Lists and resource rows | C | ui | Sonnet | 38-1 | no |
| 38-4 Inspector body, port-forward, topology | C | ui | Sonnet | 38-1 | no |
| 38-5 Logs, Helm, YAML, Settings | C | ui | Sonnet | 38-1 | no |

38-2..38-5 are file-disjoint and can queue one after another on the single UI lane; none edits another's files. 38-2 alone owns `App.tsx`.

## 38-1 — Icons and IconButton

Allowed files:
- `ui/src/components/icons/Icon.tsx` (append 25 names + drawings, design section 2; existing names/drawings untouched)
- `ui/src/components/icons/IconButton.tsx` (replace the stub body; exports frozen in design section 3)
- `ui/src/components/mutation/ResourceActions.tsx` (only: `SafeReason` ad-hoc lock `<svg>` -> `<Icon name="lock" />`; no other change)
- `ui/src/components/statusbar/SafeClusterItem.tsx` (only: ad-hoc lock svg -> `<Icon name="lock" />`)

Tasks:
- [x] 1.1 Add the 25 drawings to `Icon.tsx`; `ICON_NAMES` = existing 13 + 25 in the order of design section 2; each drawing distinct and under the contract.
- [x] 1.2 Implement `IconButton` per design section 3 (class constants, `safe`, `text`, passthrough, `forwardRef`, spread-before-computed attributes). `ICON_BUTTON_SAFE` must equal `SAFE_DISABLED_CLASS` (value copied, no import cycle).
- [x] 1.3 Replace the two ad-hoc lock svgs by `<Icon name="lock" />`; keep sizes/classes (`className="shrink-0 text-info"`).

Checks: `just ui-check` (vitest `src/components/icons`), `just guard`.

DoD: `IconButton.test.tsx`, `Icon.cs38.test.tsx` green; existing icon, `SafeReason`, `SafeClusterItem` tests green; `Icon.test.tsx` "has the frozen name set" is the ONLY existing test allowed to fail until the planner replaces it (Integrity-ack I-1): report it, do not edit it.

## 38-2 — Shell, App toolbar, Inspector header (hot file App.tsx)

Allowed files:
- `ui/src/App.tsx` (only the buttons in design 4.1 rows marked 38-2: density-toggle, refresh-pods, object-inspector-yaml, object-inspector-copy, terminal-new, the three "Back to tabs")
- `ui/src/components/shell/NewTerminalButton.tsx`, `ui/src/components/shell/MainSplit.tsx`, `ui/src/components/shell/NewWindowButton.tsx`, `ui/src/components/shell/SettingsButton.tsx`

Tasks:
- [x] 2.1 App.tsx buttons -> `IconButton` (`refresh-pods` keeps the `Refresh` / `Refresh (busy)` name and `disabled` logic; `density-toggle` keeps `aria-pressed`; `object-inspector-yaml` keeps title `Open YAML (y)`).
- [x] 2.2 `NewTerminalButton` -> `IconButton icon="terminal" label="New terminal"`, `shortcut`, `aria-keyshortcuts`, safe title unchanged (`title={SAFE_REASON}` override when gated), `disabled` passthrough.
- [x] 2.3 `MainSplit` Unsplit -> icon-only `unsplit`; `NewWindowButton`/`SettingsButton` -> `IconButton` with `new-window` / `settings` (same test ids, names, titles).

Checks: `just ui-check`, `just guard`.
DoD: `iconActions.test.tsx` area "shell" green; existing tests green except the Integrity-ack rows I-4a/I-4b (NewTerminalButton, App.newTerminal), which are reported.

## 38-3 — Lists and resource rows

Allowed files:
- `ui/src/components/FilterBar.tsx`, `ui/src/components/PodsTable.tsx`, `ui/src/components/PodsUsageTable.tsx`, `ui/src/components/ResourceTable.tsx`
- `ui/src/components/mutation/ResourceActions.tsx` (Delete…/Scale…/Restart… -> `IconButton` with `text` + `safe`; `SafeReason`, `useSafeNudge`, denied/protected reasons untouched)

Tasks:
- [x] 3.1 FilterBar `copy-kubectl`, PodsTable Logs row button, PodsUsageTable Dismiss, ResourceTable Wide and Refresh -> icon-only.
- [x] 3.2 ResourceActions three launchers -> icon + text (`text` equals the old label, so `textContent` stays `Delete…` / `Scale…` / `Restart…`); `safe` replaces the inline gate attributes; behaviour byte-identical.

Checks: `just ui-check`, `just guard`.
DoD: area tests "lists" green; `ResourceActions.test.tsx`, `ResourceActions.safe.test.tsx`, `ResourceActions.clusterScoped.test.tsx`, `AppWiring.test.tsx` green unmodified; PodsTable.logs I-2 reported.

## 38-4 — Inspector body, port-forward, topology

Allowed files:
- `ui/src/components/inspector/InspectorView.tsx`, `ui/src/components/inspector/InspectorEnvironment.tsx`, `ui/src/components/inspector/InspectorHistory.tsx`, `ui/src/components/inspector/InspectorPodConfig.tsx`
- `ui/src/components/inspector/frame/InspectorFrame.tsx`
- `ui/src/components/inspector/object/ConfigMapSection.tsx`, `ui/src/components/inspector/object/SecretSection.tsx`, `ui/src/components/inspector/object/ObjectBody.tsx`
- `ui/src/components/portForward/PortForwardList.tsx`, `ui/src/components/topology/TopologyPanel.tsx`

Tasks:
- [x] 4.1 Inspector header shell/copy-name, container Logs/Shell rows (new names `Logs of container {name}`, `Shell in container {name}`), env/config/secret Copy, PromQL copy, section Refresh buttons, topology Refresh.
- [x] 4.2 Port-forward: ObjectBody forward row (Copy/Copied, Stop, Restart, Dismiss), headers as icon + text (`Port-forward`), per-port button; PortForwardList Copy address (state names kept), Stop, Dismiss.

Checks: `just ui-check`, `just guard`.
DoD: area tests "inspector" green; existing role+name tests (`Copy address`, `/Copied/`, `/Copy failed/`, `Stop`, `Dismiss`, `Start`, `/^copy/i`) green unmodified; `InspectorView.podSpec.test.tsx` Copy name I-3 reported.

## 38-5 — Logs, Helm, YAML, Settings

Allowed files:
- `ui/src/components/logs/LogsView.tsx`
- `ui/src/components/helm/ManifestDocs.tsx`, `ui/src/components/helm/ReleasesTable.tsx`
- `ui/src/components/yaml/ApplyDocuments.tsx`, `ui/src/components/yaml/ManifestEditor.tsx`
- `ui/src/components/settings/SettingsPanel.tsx`, `ui/src/components/settings/SettingRow.tsx`, `ui/src/components/settings/ClustersSection.tsx`

Tasks:
- [x] 5.1 Logs toolbar: Previous container, Follow, Wrap lines, Show timestamps, Regular expression, Restart -> icon-only (`aria-pressed` kept, constant names). `Load older` and `N new lines` stay text.
- [x] 5.2 Helm Refresh, Open in editor; ApplyDocuments Close; ManifestEditor Close tab; Settings Reset buttons -> icon-only with their existing names.

Checks: `just ui-check`, `just guard`.
DoD: existing `LogsView.test.tsx`, helm, yaml and settings tests green unmodified; one planner-added render test per area exists (OQ-7) and is green.

## Integrity-ack (planner-owned replacements; implementers never edit tests)

Each row is a pinned assertion that stops being true by design. The planner replaces it in a separate `test(cs-38): ... [integrity-ack]` commit approved by Claude Opus before the slice merges.

| ID | Test | Current assertion | Proposed replacement |
|---|---|---|---|
| I-1 | `ui/src/components/icons/Icon.test.tsx:23-37` | `ICON_NAMES` `toEqual` the 13 names | `expect(ICON_NAMES.slice(0, 13)).toEqual([...same 13])` and `expect(ICON_NAMES).toHaveLength(13 + 25)`. Not a security contract (01-workflow pin rule), so planner-eligible. |
| I-2 | `ui/src/components/PodsTable.logs.test.tsx:27` | `target.textContent` is `"Logs"` | `textContent` is `""` and the button contains `svg[data-icon="logs"]`; the name check on line 25 stays |
| I-3 | `ui/src/components/inspector/InspectorView.podSpec.test.tsx:285` | `button.textContent` is `"Copy name"` | `aria-label` is `"Copy name"` and `textContent` is `""` |
| I-4a | `ui/src/components/shell/NewTerminalButton.test.tsx:17` and `:58` | `textContent` contains / trims to `"Terminal"` | `aria-label` is `"New terminal"`, `textContent` is `""`, `svg[data-icon="terminal"]` present; test title on line 12 ("visible text Terminal") reworded |
| I-4b | `ui/src/App.newTerminal.test.tsx:115` | `term.textContent` contains `"Terminal"` | `term.getAttribute("aria-label")` is `"New terminal"` |

`ui/src/App.terminal.test.tsx:122` is a tab title, not the button: unaffected. If a slice's `just ui-check` shows any other existing test failing because it reads removed visible text, the implementer stops, lists it here with `file:line`, and escalates; they do not edit it.

## Open questions (planner)

| ID | Question | Recommended answer |
|---|---|---|
| OQ-1 | #57 keeps text for destructive confirmations ("Delete, Drain"). Are the **Scale… and Restart… launchers** icon-only (as the maintainer's list suggests) or icon + text? | **Icon + text for all three** (`delete`/`scale`/`restart`): the text keeps the "opens a confirmation" `…` cue and no existing test changes. If the maintainer wants icon-only for Scale/Restart: flip two rows in design 4.1 and add Integrity-ack rows for `ResourceActions.test.tsx:39-43` and `AppWiring.test.tsx:220-228` (textContent pins). |
| OQ-2 | Convert BulkBar (Delete/Restart/Cordon/Clear/Stop), Rollout panel, NodeActions and ApplyDocuments/ManifestEditor actions? | **No, keep text** (consequential or confirm-path actions, class C). Revisit after the demo. |
| OQ-3 | Native `title` shows no tooltip on keyboard focus. Add a CSS-only focus tooltip? | **No in CS-38**; native `title` + `aria-label` meet #57. Record as a CS-H2 candidate (`data-tip` + `:focus-visible::after` in `index.css`). |
| OQ-4 | Keep `Columns` and `Namespaces (n)` as text? | **Yes** (K7): they open menus and show state; no unambiguous glyph. |
| OQ-5 | 5 slices vs the 2-3 guideline? | **Keep 5** (each under ~600 changed lines, file-disjoint, App.tsx isolated). 38-3 and 38-4 could merge if the queue prefers. |
| OQ-6 | Secret Reveal/Hide stays text? | **Yes**: sensitive action, and it keeps the existing `textContent` pin. |
| OQ-7 | Render tests for LogsView, the App.tsx toolbar, Helm, YAML and Settings buttons are not in this red pass (heavy fixtures). | **Accepted**: this pass covers IconButton, the 25 icons, shell, lists, inspector rows and port-forward lists. The planner adds one render test per remaining area at the start of the slice that converts it (38-2 App toolbar, 38-5 Logs/Helm/YAML/Settings), committed `[red]` before the implementer starts; existing tests plus `just ui-check` guard regressions meanwhile. |
