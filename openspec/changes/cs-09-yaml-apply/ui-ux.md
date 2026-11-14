# cs-09-yaml-apply — UI/UX

Sources: `design.md` §2, §4 (frozen ids/strings), `feature.md` (B-items), `docs/vi/design/ui-shell.md` §3 (activity/stale rule), §6.3 (keys),
§7 (state matrix), §9 (untrusted content), `docs/agent/ui-quality-checklist.md` `[doc]` items. No IPC command or field outside design.md §3.2/§4.1.
Editor = `<textarea>` + TS line diff; text format = JSON (Q1/Q2 pending — YAML text and Monaco are follow-ups, §9).

## 1. Placement

- Activity kind `yaml` (closed enum, ui-shell §3) in the **main** zone; title `YAML · pod/<name>`; pinned to the window's cluster + the pod's namespace at open time.
- Open: `y` on a selected pod row (`tableFocus`, ui-shell §6.3 `resource.yaml` row) or palette `Edit YAML` (`resource.editYaml`). Pressing `y` again for the same pod focuses the existing tab (design §4.3 "opens (or focuses)").
- Pods table only (D3). Generic `ResourceTable` keeps "YAML (y) is not available yet".

## 2. Mockup

Main state (editable, after load). Regions are labelled with component names.

```
┌ main zone ───────────────────────────────────────────────────────────────┐
│ [Workloads] [YAML · pod/api-7d9f ✕]                         (ActivityTabs)│
├──────────────────────────────────────────────────────────────────────────┤
│ ManifestEditor  id=manifest-editor                                       │
│ ┌ ManifestToolbar ────────────────────────────────────────────────────┐  │
│ │ pod/api-7d9f · ns shop · cluster kind · JSON      [ Review changes ]│  │
│ │                               (disabled: "Edit the text to review") │  │
│ └─────────────────────────────────────────────────────────────────────┘  │
│ ┌ manifest-text (<textarea>, mono, spellcheck off) ───────────────────┐  │
│ │ {                                                                   │  │
│ │   "apiVersion": "v1",                                               │  │
│ │   "kind": "Pod",                                                    │  │
│ │   "metadata": { "name": "api-7d9f", "namespace": "shop", … }        │  │
│ │ }                                                                   │  │
│ └─────────────────────────────────────────────────────────────────────┘  │
│ ManifestStatusArea (role=status) — empty                                 │
└──────────────────────────────────────────────────────────────────────────┘
```

All other states are drawn in §4.

## 3. Components

| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `ManifestEditor` (`ui/src/components/yaml/ManifestEditor.tsx`) | `{clusterId, target, loadManifest?, dryRun?, apply?, locked?: string \| null}`; defaults = adapter `viewManifest`/`dryRunManifest`/`applyManifest` (`ui/src/lib/manifest/manifest.ts`) | state machine, root `manifest-editor`; `locked` = stale-tab lock (design §4.3 suggestion) |
| Toolbar (inside `ManifestEditor`) | object label, single `Review changes` button (`manifest-review`) | Review enable/disable + reason text |
| Textarea (`manifest-text`) | view/applied text | edit; `readOnly` when `!editable` or locked; spellcheck/autocorrect/autocapitalize off |
| `ManifestDiff` (`ManifestDiff.tsx`) | `lineDiff(live, result)` | `manifest-diff`, items `manifest-diff-line` with `data-op` = same/add/del |
| `ManifestNote` (`ManifestNote.tsx`) | kind + text | `manifest-readonly`, `manifest-no-changes`, `manifest-too-large`, stale note |
| `ManifestConflicts` (`ManifestConflicts.tsx`) | `conflicts` → `conflictText` | `manifest-conflicts`, `manifest-force` |
| `ManifestInvalid` (`ManifestInvalid.tsx`) | `causes` → `invalidText` | `manifest-invalid` |
| `ConfirmPanel` (`ConfirmPanel.tsx`) | title, body, ok/cancel labels, ids | inline (no portal) `role="dialog"` for Apply (`manifest-apply-confirm`, `-ok`, `-cancel`) and Override (`manifest-force-confirm`, `-ok`) |
| App wiring (`ui/src/App.tsx`) | `rowActions.yaml`, `resource.editYaml` handler | open/focus tab, pass `activity.clusterId`, compute `locked` when pinned ≠ window cluster |
| Registry/keymap (`registry.ts`, `keybindings.ts`) | design D13, §4.2 | command id + `y` binding |

