# cs-07-settings — UI/UX (slice 07-2, Zone C)

Sources: `design.md` §4 (frozen), `feature.md` (B-ids), `docs/vi/design/ui-shell.md` §6.3 / §8 / §10, existing overlay `ui/src/components/palette/CheatSheet.tsx` (visual + a11y pattern to reuse), `ui/src/components/icons/Icon.tsx` (existing names `close`, `warning`, `error`, `info`). IPC: only the commands/event in `design.md` §3.2 — no new ones. Copy marked *(proposed)* is not frozen by a test (tests pin only the strings quoted in `feature.md` §6); everything else here is binding for the implementer once approved.

## 1. Placement
- A **modal overlay**, not an activity and not a view (design D10; activities need a non-empty `clusterId`). Rendered last in the App root next to the cheat-sheet (`App.tsx` overlay block), **inline `fixed inset-0 z-50`, not a portal** — same as `CheatSheet`; nothing in this overlay is clipped by an ancestor, so no portal is needed (portal only if an ancestor clips it — then say so in the PR).
- Open: `Ctrl+,` / `Cmd+,` (command `workbench.openSettings`, design §4.4) or palette → "Open Settings". Works disconnected and connected. Palette → Settings keeps the original focus owner (`App.tsx` `restoreFocusRef` rule).
- Close: Escape, or the header "Close settings" button. Backdrop click also closes, as `CheatSheet` does *(proposed — see §9 Q-U2)*.
- Related existing control: pods toolbar `density-toggle` (unchanged look; now persists). No new toolbar/statusbar entry.

## 2. Mockup
Region names = component names. Panel width `max-w-xl`, `max-h-[70vh]`, body scrolls, header fixed (CheatSheet geometry). Surface tokens only (`bg-panel`, `border-border2`, `bg-bg2`, `text-fg`, `text-faint`, `bg-bg/70` backdrop).

