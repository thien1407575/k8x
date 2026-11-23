# CS-36 — ui-ux.md

Applies `docs/agent/ui-quality-checklist.md` (items 1–21; learned taste rules: none yet) and `docs/vi/design/ui-quality.md`. Mockup: `mockup.html` (one file, both themes, fake data). Contracts: `design.md` §7. Helpers and copy owners: `ui/src/lib/kubeconfig/sources.ts`.

## 0. Entry points and shape

- **Settings > Kubeconfig sources** — a new section inside the existing Settings dialog (`SettingsPanel`, `max-w-xl`), below the existing rows. No new modal, no new route (checklist 4). Opens from the gear, `Ctrl+,`, and from the first-run empty state (button "Add kubeconfig").
- **Context picker** — option text only (§3).
- **First-run empty state** — when no context is listed (§5).
- **Banners** — the shadowed warning and the unavailable notice appear in the Settings section; the picker only marks options.
- No palette command in v1 (OQ-1). No file dialog in v1 (OQ-2): the primary affordance is a **path field**.

## 1. Token plan (before the wireframe, checklist 16)

No new tokens. Surfaces: dialog `panel`, rows `bg2`, inputs `bg`, borders `border`/`border2`. Text: `fg`, secondary `muted`, hints and counts `faint`. Accent only for the primary "Add" button, the focused control and the selected File/Folder choice. Status: `ok` (healthy), `warn` (partial, shadowed), `err` (unavailable, add error); each has an icon AND text, never colour alone (checklist 15). Type: `text-sm` body, `text-xs` rows and hints, `mono` only for paths and context names. The `prod` colour is not used. Icons: existing `Icon` names `info`, `warning`, `error`, `close`; new inline SVGs (`folder`, `file`, `check`, `refresh`) authored as JSX, `aria-hidden` with a text label (checklist 11).

## 2. Settings section — wireframe

```
Kubeconfig sources
Contexts from KUBECONFIG and ~/.kube/config are always listed. Add more files or folders;
k8x only reads them and never changes them.                                   (prose ≤ 80ch)

[ Path of a kubeconfig file or folder ______________________ ] (•) File ( ) Folder  [Add]
  ↳ inline error line (role=alert) — e.g. "Network paths (\\server\share) are not supported. …"
  Paste a kubeconfig instead ▸                                  (disclosure; §2.3)

Sources                                                           3 of 64
┌──────────────────────────────────────────────────────────────────────────────┐
│ ✓ prod.yaml            File     2 contexts                         [Remove]    │
│   /home/you/kube/prod.yaml                                                      │
├──────────────────────────────────────────────────────────────────────────────┤
│ ⚠ clusters             Folder   5 contexts · 1 file skipped        [Remove]    │
│   /home/you/kube/clusters   first 100 files read                                │
│     ⚠ old.yaml — Not a valid kubeconfig. Fix the YAML, then reload.             │
├──────────────────────────────────────────────────────────────────────────────┤
│ ✕ teammate.yaml        File     Not found. Restore it or remove this source.    │
│   /home/you/Downloads/teammate.yaml                                [Remove]    │
└──────────────────────────────────────────────────────────────────────────────┘

⚠ 1 context is hidden because an earlier source defines the same name.
   prod in prod.yaml is hidden by config

[ Reload ]  Reads the files again. Also happens when this window regains focus.
```

### 2.1 Row anatomy and states (checklist 5)

| Element | default | hover | focus-visible | active | disabled |
|---|---|---|---|---|---|
| Path field | `border` | `border2` | accent ring | – | read-only settings: disabled, reason via `aria-describedby` = the existing read-only text |
| File/Folder radios | neutral | `fg` | accent ring | selected: accent dot | read-only: disabled |
| **Add** (primary) | accent fill | lighter | ring | pressed | disabled until the field passes `checkSourcePath`; the reason is shown as the check's reason string, or "Enter the full path…" when empty (D6) |
| **Remove** | neutral text button | `err` text | ring | – | read-only: disabled with reason |
| **Reload** | neutral | `fg` | ring | – | while loading: `aria-busy`, label stays |
| Disclosure "Paste a kubeconfig instead" | neutral | `fg` | ring | expanded | disabled before 36-4 with the reason "Paste import arrives in the next update" |

- Row title = `sourceLabels` label; the full path sits below in `mono`, truncated with an ellipsis (`min-w-0`; `title` and a copy button give the full value; checklist 1). The kind (`File`/`Folder`) is text, not an icon only.
- Health: `ok` = check + "N contexts"; `partial` = warning + "N contexts · M file(s) skipped" and the failing files listed under the row (max 5 shown, then "and K more"); `unavailable` = error icon + `statusCopy`; `empty` = info + "No contexts in this folder". A folder over the cap adds the line "first 100 files read".
- **Remove** acts at once (a reference only, nothing is deleted); the live region says "Removed prod.yaml. The file was not changed." — no confirm dialog (checklist 4; reversible by adding again).
- Verbs: **Add**, **Remove**, **Reload**, **Create file** (paste). One verb per action app-wide (checklist 17); never "Import/Delete/Sync".

### 2.2 Add flow