Extra files under `ui/src/components/yaml/*` are allowed by tasks.md; the names above are proposals. No Inspector button; no new `index.css` tokens (add/del reuse `--color-ok`/`--color-err`, §6).

## 4. States (wireframes)

**4.1 loading** (`manifest-loading`) — skeleton in the shape of the textarea (8–10 grey lines), no centered spinner; shown immediately (first load, ui-shell §7 `loading`); Review disabled.
```
│ pod/api-7d9f · ns shop · cluster kind                 [ Review changes ] │
│ ┌ manifest-loading ──────────────────────────────────────────────────┐   │
│ │ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓            (skeleton lines, widths vary)          │   │
│ │ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓                                           │   │
│ └────────────────────────────────────────────────────────────────────┘   │
```
**4.2 empty** — not applicable: a manifest always has content. A missing object is §4.12 (404).

**4.3 populated (editable)** — §2. Text is the server JSON (2-space, sorted keys; bidi/invisible chars shown as `\uXXXX`). Textarea scrolls natively; no truncation or virtualization (1 MiB cap). Toolbar shows the `view.format` label (`JSON`).

**4.4 edited, not yet reviewed** — Review enabled; no diff, no Apply.
```
│ pod/api-7d9f · ns shop · cluster kind · edited        [ Review changes ] │
```
**4.5 reviewing** — Review disabled with reason "Checking with the server…" (`role=status` text beside the button). The textarea stays editable; if the text changes before the result returns, the result is discarded (text ≠ reviewed text) and no diff/Apply is shown.
```
│ pod/api-7d9f · ns shop · cluster kind · edited   [ Review changes ] (disabled) │
│ [icon:info] Checking with the server…   (role=status)                    │
│ ┌ manifest-text (editable) ───────────────────────────────────────────┐  │
```

**4.6 diff ready** (`manifest-diff`, then Apply)
```
│ Server dry-run result — 1 change                                         │
│ ┌ manifest-diff ───────────────────────────────────────────────────────┐ │
│ │   "data": {                                                          │ │
│ │ - "mode": "fast",       data-op=del  (text prefix "-", not colour only)│
│ │ + "mode": "slow",       data-op=add  (text prefix "+")               │ │
│ │   }                                                                  │ │
│ └──────────────────────────────────────────────────────────────────────┘ │
│ [ Apply ]  (manifest-apply)                                              │
```
The diff is live → server result (not the textarea text). Lines are text nodes in a mono list, wrapped (`white-space: pre-wrap; overflow-wrap: anywhere`), selectable. If `lineDiff` returns `truncated` (> 20 000 lines): "Diff too large to show (over 20000 lines). Apply still writes exactly what the server checked." + Apply. There is one `manifest-review` button only (it stays in the toolbar; pressing it again runs a new dry-run).

**4.7 apply confirm** (`manifest-apply-confirm`, inline panel under the diff, `role="dialog"`, non-modal)
```
│ ┌ manifest-apply-confirm (role=dialog) ──────────────────────────────┐   │
│ │ Apply changes to pod/api-7d9f in shop on kind?                     │   │
│ │ Writes exactly the diff above (field manager "k8x").               │   │
│ │ [ Cancel ]  (-cancel)                 [ Apply to cluster ] (-ok)   │   │
│ └────────────────────────────────────────────────────────────────────┘   │
```
Focus moves to Cancel on open (safe default); Esc = Cancel; Tab cycles inside the panel; on close, focus returns to the Apply button. The panel text names the object (test requires "app-config"-style name in the dialog).

