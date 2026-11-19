# CS-26 - ui-ux.md

Reference: `mockup.html` in this folder (approved v7, 2026-11-19). Tokens only (`index.css`); no literal colours in components.

## Tab strip (all zones, `TabStrip.tsx`)
- Container `role="tablist"`, `aria-label` = zone label (existing). Each tab `role="tab"`, `aria-selected`, roving `tabindex` (0 on the active tab), ArrowLeft/Right (wrapping), Home/End (existing).
- `aria-label` of a tab stays `activityTitle`-derived; preview/pinned state is appended: `<title> (preview)` / `<title> (pinned)`. The sr-only full title from 26-2 is kept; state is conveyed by the aria-label and the `data-preview` / `data-pinned` attributes, never by italics or colour alone.
- States: preview (name italic, `data-preview="true"`), pinned (pin icon always visible, `data-pinned="true"`, `tab-pinned` marker kept), active, stale (existing). The pin icon is a real `<button aria-label="Pin tab" | "Unpin tab" aria-pressed>` (not `aria-hidden` as in the static mockup); close x is `<button aria-label="Close tab">`. Both actions are also reachable from the tab context menu, so keyboard users need no extra Tab stops.
- Context menu: `role="menu"` `aria-label="Tab actions"`, items `role="menuitem"`: Pin/Unpin, Duplicate, Close, disabled `Open in new window - P2-4` (`aria-disabled`). Opened by right click, Shift+F10 or the ContextMenu key; Esc closes and returns focus to the tab; focus moves to the first item on open; Up/Down move between items.
- Keyboard: Ctrl+W closes the focused tab; Duplicate has no chord in this change.

## Inspector (right zone)
- Same `TabStrip` component (zone `right`); same roles and labels, `aria-label` = the right-zone label. The preview rule differences are behavioural only (design.md R-26-6/7).
- Rows: `d` / Enter keep their current meaning; Enter keeps DOM focus on the grid, `d` moves focus into the inspector view (existing `setInspectorFocus` contract).
- No live-region announcement on preview replacement (the object name is announced by the inspector heading when `d` moves focus).

## Sidebar
- Click / Enter = open in preview; Ctrl/Cmd+click and middle-click = new tab (tooltip says so). Dot and group colours per 26-2.

## Terminal button (titlebar)
- `<button type="button">` text `Terminal`, `aria-keyshortcuts` from the keybinding, tooltip `New terminal (<chord>)`; `disabled` when no cluster; same focus ring as other titlebar buttons; placed after the New window button.

## Panels (26-6)
- Header buttons: Pin toggle `aria-pressed`, `aria-label="Pin <Panel>"` / `"Unpin <Panel>"`; Hide button `aria-label="Hide <Panel>"`. Rails: `aria-label="<Panel> rail"`; restore button `aria-label="Show <Panel>"`; rail dots/labels are buttons whose accessible name is the group/panel name.
- Auto-hide overlay: opens on hover, rail click, or the panel chord; Esc closes and returns focus to the rail button; never closes while `document.activeElement` is inside the panel. `prefers-reduced-motion: reduce` disables the slide transition.
- Shortcuts unchanged: Ctrl/Cmd+B, Ctrl/Cmd+J, Ctrl/Cmd+Shift+Y.

## Contrast / motion
- Pin icon, italic names and rails use existing text tokens (AA on all surfaces). Panel slide <= 120 ms, off under reduced motion.
