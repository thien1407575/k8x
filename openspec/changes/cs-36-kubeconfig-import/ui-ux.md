# CS-36 — ui-ux.md

Applies `docs/agent/ui-quality-checklist.md` (items 1–21; learned taste rules: none yet) and `docs/vi/design/ui-quality.md`. Mockup: `mockup.html` (one file, both themes, fake data). Contracts: `design.md` §7. Helpers and copy owners: `ui/src/lib/kubeconfig/sources.ts`.

## 0. Entry points and shape

- **Settings > Kubeconfig sources** — a new prop-gated nav section `kubeconfig` (label "Kubeconfig sources") of the CS-52 Settings dialog, mounted like `safeClusters`: a `data-section="kubeconfig"` block rendered only when `SettingsPanel` receives the `kubeconfig` prop, listed in `SETTINGS_SECTIONS` after `clusters` (so "On cluster switch" stays the last control when the prop is absent and the CS-52 focus-trap tests are unaffected). The dialog keeps its CS-52 size (`h-[32.5rem] max-h-[80vh] w-full max-w-[47.5rem]`, nav 11.875rem + scrolling pane); this change does NOT use `max-w-xl`. No new modal, no new route (checklist 4). Opens from the gear, `Ctrl+,`, and from the first-run empty state (button "Add kubeconfig"), which opens Settings at this section through the CS-52 nav scroll (`selectSection`, `scrollIntoView`), then focuses the path field.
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
| **Trust this file…** / **Trust file** / **Revoke trust** (§2.4) | neutral text button; **Trust file** is the only accent button in the block | `fg` | ring | Cancel gets the initial focus in the confirmation | read-only: disabled with reason; shown only when the file is trustable |
| **Reload** | neutral | `fg` | ring | – | while loading: `aria-busy`, label stays; a click while a load runs is ignored (coalesced) |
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

### 2.3 Paste (36-4, blocked on the #29 amendment)

The disclosure opens a `textarea` (mono, 8 rows, at most 1 MiB) and a **file name** field "Save as" (a name only, for example `prod.yaml`; no folder, k8x chooses it). **Create file** validates, creates the file in k8x's own folder and adds it. Hint (≤ 80ch): "k8x saves this text as a new file in its own folder. It never overwrites a file." After success the live region says where it was saved ("Saved prod.yaml in k8x's kubeconfigs folder. Delete it there if you no longer need it.") and the row shows the full path. Errors: "A file with this name already exists. Choose another name." / "Use a name like prod.yaml: letters, digits, - and _, ending in .yaml or .yml." / "Not a valid kubeconfig. Fix the YAML, then try again." / "Larger than 1 MiB, so it is not saved." The textarea is cleared after success and on close; its content is never kept in state longer than the dialog.

### 2.4 Trust: programs and risky settings (H1, M1; round 2: N1, N2, N4; C1 re-check: F4, OQ-13)

A row of an extra source whose file contains a context that runs a program or sets a risky cluster flag shows an extra block below the path (never colour alone: warning icon + text):

```
┌ ⚠ This file can run a program on your computer
│   Runs a program: aws · found on PATH · 1 argument · sets AWS_PROFILE
│   ⚠ aws is a shell or script interpreter. …  (only for an interpreter, see below)
│   Skips TLS verification · Uses a proxy      (only when the flags are set)
│   Contexts stay disabled ("needs trust") until you trust this file.
│   [ Show program details ]                   (OQ-13: full path + arguments, plain text)
│   [ Trust this file… ]                        (disabled until the details were shown)
└
```

