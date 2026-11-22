# cs-h9-gear-sidebar-resize — Design

## D1 Settings button
`components/shell/SettingsButton.tsx`: icon-only button (inline SVG gear, DECISIONS #36 — no emoji; `Icon.tsx`
names are frozen so the SVG is local). `data-testid="settings-button"`, `aria-label="Settings"`,
`title="Settings (<chord>)"`, `aria-keyshortcuts`. Same styling as `NewTerminalButton`. Rendered in the titlebar
right cell after `NewTerminalButton`, inside the non-popout block (a pop-out window keeps compact chrome,
windowing-panels §10.4). Always enabled (Settings do not need a cluster). Click dispatches
`{ id: "workbench.openSettings", args: {}, source: "menu" }` — a user surface, never an agent one (#38).

## D2 Sidebar width
`Sidebar` gets an optional `width?: number` prop. When set, the EXPANDED `nav` gets `style.width = <width>px`
(the `w-58` class stays; the inline style wins). Absent prop = exactly the previous DOM. The collapsed rail
ignores it.

## D3 Resizer
`components/shell/SidebarResizer.tsx`, modelled on `MainSplit`'s divider: `role="separator"`,
`aria-orientation="vertical"`, `aria-label="Resize sidebar"`, `aria-valuemin=180`, `aria-valuemax=480`,
`aria-valuenow=<width>`, `tabIndex=0`, `data-testid="sidebar-resizer"`.
- Keys: ArrowRight +16, ArrowLeft −16, Home = 180, End = 480, all clamped; other keys are not consumed.
- Pointer: pointerdown records `(clientX, width)` and captures the pointer (if supported); pointermove sets
  `clamp(startWidth + dx)`; pointerup/cancel ends the drag. Double-click resets to 232.
- `clampSidebarWidth`, `SIDEBAR_WIDTH_MIN/MAX/DEFAULT` are exported.

## D4 App wiring
`App.tsx` holds `sidebarWidth` state (default 232, in-session). The resizer renders right after `Sidebar` only
when the sidebar is expanded (`!leftSidebarState.collapsed`), in both the docked and the overlay layout; in
docked mode the dock wrapper is `display: contents`, so the resizer is a flex sibling of the sidebar.
