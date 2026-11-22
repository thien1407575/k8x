# cs-h9-gear-sidebar-resize — Tasks

> Routing: ONE slice, Zone C, done by Opus interactively (maintainer UX request). Zone C → no G2 review.

## Slice H9-1 (Zone C)
Allowed files:
- NEW `ui/src/components/shell/SettingsButton.tsx`
- NEW `ui/src/components/shell/SidebarResizer.tsx`
- `ui/src/components/shell/Sidebar.tsx` (optional `width` prop only)
- `ui/src/App.tsx` (titlebar button, `sidebarWidth` state, resizer render)
- NEW `ui/src/components/shell/SidebarResizer.h9.test.tsx` (acceptance, READ-ONLY after this change)
- NEW `ui/src/App.h9.test.tsx` (acceptance, READ-ONLY after this change)
- `openspec/changes/cs-h9-gear-sidebar-resize/**`
- `ui/src/App.layout.test.tsx` — superseded queries only (below)

## Superseded acceptance test queries (explicit, with reason)
`App.layout.test.tsx` lines 193, 553, 555, 557 query `getByRole("separator")` / `queryByRole("separator")` unnamed,
which assumed the main-split divider is the only separator on screen. The sidebar resizer (D3) is a second
separator, so these four queries now name the divider: `{ name: "Resize main groups" }` (MainSplit's existing
`aria-label`). Assertions (value 40, orientation vertical/horizontal, gone after unsplit) are unchanged.

READ-ONLY guards that must stay green: `Sidebar.test.tsx`, `App.navToggle.test.tsx`, `App.dock.test.tsx`,
`App.settings.test.tsx`, `App.newTerminal.test.tsx`, `App.icons.test.tsx`.

## Definition of Done
- [x] acceptance tests red → green; guards green
- [x] `just ui-check` green (3086)
- [ ] merged into `ai/cc/p1-integration`; installer rebuilt; maintainer retest: gear opens Settings, dragging the
      sidebar edge resizes it, arrows on the focused edge resize it