1. Typing runs `checkSourcePath` live (pure); an invalid value shows its reason under the field and keeps **Add** disabled.
2. **Add** calls `kubeconfig_source_add(kind, path)`. Rust validates, stats and parses (no network, Q4). Success: the new row appears at the end, the field clears and keeps focus, the live region says "Added prod.yaml. 2 contexts."
3. Rust refusals are shown in the same inline line (copy from the IPC error, mapped by `IpcError.kind`: `ipcValidation` → what broke + next step): not found → "Not found. Check the path, then try again."; not a valid kubeconfig → "Not a valid kubeconfig. Fix the YAML, then try again."; too large → "Larger than 1 MiB, so it is not read."; already added → "Already added."; limit → "At most 64 sources. Remove one first."
4. Drag-and-drop of a file or folder onto the section fills the path field and the kind (only if the 36-3 spike confirms absolute paths without a plugin; otherwise omitted and no hint is shown).

### 2.3 Paste (36-4)

The disclosure opens a `textarea` (mono, 8 rows) and a second path field "Save as (new file)". **Create file** validates, creates the file and adds it. Hint (≤ 80ch): "k8x saves this text to a new file you choose. It never overwrites a file." Errors: "A file already exists there. Choose another name." / "Not a valid kubeconfig. Fix the YAML, then try again." The textarea is cleared after success and on close; its content is never kept in state longer than the dialog.

## 3. Context picker

- Base contexts: today's text (`name`, `name (current)`). Contexts of an extra source: `name — prod.yaml` and `prod (current) — prod.yaml` (`contextOptionLabel`). Long labels are clipped by the native `<select>`; the full text is in `title`.
- Unavailable contexts (source unreadable): listed after the live ones, `disabled`, text `name — prod.yaml (unavailable)`; the reason is reachable via `aria-describedby` on the select pointing at a visually hidden line "Some contexts are unavailable. Open Settings > Kubeconfig sources."
- Shadowed contexts never appear in the picker (first wins).

## 4. Shadowed warning and unavailable notice

- Shadowed: the warning block under the list (wireframe), `role="status"`, headline from `shadowedHeadline`, one line per context from `shadowedLine` (max 5, then "and K more"). Not dismissible (it is state, not an event).
- Unavailable: the row error is the only notice; when at least one source is unavailable the section header gets a small `warn` chip "1 needs attention" (icon + text).

## 5. First-run empty state

Shown in the content area when `isFirstRun` (no context, no extra source, no base file read). Content (checklist 6: names the next action):

- Title "No clusters yet" · body (≤ 80ch): "Add a kubeconfig file or folder. k8x reads it and never changes it." · primary button "Add kubeconfig" (opens Settings at this section, focus on the path field) · secondary text: "Or set KUBECONFIG and restart k8x."
- When contexts exist but all are unavailable: no first-run state; the picker marks them and the Settings row explains.

## 6. Loading, errors, read-only

- Loading: the source list shows 2 skeleton rows of the real row height (no spinner); the list keeps its previous content while reloading (`aria-busy`).
- `kubeconfig_sources_get` failure: inline `role="alert"` "Could not read the sources. Reload to try again." + **Reload**; never content.
- Read-only settings (newer file version / untrusted dir): the whole section is disabled with the existing read-only line; the list is still shown.

## 7. Accessibility (checklist 12–15)

- The section is a `section` with a heading (`aria-labelledby`); the list is a `ul`; each row is an `li` whose status icon has a text equivalent in the row text (no `aria-label` duplication).
- Tab order: path field → File → Folder → Add → paste disclosure → each row's **Remove** (named "Remove prod.yaml") → Reload. The Settings dialog focus trap and Escape behaviour are unchanged.
- One polite live region (`role="status"`) announces: "Added …", "Removed …", "Reloaded. N sources, M need attention.", "1 context is hidden …", on change only. Errors use `role="alert"`.
- Colour is never the only signal (icon + text); high-contrast keeps the icons. All text ≥ 4.5:1 and the focus ring ≥ 3:1 in both themes (the existing tokens satisfy it).
- 200% zoom and the minimum window width: rows wrap, paths truncate, controls stack; no horizontal scroll inside the dialog.
- Motion: row insert/remove fade ≤ 150 ms (opacity only); `prefers-reduced-motion` keeps the change visible with no transition (checklist 7).

## 8. Copy table (frozen; also in `sources.ts`)

| Key | Text |
|---|---|
| missing | Not found. Restore it or remove this source. |
| notRegularFile | Not a regular file. Links and special files are not read. |
| notADirectory | Not a folder. Add it as a file instead. |
| tooLarge | Larger than 1 MiB, so it is not read. Split or trim the file. |
| unreadable | Cannot be read. Check permissions, then reload. |
| invalid | Not a valid kubeconfig. Fix the YAML, then reload. |
| shadowed headline (1 / n) | 1 context is hidden because an earlier source defines the same name. / N contexts are hidden because earlier sources define the same name. |
| shadowed line | `<name> in <label> is hidden by <label>` |
| path check | `PATH_CHECK_REASONS` in `sources.ts` |

## 9. Out of scope / follow-ups

Native open/save dialog (OQ-2), "Test connection" button (OQ-4), palette command (OQ-1), warning for cross-file cluster/user references (OQ-3), recursive folders, file watching.