- **Program line (C2, `programLine`):** one line per `FileReport.programs` entry: `Runs a program: <name> · <found on PATH | at a fixed path> · <no arguments | 1 argument | N arguments>[ · sets <NAME>, <NAME>]`. Only the basename, the absolute/PATH indicator, the argument COUNT and the environment variable NAMES are shown; argument values, environment values and the full path never are. The name is `mono`.
- **Interpreter warning (C2, `programWarning`):** for a program that is a shell or script interpreter (`sh`, `bash`, `zsh`, `cmd`, `powershell`, `pwsh`, `python*`, `node`, `perl`, `ruby`, `wscript`, `cscript`, `mshta`, `rundll32`, `env`) a `warn` line follows its program line: "<name> is a shell or script interpreter. Its arguments can run anything; only trust this file if you wrote it." (icon + text, never colour alone). Other programs get no extra line.
- **Headline variants:** a file that only sets flags (no program) shows "This file turns off TLS checks or uses a proxy" instead of "…can run a program on your computer", with no "Runs a program" line; the confirmation then says "k8x will connect to the clusters of this file with those settings." (matches `trustConfirmCopy([])`).
- **Show program details (OQ-13, Opus G1 2026-11-26):** below the program lines a secondary button **Show program details** (`PROGRAM_DETAILS_BUTTON`) calls the owner-only `kubeconfig_source_program_detail(path, digest)` with the digest the row displays. The result replaces the button with a plain-text list (mono, `white-space: pre-wrap`, `overflow-wrap: anywhere`, React text nodes only: no HTML, no markdown, no link detection), one entry per program: the full path as written, then each argument on its own line. Environment values are never shown (only the names already on the program line). When `truncated` is set the list ends with the `muted` line "Some details were cut or cleaned for display." (`PROGRAM_DETAILS_TRUNCATED`). Errors: "The file changed. Review it again." (the block refreshes). The detail lives only in component state for that row; it is dropped on reload, on a digest change and when Settings closes.
- **Trust needs the details (`trustEnabled`):** **Trust this file…** is disabled until a detail whose `digest` equals the row's current `FileReport.digest` has been loaded (also for a flags-only file, whose detail list is empty and says "No programs."), with the hint "Show the program details first." (`TRUST_NEEDS_DETAILS`, via `aria-describedby`). A file that is already trusted, does not need trust or has no digest never enables it.
- **Trust this file…** opens an inline confirmation in the same block (no modal): "k8x will run `aws` with your user rights whenever a window connects to a context of this file. Only trust files you got from someone you trust. Trust ends if the file changes." Buttons **Trust file** (primary) and **Cancel**; focus moves to **Cancel** (the safe default); Escape cancels. **Trust file** sends the digest that was displayed; if the file changed meanwhile the inline error says "The file changed. Review it again." and the block refreshes.
- Trusted: the block becomes an `ok` line "Trusted. Trust ends if the file changes." with **Revoke trust**; the live region announces "Trusted prod.yaml." / "Revoked trust for prod.yaml."
- Read-only settings: both buttons are disabled with the existing read-only reason.
- **Revoke (C4):** **Revoke trust** sends the file's `trustKey` (the exact key the trust is stored under, `revokeKey(file)`), never the displayed path; it is disabled when `revokeKey` is `null`. When the command reports that nothing was removed, the live region says "Nothing to revoke for prod.yaml. Reload to see the current state." instead of the success line. Removing a source also revokes the trust of its files (no extra prompt; the remove confirmation already says the source is forgotten).
- A program whose environment changes how it starts (C1, F1-F5: any variable outside the allow-list, e.g. `PATH`, `LD_PRELOAD`, `NODE_OPTIONS`, `AWS_PAGER`, `AWS_ENDPOINT_URL`, a malformed entry, or a gcp `cmd-drop-env`) is **not** trustable: the file's contexts show "This file changes how its program starts, so k8x will not run it." and no Trust button exists for them.
- A user with both a program (`exec`) and an auth-provider is **not** trustable (F4): the file's contexts show "This file gives one user two sign-in methods, so k8x will not use it." and no Trust button exists for them.
- A program path that is relative or inside the file's folder is **not** trustable: the file's contexts show the error "This file points to a program next to it, so k8x will not run it." and no Trust button exists.
- A reference outside the file's folder shows "This file points to a file outside its folder, so k8x will not read it." (no Trust button). A cross-file reference shows "This context uses a cluster or user from another file, so k8x will not connect it." (no Trust button).
- Terminal: a file kept out of the terminal `KUBECONFIG` shows the chip "Not in terminal" with the hint "A terminal opens only trusted files without cross-file names." When files were dropped for the 16 KiB cap the section shows a `warn` line "N files are not in the terminal because the list is too long."

## 3. Context picker

