# UI/UX description template — `openspec/changes/<change-id>/ui-ux.md`

Mandatory when the change touches `ui/`. Written by the designer agent, approved by Claude before code.
Must follow `docs/vi/design/ui-shell.md` (layout, activities, keybindings, when-clauses) and `docs/vi/design/ipc-contract.md` (commands/events/payloads). Visual reference: `docs/vi/design/k8x-ui-demo.html`. Do not invent IPC commands or payload fields that are not in `design.md`/`ipc-contract.md`.
Self-check the draft against the `[doc]` items of `docs/agent/ui-quality-checklist.md` and list every deviation under "open questions" (section 9).

```markdown
# <change-id> — UI/UX

## 1. Placement
Activity / view / panel in the shell (ui-shell.md section ref). How the user gets there (click path, command ID, default keybinding).

## 2. Mockup
ASCII wireframe (required) for the main state; optional HTML snippet. Label every region with the component name used in code.

## 3. Components
| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|

## 4. States (each needs wireframe or exact description)
- loading (skeleton/spinner, after how many ms)
- empty (exact text + call to action)
- populated (columns, sort, truncation, number/age formatting)
- error per IpcError kind (exact text, retry action)
- disconnected / context switched / permission denied
- long data (1000+ rows: virtualization? cap?)

## 5. Interaction
Mouse, keyboard (all actions reachable by keyboard; command IDs + default keybindings), focus order, selection model, context menu.

## 6. Accessibility
Roles/labels, focus visible, contrast (light + dark theme), no colour-only status, screen-reader text for status badges.

## 7. Untrusted content rendering
Cluster-sourced strings rendered as text only (no HTML injection), truncation, masking of Secret values.

## 8. Test & evidence mapping
UI acceptance tests (vitest/Testing Library names) per state; evidence IDs EVD-<change-id>-N (screenshot per state, light + dark).

## 9. Out of scope / open questions
```
