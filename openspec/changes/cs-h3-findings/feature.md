# cs-h3-findings — Feature description

This change adds no feature. It tightens behaviour users can notice in six places; everything else is internal hardening.

## User-visible behaviour

| Area | Before | After |
|---|---|---|
| Layout load fails (IPC error) | Silent: the window never saves the layout and says nothing | A static toast says the saved layout could not be loaded and offers **Reload layout**; the window still does not save until a reload succeeds (H3-12) |
| Switching cluster inside a window within 500 ms of a layout edit | The pending edit was dropped | The pending edit is saved for the old cluster *before* the switch starts (H3-11) |
| A layout save fails, then any later change | Not retried when the projection is identical to the failed one | Retried on the next change, as the existing toast text promises (H3-13) |
| Reload layout when an unpinned tab equals a restored pinned tab | Both are shown side by side | Only the restored pinned tab is shown; session tabs and tabs with different targets are never touched (H3-14) |
| Ctrl/Cmd+click on a name in `kubectl get <non-pod kind>` output | Could link a name that merely matches a pod name | Links only for pod listings (H3-9); a stale link after later non-`get` output is gone (H3-10) |
| Terminal started with a script operand (`bash run.sh`, `zsh run.zsh`) or fish `-ic` | Integration "active" but no marks, or integration injected into a command-mode shell | Plain terminal, no chips, no detection (fail closed) (H3-3/H3-4) |
| zsh login shell | The user's `~/.zprofile` was skipped | `~/.zprofile` runs as in a normal login (H3-7) |

## States and errors
- The new toast is the only new state; it reuses the layout toast slot, is non-modal (`role="status"`), static text, never echoes a cause.
- All other changes are silent or fail closed.

## Out of scope
- Multi-process last-writer-wins for `layout.json` (known limitation, unchanged).
- Rebinding a pop-out window (OQ-1), `NotWritable` wording (OQ-2), `-o`-style shell options (OQ-5).
- No new keybinding, command, palette entry, IPC command or event; no setting.