**4.7b applying** (OK pressed, `applyManifest` in flight; feature.md §5 `applying`) — both panel buttons disabled, OK text "Applying…"; Esc is ignored until the call returns; the textarea is read-only meanwhile.
```
│ ┌ manifest-apply-confirm (role=dialog, aria-busy) ───────────────────┐   │
│ │ Apply changes to pod/api-7d9f in shop on kind?                     │   │
│ │ [ Cancel ] (disabled)                 [ Applying… ] (-ok, disabled)│   │
│ └────────────────────────────────────────────────────────────────────┘   │
```
Result → §4.8 (applied) or §4.12 / §4.10 / §4.11 (error / conflict / invalid at apply time, B14); the panel closes in each case. Wireframe only; no acceptance test pins this state (implementer test, §8).

**4.8 applied** (`manifest-status`, `role="status"`)
```
│ Applied pod/api-7d9f. The text below is the server's result.             │
```
Textarea = applied text; diff and Apply removed; Review disabled until the next edit.

**4.9 no changes** (`manifest-no-changes`) — "The server reports no change for this edit." No Apply.
```
│ [icon:info] The server reports no change for this edit.  (manifest-no-changes) │
│ (no diff, no Apply — edit the text and review again)                     │
```

**4.10 conflict** (`manifest-conflicts`) — no ticket, no Apply.
```
│ Another field manager owns fields you changed:                           │
│ ┌ manifest-conflicts ──────────────────────────────────────────────────┐ │
│ │ .data.mode — managed by helm                                         │ │
│ │ .spec.replicas — managed by another field manager                    │ │
│ └──────────────────────────────────────────────────────────────────────┘ │
│ [ Override field owners… ]  (manifest-force)   Or edit the text and review again. │
```
**4.10b override confirm** (`manifest-force-confirm`, inline `role="dialog"`)
```
│ ┌ manifest-force-confirm (role=dialog) ───────────────────────────────┐  │
│ │ Take ownership of 2 fields from other managers?                     │  │
│ │ Their controllers or tools may overwrite them again. Nothing is     │  │
│ │ written yet: k8x runs a new server check and shows the diff.        │  │
│ │ [ Cancel ]                       [ Check with override ] (-ok)      │  │
│ └─────────────────────────────────────────────────────────────────────┘  │
```
OK → forced dry-run (`force: true`) → §4.6 with a "Forced: other managers' fields will be taken over." note above the diff, and the §4.7 confirm repeats that sentence (two explicit confirms).

**4.11 invalid (422)** (`manifest-invalid`) — "The server rejected the document:" + items `data.mode: FieldValueInvalid` / `Invalid`; no Apply; field + reason only (B33: server messages are never shown).
```
│ The server rejected the document:                                        │
│ ┌ manifest-invalid ────────────────────────────────────────────────────┐ │
│ │ data.mode: FieldValueInvalid                                         │ │
│ │ Invalid                      (cause without a field: reason only)    │ │
│ └──────────────────────────────────────────────────────────────────────┘ │
```

**4.12 error per IpcError kind** (`manifest-error`, `role="alert"`) — text from `errorText`: `<reason> — <hint>` for `k8s` (e.g. `Forbidden — check RBAC: patch configmaps`; 403 names verb/resource/ns, ui-shell §7 `forbidden`); `notFound`, `invalid` (field named; includes `unknown or expired apply ticket`), timeout. Followed by a next step: review/apply failures "Press Review changes to try again."; load failure "Close and reopen the tab to retry." Text is kept untouched; no auto-retry. Mock mode: `Editing YAML needs the k8x desktop app.`
```
│ ┌ manifest-error (role=alert) ─────────────────────────────────────────┐ │
│ │ [icon:error] Forbidden — check RBAC: patch configmaps                │ │
│ └──────────────────────────────────────────────────────────────────────┘ │
```
**4.13 read-only: Secret / too large** (`manifest-readonly`) — textarea `readOnly`, no Review.
```
│ [icon:info] Secret values are masked and cannot be edited here.          │
│ ┌ manifest-text (read-only) ──────────────────────────────────────────┐  │
│ │ "data": { "password": "<masked>", "token": "<masked>" }              │  │
```
Too large to edit: "This object is larger than 1 MiB and is shown read-only."

