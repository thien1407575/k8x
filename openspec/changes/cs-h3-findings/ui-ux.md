# cs-h3-findings — UI/UX (one new toast; no mockup needed)

Scope: finding H3-12 only. All other UI items change no pixel. Follows `cs-31-layout/ui-ux.md` section 6 toast rules (OQ-25).

## Layout toast `loadFailed`
- **When:** the `layoutGet()` call made on mount / on every window binding rejects (any `IpcError`, or a non-IPC failure), and that load is still the
  current one (a superseded load shows nothing).
- **Where / how:** the existing `data-testid="layout-toast"` slot, `role="status"`, non-modal, same styling as `defaulted`/`saveFailed`.
- **Text (static, exact):** `The saved layout could not be loaded. Changes to the layout will not be saved until you run Reload layout.`
  The cause (message, path, id) is never shown.
- **Action:** one button **Reload layout** (same handler and visible label as on the `defaulted` toast; it runs `workbench.reloadLayout`).
  No **Reset layout** button: the file's state is unknown and a reset deletes this window's saved entry.
- **Dismiss / replace:** replaced by any later layout toast; cleared by a successful reload (`applyLayoutView` sets it to `null`/the new toast).
- **Keyboard / a11y:** the button is reachable by Tab in DOM order after the page content like the other toast buttons; text contrast and
  focus ring as the existing toasts; no focus is stolen on appearance; announced politely (`role="status"`).
- **States unchanged:** while the load has failed the layout role stays unset and nothing is saved (safe direction); Reload layout success restores
  normal saving.