- Base contexts: today's text (`name`, `name (current)`). Contexts of an extra source: `name — prod.yaml` and `prod (current) — prod.yaml` (`contextOptionLabel`). Long labels are clipped by the native `<select>`; the full text is in `title`.
- Unavailable contexts (source unreadable): listed after the live ones, `disabled`, text `name — prod.yaml (unavailable)`; the reason is reachable via `aria-describedby` on the select pointing at a visually hidden line "Some contexts are unavailable. Open Settings > Kubeconfig sources."
- Contexts that need trust: listed with the live ones, `disabled`, text `name — prod.yaml (needs trust)`; contexts refused for a cross-file reference, a program path or a file reference: `disabled`, text `name — prod.yaml (unavailable)`. Neither can be selected; Settings explains why (§2.4).
- Shadowed contexts never appear in the picker (first wins).

## 4. Shadowed warning and unavailable notice

- Shadowed: the warning block under the list (wireframe), `role="status"`, headline from `shadowedHeadline`, one line per context from `shadowedLine` (max 5, then "and K more"). Not dismissible (it is state, not an event).
- Unavailable: the row error is the only notice; when at least one source is unavailable the section header gets a small `warn` chip "1 needs attention" (icon + text).

## 5. First-run empty state

Shown in the content area when `isFirstRun` (no context, no extra source, no base file read). Content (checklist 6: names the next action):

- Reuses the CS-52 `EmptyMain` (`ui/src/components/shell/EmptyMain.tsx`), no second empty state. Keep its `contextCount === 0` heading "No Kubernetes contexts found" and its "Reload contexts" button (both pinned by `App.emptyState.test.tsx:56-58`; no ack needed). Add an optional prop `onAddKubeconfig?: () => void`; when given (`isFirstRun`) `EmptyMain` renders a second, primary-styled CTA "Add kubeconfig" next to "Reload contexts" and the body copy becomes: "Add a kubeconfig file or folder. k8x reads it and never changes it. Or set KUBECONFIG and restart k8x." (≤ 80ch per line). The CTA opens Settings at the `kubeconfig` section (§0) with focus on the path field.
- The "Loading contexts…" and "Connect to a cluster" branches are unchanged.
- `CLUSTERS_EMPTY` (Settings › Clusters, frozen CS-52 OQ-3 copy "No clusters found. Add a kubeconfig file, then reload contexts.") is NOT changed by this slice: it is not referenced by any test, but it stays out of the allowed files so ClustersSection is untouched. Follow-up (record, not v1): point it at "Settings › Kubeconfig sources" once 36-3 has merged.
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
| notAllowed | This location is not allowed. Choose a file outside protected folders such as .ssh. |
| overLimit | Skipped: too many files or too slow. Remove a source, then reload. |
| needs trust (row, program) | This file can run a program on your computer. Trust it to enable its contexts. |
| needs trust (row, flags only) | This file turns off TLS checks or uses a proxy. Trust it to enable its contexts. |
| program path refused | This file points to a program next to it, so k8x will not run it. |
| program env refused | This file changes how its program starts, so k8x will not run it. |
| conflicting auth (`conflictingAuth`) | This file gives one user two sign-in methods, so k8x will not use it. |
| program details button | Show program details |
| program details truncated | Some details were cut or cleaned for display. |
| program details empty | No programs. |
| trust needs details | Show the program details first. |
| program line | `programLine` in `sources.ts` (format in §2.4) |
| interpreter warning | `<name> is a shell or script interpreter. Its arguments can run anything; only trust this file if you wrote it.` |
| nothing to revoke | Nothing to revoke for <label>. Reload to see the current state. (`revokeAnnouncement(label, false)`; `true` gives "Revoked trust for <label>.") |
| file reference refused | This file points to a file outside its folder, so k8x will not read it. |
| cross-file refused | This context uses a cluster or user from another file, so k8x will not connect it. |
| not in terminal | A terminal opens only trusted files without cross-file names. |
| paste name | Use a name like prod.yaml: letters, digits, - and _, ending in .yaml or .yml. |
| shadowed headline (1 / n) | 1 context is hidden because an earlier source defines the same name. / N contexts are hidden because earlier sources define the same name. |
| shadowed line | `<name> in <label> is hidden by <label>` |
| path check | `PATH_CHECK_REASONS` in `sources.ts` |

## 9. Out of scope / follow-ups

Native open/save dialog (OQ-2), "Test connection" button (OQ-4), palette command (OQ-1), recursive folders, file watching. (OQ-3 is decided: cross-file references are refused, §2.4, not warned about.)