**4.14 text over cap** (`manifest-too-large`) — Review disabled; "Text is over the 1 MiB limit. Remove content to review." (size via `textBytes`). No request.
```
│ pod/api-7d9f · ns shop · cluster kind · edited   [ Review changes ] (disabled) │
│ [icon:warning] Text is over the 1 MiB limit. Remove content to review.   │
│                                              (manifest-too-large)        │
```

**4.15 stale / disconnected** (ui-shell §3, §7) — pinned cluster ≠ window cluster, or cluster disconnected:
```
│ [icon:warning] stale — pinned kind ≠ window prod.        [ Close tab ]   │
│ ┌ manifest-text (read-only, dimmed) ──────────────────────────────────┐  │
```
Review/Apply absent; the context-switch action from ui-shell §3 is offered only if it exists for non-table tabs (Q-F). Pending tickets are dropped by the backend hooks (B31).

**4.16 long data** — 1 MiB edit cap, 4 MiB response cap; textarea native scroll; diff capped by `MAX_DIFF_LINES`; no virtualization.

## 5. Interaction

- Keyboard: `y` opens the tab (command `resource.editYaml`). Tab order: toolbar Review → textarea → diff/status/lists → Apply / Override → confirm panel (Cancel first). All actions are real buttons (Enter/Space). Esc closes confirm panels. **No** `Ctrl/Cmd+Enter` binding (accidental apply). Textarea Tab moves focus (no indent insertion — Q-D).
- Mouse: click Review / Apply / Override / OK / Cancel. No context menu.
- Labels: `Review changes`, `Apply`, `Override field owners…`, `Apply to cluster`, `Check with override`, `Cancel`. Accent only on the step's primary action (checklist 2); Cancel is neutral.
- Button states (checklist 5): default / hover / focus-visible / active / disabled-with-reason. Review disabled reasons: no edit ("Edit the text to review"), over cap, reviewing, locked/stale, read-only. Apply/OK while applying: disabled, text "Applying…".
- Selection model: none; text is freely selectable/copyable.
- Command/keys: only `resource.editYaml` / `y`. No settings.

## 6. Accessibility

- Textarea `aria-label="Manifest of pod/<name>"`; `aria-readonly` when read-only; `aria-describedby` → the active note.
- `manifest-status` `role=status`; `manifest-error` `role=alert`; conflict/invalid lists are `<ul>`; confirm panels `role="dialog"` with `aria-labelledby`/`aria-describedby`; focus as in §4.7.
- Diff add/del are marked by `+`/`-` text **and** `data-op` + per-line `aria-label` ("added line"/"removed line"), never colour alone; colours reuse `--color-ok`/`--color-err` (existing tokens); contrast in both themes checked in EVD screenshots.
- Visible focus ring on every control. Icons are `Icon` SVG components (`warning`, `error`, `info`) `aria-hidden` with adjacent text.
- Motion: only skeleton pulse and confirm panel reveal, 150–200 ms; with `prefers-reduced-motion` the skeleton is static and the panel appears without slide (the state change stays visible).

## 7. Untrusted content rendering

- Manifest text, conflict `field`/`manager`, invalid `field`/`reason`, errors: React text nodes / textarea value only; no `dangerouslySetInnerHTML`, no markdown/links. Backend already escapes bidi/invisible chars as `\uXXXX` (D12); the UI never unescapes them.
- Secret values never reach the UI (`"<masked>"`); select/copy yields the mask only; no reveal control (Q3), no tooltip with values (ui-shell §9.4).
- Long values wrap with full text selectable; no unbounded column (checklist 1). Conflict `field` ≤ 512 and `manager` ≤ 128 chars come capped from the backend.
- Object name in confirm text is rendered as text (validated ASCII graphic, T1).