### 2.1 Default (writable, nothing modified) — dark or light (same layout; tokens switch via `data-theme`)
```
┌ SettingsPanel  role=dialog aria-modal aria-label="Settings"  data-testid=settings-panel ───────────┐
│ Settings                                                                       [x Close settings]  │  header
├────────────────────────────────────────────────────────────────────────────────────────────────────┤
│  Theme                          [ Auto (follow system)  v ]                                        │  SettingRow
│                                                                                                    │
│  Table density                  [ Compact               v ]                                        │  SettingRow
│                                                                                                    │
│  [x] Require typing "delete" to confirm deletes                                                    │  SettingRow
│      Force delete always requires typing "force delete".                                           │  hint
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
`[x Close settings]` = SVG `close` icon (aria-hidden) + accessible name exactly "Close settings". Theme options *(proposed text; option `value`s are frozen)*: `auto` "Auto (follow system)", `k8x-dark` "Dark", `k8x-light` "Light". Density: `compact` "Compact", `comfortable` "Comfortable".

### 2.2 Modified + Reset
```
│  Theme                          [ Light                 v ]   Modified   [Reset]                  │
│  Table density                  [ Compact               v ]                                        │
│  [x] Require typing "delete" to confirm deletes                                                    │
```
`Modified` = `<span data-testid="setting-modified-<key>">Modified</span>` — textContent exactly `Modified`. `[Reset]` = button with visible text "Reset" and `aria-label="Reset <label> to default"` (e.g. "Reset Theme to default"); rendered only for keys in `snapshot.modified`. The chip is text + border (neutral tokens), never colour-only.

### 2.3 Typed delete OFF — inline confirm (design D11; `settings-weaken-confirm`)
```
│  [x] Require typing "delete" to confirm deletes                                                    │  still checked
│  ┌ settings-weaken-confirm  role=group aria-labelledby ──────────────────────────────────────────┐ │
│  │ (!) Turn off typed confirmation?                                                              │ │
│  │ Deleting a resource will then need only Confirm after the dry-run. Force delete still        │ │
│  │ requires typing "force delete".                                                               │ │
│  │                              [ Keep on ]  (focused)      [ Turn off ]                         │ │
│  └───────────────────────────────────────────────────────────────────────────────────────────────┘ │
│      Force delete always requires typing "force delete".                                           │
```
`(!)` = SVG `warning`, `aria-hidden`, beside the heading text. `Keep on` = `settings-weaken-cancel`; `Turn off` = `settings-weaken-ok` (warn-tinted outline, not accent — it weakens safety). Heading/body copy is *(proposed)*, derived from spec "Configurable typed delete confirmation" and DECISIONS #40.

### 2.4 Saving (change in flight)
No separate chrome. Controls keep showing the last snapshot value until the write result replaces it (controlled by `snapshot`; the panel has no pending prop — §9 Q-U1). A local file write is typically milliseconds.
```
│  Theme                          [ Auto (follow system)  v ]   <- old value until the result arrives │
```

### 2.5 Write error (`error` prop → `settings-error`)
```
│  ┌ settings-error  role=alert ───────────────────────────────────────────────────────────────────┐ │
│  │ (x) cannot write `C:/…/settings.json`                                                         │ │  = IpcError.message verbatim
│  └───────────────────────────────────────────────────────────────────────────────────────────────┘ │
```
`(x)` = SVG `error`, `aria-hidden`. Placed directly under the header, above the rows. Next step = change the control again to retry; no automatic retry. textContent is exactly the message (icon has no text).

### 2.6 Load warnings (writable) — e.g. corrupt file + unknown key
```
│  ┌ settings-warnings  <ul> ──────────────────────────────────────────────────────────────────────┐ │
│  │ (!) settings.json is not valid JSONC — defaults in use; the next change backs it up to        │ │
│  │     settings.json.bak                                                                         │ │
│  │ (!) Unknown setting "ui.fontSize" ignored                                                     │ │
│  └───────────────────────────────────────────────────────────────────────────────────────────────┘ │
│  Theme … (rows, enabled)                                                                           │
```
One `<li>` per warning, `li.textContent` == `warningText(w)` exactly (icon = SVG, no text). Hidden when there are no warnings. At most 16 warnings, unknown keys ≤ 64 chars (Rust cap) — long text wraps (`break-words`), never widens the panel.

### 2.7 Read-only (newer version / untrusted / no directory)
```
│  ┌ settings-readonly  role=status ───────────────────────────────────────────────────────────────┐ │
│  │ (i) Settings are read-only — changes cannot be saved                                          │ │  = SETTINGS_READONLY_TEXT
│  └───────────────────────────────────────────────────────────────────────────────────────────────┘ │
│  ┌ settings-warnings ────────────────────────────────────────────────────────────────────────────┐ │
│  │ (!) settings.json was written by a newer k8x (version 2) — settings are read-only             │ │
│  └───────────────────────────────────────────────────────────────────────────────────────────────┘ │
│  Theme                          [ Light (disabled)      v ]   Modified   [Reset (disabled)]        │
│  Table density                  [ Compact (disabled)    v ]                                        │
│  [ ] Require typing "delete" … (disabled)                                                          │
```
`(i)` = SVG `info`. Disabled controls reference the note via `aria-describedby` (checklist 5: disabled gives a reason). The three variants (`newerVersion`, `untrusted`, `noDirectory`) differ only in the warning text (§4).

### 2.8 Disconnected / no cluster
Identical to 2.1 (Settings never reads cluster state). Nothing is hidden or disabled.

### 2.9 Light vs dark
One DOM, one class set; light/dark come only from the `data-theme` token override (ui-shell §8). No hard-coded colour. Both themes need an evidence screenshot (§8).

## 3. Components
| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `SettingsPanel` (`ui/src/components/settings/SettingsPanel.tsx`, frozen API design §4.2) | `{snapshot, onChange, onReset, onClose, error?}`; no IPC, no storage | Dialog shell, header, error, read-only note, warnings, three rows, focus trap, Escape |
| `SettingRow` (new, `ui/src/components/settings/`) | `{label, control, modified, onReset, disabled}` | Label + control + Modified chip + Reset button for one `SettingKey` (internal) |
| `WeakenConfirm` (new, same dir) | `{onKeep, onTurnOff}` | Inline typed-delete-OFF confirm (internal; owns the `settings-weaken-*` test ids) |
| App wiring (`ui/src/App.tsx`, design §4.3) | `getSettings` / `setSettings` / `resetSettings` / `onSettingsChanged` (`lib/settings/settings.ts`); `workbench.openSettings` | Overlay state, snapshot state, error text, theme/density/typed-delete effects |

Local panel state: only "weaken confirm pending" (boolean). Everything else derives from `snapshot` — the single source of truth (Rust owns the file).

## 4. States
- **loading:** none shown. The panel opens with the current snapshot at once (no skeleton — three fixed rows give nothing to shape one on; no centered spinner). The re-fetch result swaps values in place. A failed load keeps defaults silently (design §4.3).
- **empty (no file):** all defaults, nothing Modified, no warnings — the normal state, not an empty screen; no call to action needed.
- **populated:** 2.1 / 2.2. Rows in `SETTING_KEYS` order: Theme, Table density, typed delete.
- **error per `IpcError` kind:** `config` (I/O failure, not writable, newer version, no directory) and `invalid` (not reachable from this panel) — `IpcError.message` as text in `settings-error` (2.5); retry = repeat the action; cleared by the next successful change/reset (design §4.3).
- **read-only / warnings:** 2.6, 2.7. `warningText` strings (frozen, design §4.1): `Unknown setting "<key>" ignored` · `Invalid value for <key> — default used` · `settingsVersion is not a positive integer — treated as 1` · `settings.json is not valid JSONC — defaults in use; the next change backs it up to settings.json.bak` · `settings.json is larger than 256 KiB — defaults in use; the next change backs it up to settings.json.bak` · `settings.json was written by a newer k8x (version <found>) — settings are read-only` · `settings.json is a link or writable by other users — ignored, defaults in use; settings are read-only` · `No per-user settings folder — defaults in use; changes are not saved`.
- **disconnected / context switched / permission denied:** not applicable (no cluster I/O, no RBAC); identical to connected.
- **long data:** ≤ 16 warnings × ≤ 64-char keys; body scrolls inside `max-h-[70vh]`; no virtualization. A long error message wraps, is selectable, shown in full.
- **broadcast while open:** snapshot replaced in place; values/Modified/warnings update live (design §4.3). Pending-confirm interaction: §9 Q-U3.

## 5. Interaction
- **Keyboard (100% reachable):** `Ctrl/Cmd+,` open; Tab / Shift+Tab; native `<select>` (arrows / type-ahead); Space toggles the checkbox; Enter/Space on buttons; Escape closes (frozen: `onClose`).
- **Initial focus:** first enabled control (Theme select); if all are disabled (read-only), the "Close settings" button.
- **Focus order (DOM order = visual order):** Close settings → Theme select → Reset Theme (if shown) → Table density select → Reset Table density (if shown) → typed-delete checkbox → [Keep on → Turn off, while the confirm is shown] → Reset typed delete (if shown).
- **Focus trap:** Tab wraps inside the dialog (`aria-modal`). Match what `CheatSheet` does; if it has none, add one here (§9 Q-U4).
- **Focus return:** on close, focus returns to the pre-open owner via App `closeOverlay`/`restoreFocusRef` (design §4.3, same as the cheat-sheet).
- **Weaken confirm focus:** on appearance focus moves to "Keep on" (safe default); after "Keep on" or "Turn off" focus returns to the checkbox.
- **Mouse:** click row controls; Reset / Close are buttons; no context menu, drag or selection model.
- **States of every interactive element** (checklist 5): default `border-border` + `text-fg` on `bg-bg2`; hover border → `border-border2`; focus-visible `ring-1 ring-accent` (as the `CheatSheet` close button); active = hover look (no motion); disabled = reduced opacity + `cursor-not-allowed`, reason = the read-only note via `aria-describedby`. "Turn off" uses the `warn` token for border/text instead of neutral.
- **Motion:** none — overlay and confirm appear/disappear instantly (state change stays visible; nothing to adapt for `prefers-reduced-motion`).

## 6. Accessibility
- Roles/labels frozen by tests: dialog `aria-modal="true"` `aria-label="Settings"`; controls named by `SETTING_LABELS` (checkbox name = `Require typing "delete" to confirm deletes`); reset buttons `aria-label="Reset <label> to default"`; close `Close settings`.
- `FORCE_DELETE_HINT` is **outside** the checkbox `<label>` (accessible name stays exact), linked with `aria-describedby`.
- Error `role="alert"`; read-only note `role="status"`; weaken confirm `role="group"` labelled by its heading, announced by moving focus to "Keep on".
- No colour-only meaning: Modified = text chip; warnings/errors/read-only = icon + text; disabled = reason text.
- Contrast: tokens only (WCAG 2.2 AA both themes is token-tested, ui-shell §8); focus ring ≥ 3:1 via accent token.
- Icons: `Icon` component (`close`, `warning`, `error`, `info`), `aria-hidden`, JSX in-repo; no emoji / glyph / SVG string / icon dependency (DECISIONS #36). Icons add no text nodes (tests compare `textContent`).
- Native `<select>` / `<input type=checkbox>` (tests need `HTMLSelectElement` options and `checked`).

## 7. Untrusted content rendering
- File-derived text: the unknown-key name inside a warning; paths inside the Rust error message. Rust sanitizes keys (non-ASCII-graphic → `?`, ≤ 64 chars); the UI **also** renders every string as a React text node — no `dangerouslySetInnerHTML`, no markdown, no HTML parsing, no `href` from data (pinned by B42: a key shaped like an `<img …>` tag yields no `img` element).
- `snapshot` values are closed enums/bool; selects render only the frozen option set.
- Broadcast payloads are accepted only if `isSettingsSnapshot` passes (B36).
- No Secret data in Settings. Text is selectable (no `user-select: none` outside buttons).

## 8. Test & evidence mapping
Frozen acceptance tests (feature.md B-ids): `SettingsPanel.test.tsx` — B37 dialog+values (2.1), B38 one-key patches, B39 weaken confirm (2.3), B40 ON at once, B41 modified+reset (2.2), B42 read-only + warnings + error (2.5–2.7), B43 Escape/close. `App.settings.test.tsx` — B44–B48. `registry.test.ts` — B49. `settings.test.ts` — B30–B36.
Implementer-added tests (`*.test.tsx`, names free): initial focus + Tab order, focus return on close, focus to "Keep on" and back to the checkbox, `aria-describedby` on disabled controls, warnings absent when empty.
Evidence (GUI, `deferred (pre-demo)`, DECISIONS #32 — `EVD-cs-07-settings-3`): light + dark screenshots of 2.1, 2.2, 2.3, 2.5, 2.6, 2.7; two-window theme follow; hand-edit refetch (B50); density revert (B51). `EVD-cs-07-settings-2` = the vitest log.

## 9. Out of scope / open questions
Out of scope: more settings rows, search box, sections/tabs, "Open settings.json", import/export, keybinding editor, per-cluster settings (design §9), any toast/notification system.

**Self-check against `docs/agent/ui-quality-checklist.md` `[doc]` items:**
1. Long strings — OK: ≤ 64-char keys wrap; no table. The error message is untruncated by design (paths are the point).
2. Accent only for focus/state — OK (accent = focus ring only; Modified chip neutral; "Turn off" uses `warn`).
3. Reuses affordances — OK: `CheatSheet` geometry/tokens, existing `Icon`s. New: Modified chip and inline confirm card — justified (state marker; D11 requires an in-panel confirm). Exact token classes: **Q-U5**.
4. **DEVIATION — "modal is last resort / popovers via portal":** Settings is a modal overlay by spec-owner decision (design D10 / Q4: must work disconnected, activities need a cluster) and renders **inline, non-portal** like `CheatSheet` (brief: inline unless clipped). Focus target is named in §5. Spec owner to confirm.
5. Interaction states — OK (§5; disabled reason = read-only note).
6. Loading/empty — N/A with reason (§4: no skeleton shape, no empty state).
7. Motion — OK: none.
8. Type scale — OK: token scale (`text-sm` header, body default, `text-xs` hint/chip). Mono: **Q-U6**.
9. Selectable/copyable — OK; no masked values.
10. Errors: what broke + why + next step — **PARTIAL:** `settings-error` shows the Rust message verbatim (what + path); "next step" is implicit (retry). A density-toggle write failure with the panel closed shows nothing (design D13) — **deviation accepted by design (feature.md G6)**.
11. Icons — OK (§6).

Open questions (no source decides — spec owner to rule; the implementer must not guess):
- **Q-U1** No saving/pending indicator is possible: `SettingsPanelProps` is frozen without a pending prop (feature.md G3). Accept "no indicator" (local write), or extend props (planner re-edits the pinned tests)?
- **Q-U2** Backdrop click closes the panel (as `CheatSheet`)? Not pinned by a test.
- **Q-U3** Pending "Turn off" confirm when a broadcast arrives — proposal: dismiss the confirm if `confirmTypedDelete` already became `false` or the store became read-only, else keep it. Escape with the confirm open — proposal: first Escape = "Keep on", second closes the panel. Second click on the checkbox while the confirm is open — proposal: no-op. None pinned (feature.md G4).
- **Q-U4** Does `CheatSheet` trap focus? Not verified here; a trap is required for `aria-modal`.
- **Q-U5** Exact token classes for the Modified chip and confirm card (no existing chip pattern inspected for this doc).
- **Q-U6** Unknown-key text in `mono`? Proposal: yes, via a styled `<span>` inside the `<li>` (textContent stays exact).
- **Q-U7** Stale `error` on re-open (feature.md G5) — proposal: App clears it when the overlay opens.
- **Q-U8** Theme option display texts and the confirm copy are *(proposed)*; tests use only option values.
