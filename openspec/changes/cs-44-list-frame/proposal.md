# CS-44 — Shared ListFrame + list header (folds CS-35c)

Phase 4 (approved 2026-11-26). Zone C, UI only. Sources: critique §3 "List / ListFrame"; mockup `phase4-v1.html` `renderList()` (centre list, header row, filter, icon group, "Select rows for bulk actions" bar); CS-35 `tasks.md` R-G2-35-1/2.

## Problem (verified against code at base `ab9ef46`)

- `ui/src/components/list/ListFrame.tsx` exists but **no table uses it** (R-G2-35-1). `ResourceTable` and the Pods view (`App.tsx` `renderPodsView`, ~5010-5135 after the G1 sync) each hand-roll a different header.
- `ResourceTable.tsx:1132` title is the raw `target.gvrKey` ("apps/v1/deployments"). Pods view has no title.
- `FilterBar.tsx:241` has one hard-coded placeholder (kubectl syntax, pods wording) for every kind.
- Pods bulk (`BulkBar`, selection) lives inside `PodsTable.tsx:744`, so the reserved slot for Pods is rendered by `PodsTable` through an exported `BulkSlot`, not by the App-level frame.
- `TabStrip.tsx:386` renders `tabTitleParts().kindShort` (`ds`, `sts`, `cm`, `pvc`, `sa`, `rb`, `crb`).
- Header controls differ: Pods = Density, Refresh (App toolbar) + Columns (beside filter) + Copy kubectl (inside FilterBar); generic = Wide, Columns, Refresh.
- `BulkBar` mounts only while rows are checked, so the list jumps; its `w-full` result block and denied lines grow it further.
- Empty value is shown three ways: `—` (`age.ts`, Pods ports/usage), `<none>` (`cellText`, labels), other strings.
- Two `Actions` column headers in `PodsTable.tsx:934-943` (Logs column + row menu column); one in `ResourceTable.tsx:1024`.
- R-G2-35-2: no Warning column on Pods.

## Already fixed (dropped from scope)

- Wide and Refresh are icon buttons (CS-38, `IconButton`). Row menu exists (CS-35/CS-40).
- List states (loading, empty, no-match, forbidden-without-Retry, error) already ship in `ResourceTable` and in `deriveListState` / `listStateMessage`.

## Decided

1. **ListFrame becomes the one frame** and gains the slots ResourceTable needs (`testIdPrefix`, `meta`, `controls`, `notices`, `errorActions`, `selectable` + `bulk`). ResourceTable keeps every pinned `resource-*` test id through `testIdPrefix="resource"`, so no pinned ResourceTable test changes.
2. **Friendly title** = `kindTitle(kind, resource)` (new pure fn): sidebar static label first, then discovery `Kind` pluralised (PascalCase, same style as the sidebar), then capitalised resource. The tab uses the same text (full name, no abbreviation).
3. **Filter placeholder** = `Filter <title lower-case>` (mockup). The kubectl syntax text moves to the input `title` tooltip and an `aria-describedby` hint; nothing is lost.
4. **One header order**: `[title · count · scope] … [filter] [Refresh] [Columns] [Density] [extras]`. `extras` = kind-specific only: Wide (generic), Copy kubectl (Pods).
5. **Bulk slot reserves its height**: a fixed `h-8` row (`data-testid="bulk-slot"`), always mounted when the table is selectable. The `bulk-bar` test id is kept for the real bar only, so `BulkTables.test.tsx:27,31,43` ("no bulk-bar when nothing selected") stay green. Result summary and denied lines move out of the bar row and render under it inside the slot (design §2); the row never wraps.
6. **One empty glyph** `EMPTY_GLYPH = "—"` (`lib/table/emptyGlyph.ts`). Display cells go through `displayCell`. `cellText`/`NONE_TEXT` and `labelsText` stay as-is (pinned: `table.test.ts:58,180`, `PodsTable.labels.test.tsx:62`, `labels.test.ts:36`).
7. **One `Actions` header** per table (Pods: Logs button and row menu share one trailing column).
8. **Pods Warning column**: opt-in `warnings` prop on `PodsTable`. Data comes from the existing `listResourceTable` on `v1/events` with `fieldSelector=type=Warning`, joined by pure `podWarnings(...)` from the row's `Object` cell (`pod/<name>`) and `namespace`. No new IPC.

## Slices (3)

| Slice | Content |
|---|---|
| 44-1 | ListFrame slots, FilterBar placeholder, emptyGlyph, kindTitle, bulk slot, ResourceTable adoption |
| 44-2 | PodsTable (single Actions column, Warning column, glyph) + Pods header via ListFrame in App.tsx + warnings wiring |
| 44-3 | Full tab names (`tabKindLabel`, TabStrip) |

## Critique §3 items not in the brief: ownership

| Item | Owner |
|---|---|
| Focus border too heavy; table font 11.56px, mono/sans mix; ⋯ hover-only | CS-45 |
| ClusterRoles bulk toolbar with no checkbox | 44-1 (bulk slot rendered only when `selectable`; ResourceTable passes it iff the checkbox column exists) |
| Nodes/Events columns wrap | deferred, Open question 3 |
| Nodes no row action; row menu content | CS-49 |
| CPU/MEM/Ports show "—" | CS-54 (demo data); glyph unified here |

## Open questions

1. Unify `<none>` (labels, kubectl-style) into `—`? Recommendation: **no in this CS**. Pinned tests; revisit in a later polish CS with an ack.
2. Does Wide sit before or after Density in `extras`? Recommendation: extras trail after Density (ui-ux.md).
3. Nodes/Events wrap fix? Recommendation: separate small CS (`whitespace-nowrap` + per-kind min widths).
4. Warning column default: visible or opt-in? Recommendation: **visible by default** (R-G2-35-2 asks for it); cost is the declared App header-list Integrity-ack in tasks.md. Opt-in would need default-hidden column state (new machinery in `podColumns.ts`).
5. Sidebar shows CRD items as the singular `Kind` (`ClusterIssuer`) while title and tab now show `ClusterIssuers`. Recommendation: leave the sidebar (out of scope); follow up in CS-53/polish if it reads badly.
6. Events fetch cost on all-namespaces scope: one extra `listResourceTable` (limit 500, server-filtered `type=Warning`) per Pods list load, refreshed with the 60 s poll, never per row. Recommendation: accept; skip the fetch when the Warning column is hidden.