## 8. Test & evidence mapping

| State | Acceptance test (read-only) | Evidence |
|---|---|---|
| loading, editable, Review gating (§4.1/4.3/4.4) | `E: shows loading, then…` | EVD-cs-09-3 |
| read-only Secret (§4.13) | `E: a masked Secret is read-only…` | EVD-cs-09-3 |
| reviewing/diff/edit drops diff (§4.5/4.6) | `E: Review sends one dry-run…` | EVD-cs-09-3 |
| apply confirm / applied (§4.7/4.8) | `E: Apply needs an explicit confirm…` | EVD-cs-09-3 |
| conflict + override (§4.10) | `E: conflicts list the owners…` | EVD-cs-09-3 |
| invalid, no changes (§4.9/4.11) | `E: invalid causes and unchanged results…` | EVD-cs-09-3 |
| too large, error alert (§4.12/4.14) | `E: over-cap text cannot be reviewed…` | EVD-cs-09-3 |
| tab open via `y`, no hint | `App.inspector.test.tsx: y opens a YAML tab…` | EVD-cs-09-3 |
| palette / keys / cheat sheet | registry, keybindings, cheatsheet tests | EVD-cs-09-2 |
| stale lock (§4.15), diff-too-large copy, forced notice, reviewing text, a11y labels, focus handling | **no acceptance test** — implementer tests required (named in the PR) | EVD-cs-09-3 (GUI video ≤ 90 s, deferred pre-demo, DECISIONS #32); screenshots per state, light + dark |

## 9. Out of scope / open questions

Out of scope: YAML text and syntax highlighting (Q1/Q2 pending), Monaco diff editor, line numbers/search/fold, Secret reveal/edit (Q3), Inspector "YAML" button, Reload action, generic `ResourceTable` `y`, CRD editing UI, kubectl-edit-style Update path (Q6).

Checklist self-check (`[doc]` items 1–11) — deviations and judgement calls:
- **Item 4 (modal last resort; dialogs via portal) — OPEN, deviation not yet acknowledged:** Apply and Override confirms are `role="dialog"` as pinned by tests, but rendered **inline and non-modal** under the diff (no portal unless clipped). This deviates from "render via portal" on purpose. A designer cannot grant the ack: **reviewer must either ack this deviation or require the portal** (then focus handling in §4.7/§5 is re-tested). Until then this item is unresolved and blocks design approval.
- **Wireframe coverage:** every state in feature.md §5 now has a wireframe: loading §4.1, reviewing §4.5, applying §4.7b, no changes §4.9, invalid §4.11, over cap §4.14 (added this round). §4.3/§4.4/§4.8/§4.16 reuse §2 or are one-line; §4.2 is N/A.
- **Out-of-scope findings (recorded in feature.md §9):** spec.md "Edit a ConfigMap" scenario vs D7 (Q-G); stub header `design.md §3.3` erratum (Q-H).
- **Item 6:** skeleton shown (§4.1); "empty" is N/A (§4.2).
- **Item 7:** motion limited to skeleton and panel reveal, 150–200 ms, reduced-motion keeps the state change visible.
- **Item 8:** mono + token sizes (`text-xs`/`text-sm`) only; no numeric columns.
- **Item 11:** only existing `Icon` names; `+`/`-` diff prefixes are text markers, not icons. SVG only.
- Items 1, 9 satisfied by §7 (nothing truncated, masked values stay masked). Items 2, 3, 5, 10 satisfied by §3, §5, §4.12.
- **Q-D:** textarea Tab moves focus (a11y-first) but is poor for nested JSON editing until Monaco (09-3). Confirm acceptable.
- **Q-E:** note/button copy (§4) is proposed here and not pinned except the strings in feature.md §6; reviewer may edit.
- **Q-F:** the stale-tab "switch window to <ctx>" action (ui-shell §3) — confirm it can be offered from a `yaml` tab; otherwise only Close.
- **Q-A (from feature.md):** no prompt when closing a tab with unsent edits.
