# CS-44 — UI/UX

Mockup states to look at (`docs/vi/design/mockups/phase4-v1.html`, function `renderList()`): the centre list with kind = Deployments and scope = all namespaces; then the same list with 2 rows checked; then kind = Pods. The top "Mockup controls" bar and the "Notes" drawer are mockup chrome, not product.

## Header (one row, wraps on narrow widths)

`[Title] [count] [scope · freshness · live status]  ………  [Filter <kind>  /] [Refresh] [Columns] [Density|Wide]`

- Title: `<h2>`, `text-lg font-semibold`, friendly name (design §4). Count: `text-xs text-faint`, polite live region. Meta: `text-xs text-muted`.
- Filter: one input, placeholder `Filter deployments`; `/` focuses it (existing key). Tooltip = kubectl syntax hint. On Pods, Copy kubectl stays inside the filter group.
- Controls: icon-only `IconButton` (#57): `aria-label` + tooltip, hit target ≥ 24px (CS-45, merged), visible focus ring. Exception: the Columns menu opener keeps its visible text `Columns` (CS-38 K7, #57 "icon may be misread" carve-out; pinned by `iconActions.test.tsx:95-100`, `PodsColumnsMenu.test.tsx:18`; no `columns` icon exists). It sits in the control group with the same height. Fixed order **Refresh, Columns, Density** (Pods) and **Refresh, Columns, Wide** (generic). Extras always last.

## Bulk strip (always 32px, `h-8`)

- Idle: `Select rows for bulk actions`, `text-xs text-faint`, vertically centred. Not a toolbar (no `role=toolbar`, no `bulk-bar` id).
- Selected: `N selected · Clear` left, actions right (existing BulkBar buttons), left accent border as today. Same height, so the table does not move.
- Denied (RBAC) and result lines appear **under** the strip (`text-warn` / `text-muted` / `text-err`), only after the user acts.
- No checkbox column (for example ClusterRoles without bulk): no strip at all.

## Warning column (Pods)

After Restarts. Text `BackOff` in `text-warn`; `BackOff ×3` when several; `—` (`text-muted`) when none. Tooltip = event message (text). Header `Warning`, hideable from Columns.

## Actions column

One trailing narrow column; the header text is visually hidden (`Actions`). It holds the Logs icon button and `⋯`, right-aligned, `gap-1`.

## Empty / error / loading

Copy comes from `listStateMessage`, unchanged. The header, namespace chips and bulk strip stay mounted so nothing shifts. Error shows Retry / Refresh discovery / Reload (generic) inside the frame; forbidden never does.

## Tabs

Two-line tab: the top line is the full kind name (`DaemonSets`), `truncate` with `title` for overflow; the bottom line is the object or namespace, as today.
