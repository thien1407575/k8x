# cs-09b-yaml-text — UI/UX

Scope: the only built UI change is the toolbar format label in `ManifestEditor.tsx` (`proposal.md`, `tasks.md`).
Everything else below describes existing CS-09 behaviour, read from `ui/src/components/yaml/ManifestEditor.tsx`, so
reviewers can see the label in context. `docs/vi/design/ui-shell.md` was not re-read for this slice (no layout change).

## 1. Placement

The existing manifest tab of the YAML activity (`ManifestEditor`, `aria-label="YAML"`). Reached as before via the
`resource.editYaml` command (`ipc-contract.md` §29.1). No new command ID or keybinding.

## 2. Mockup

Main state (loaded, editable, not yet edited). Regions use code names.

```
+- manifest-editor ----------------------------------------------------------+
| app-config   ns shop · cluster kind · YAML      Edit the text to review      |  <- toolbar (label = view.format.toUpperCase())
| +- manifest-text (textarea, mono) ---------------------------------------+ |
| | apiVersion: v1                                                          | |
| | kind: ConfigMap                                                         | |
| | data:                                                                   | |
| |   mode: blue                                                            | |
| +-------------------------------------------------------------------------+ |
+------------------------------------------------------------------------------+
```

Loading (label already `YAML`, B16):

```
| app-config   ns shop · cluster kind · YAML                                   |
| manifest-loading: [#############    ] [########      ] [##########   ]       |
```

Edited, with the comment-drop hint (deferred, see §9 O1):

```
| app-config   ns shop · cluster kind · YAML · edited                          |
|              Comments are not kept when you review.   [ Review changes ]     |
| manifest-text (YAML with user edits)                                         |
```

Parse rejection (manifest-error, `role="alert"`; static text from `design.md` §2.1):

```
| ! invalid manifest document: YAML anchors and aliases are not supported      |
|   (line 4, column 7)                                                         |
|   Press Review changes to try again.                                         |
```

Read-only (masked Secret or > 1 MiB), existing notes: "Secret values are masked and cannot be edited here." /
"This object is larger than 1 MiB and is shown read-only." Dry-run ready, diff, Apply and ConfirmPanel are unchanged
from CS-09 (no new wireframe).

## 3. Components

| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `ManifestEditor` (`ui/src/components/yaml/ManifestEditor.tsx`) | `ManifestView.format` from `resource_manifest_view` | Toolbar label: `view.format.toUpperCase()`, fallback `"YAML"` while `view === null` (was `"JSON"`). Only changed line. |

## 4. States

- loading: skeleton (`manifest-loading`), label `YAML` immediately (B16).
- empty: not applicable (object always has text).
- populated: YAML text in the monospace textarea; label from backend (B17). Mock mode still reports `json`, so the
  label reads `JSON` there; that is correct (`proposal.md` Out of scope).
- error: parse rejection → `manifest-error` with the static message of `design.md` §2.1 (`IpcValidation`), retry =
  edit and press Review changes (existing text); load failure → existing "Close and reopen the tab to retry."
- disconnected / permission denied / conflict / invalid: unchanged from CS-09.
- long data: unchanged; > 1 MiB shows the existing read-only or too-large note; the textarea is not virtualized.

## 5. Interaction

Unchanged: textarea editing, Review changes button, Apply, confirm panel, Close tab; all keyboard reachable as in
CS-09. The label is static text, not focusable.

## 6. Accessibility

Label is plain text (no colour-only meaning). Textarea `aria-label="Manifest of <object>"`, `aria-readonly` and
`aria-describedby` for notes as existing. The hint in §2, if built, uses text only with an `info` icon
(`aria-hidden`) and is announced via the same `ManifestNote` pattern.

## 7. Untrusted content rendering

Manifest text is shown in a textarea (text only, no HTML). Bidi/invisible/control characters appear as visible
`\uXXXX` escapes inside double-quoted YAML scalars (B3), so cluster text cannot hide characters. Secret values stay
masked. Parse errors never echo the input.

## 8. Test & evidence mapping

- `says YAML while the object is loading`, `shows the format the backend reports once loaded`
  (`ManifestEditor.format.test.tsx`).
- Screenshot evidence per state, light + dark: deferred (pre-demo, DECISIONS #32); no EVD ID assigned in
  `design.md` §5. The comment-drop hint has no test.

## 9. Out of scope / open questions

Out of scope: Monaco, syntax highlighting, comment preservation, mock-mode YAML.

Self-check against `[doc]` items of `docs/agent/ui-quality-checklist.md`: items 1, 2, 3, 4, 7, 8, 9, 11 pass (no new
long strings, colours, modal, motion, type scale, selectability change or icon beyond the existing `Icon`); 5, 6, 10:
no new interactive component; existing states unchanged; the error text names the reason and the retry action. Deviations:

- O1: the visible comment-drop hint near Review (spec-owner request; `design.md` §6 Q2) is not in `tasks.md` Zone C
  scope (only the label) and has no test. Needs a `tasks.md` amendment plus a test, or ships as a follow-up. If built,
  reuse `ManifestNote` (checklist 3), show it only while `dirty`, text "Comments are not kept when you review."
- O2: checklist 5 (per-state hover/focus/disabled) is not re-listed for existing controls; they are unchanged from CS-09.
- O3: no screenshot evidence ID exists for the label states.
