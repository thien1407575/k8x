# cs-ui-q4-layout-fixes — Proposal

## Why

A live audit of the shipped app at 1280x800 (2026-11-30, after cs-ui-q3 merged into p1-integration at `0f0f0068`) found layout defects that cs-ui-q3 explicitly left out ("Not in this change", `cs-ui-q3-design-refresh/design-review.md`). Two are functional: the namespace popover pushes the whole app sideways, and visiting Nodes or Namespaces silently resets the namespace scope from All to the context default. The rest make the top bar, the lists and the Inspector hard to read at a normal window size.

The cs-ui-q3 principles and rulings stay binding: B1 (row actions rest at `opacity-60`), B2 (row class `err`, bulk slot `min-h-8`), B8 (fake data only), and the G2 conditions (`g2-review.md`). The visual source stays `docs/vi/design/mockups/design-refresh-v1.html`; nothing here changes the approved direction.

## Scope (Zone C only: `ui/src/**` and `openspec/changes/cs-ui-q4-layout-fixes/**`)

No Rust, no `bindings.ts`, no `package.json`, no Zone A file, no new dependency. Fake or demo data only.

| Slice | Defect(s) | Scope |
|---|---|---|
| q4-1 | 7 | Scrollbars without arrow buttons (`index.css`). |
| q4-2 | 3 | Namespace scope survives a visit to a cluster-scoped list (App fallback). |
| q4-3 | 1, 2 | Components of the top bar: scope control, breadcrumb. |
| q4-4 (after q4-2, q4-3) | 1, 5 | `App.tsx`: title-bar grid cells, status pill name made `sr-only`, Nodes usage headers; `ContextPicker.tsx` width cap. |
| q4-5 | 4, 5 | List layout: shrinkable frame, content-sized tables, Name before Namespace, no-wrap cells. |
| q4-6 (after q4-5) | 5 | Cell text: `<none>` / `<unset>` and "N/A (reason)" become the empty glyph. |
| q4-7 | 6 | Inspector: relative times, `Ready` wording, `YAML` section title, cropped Topology canvas. |
| q4-8 | 7, 8 | Sidebar dots (8px), wrapped custom-resource group names, undimmed chip counts. |

## Audit findings: status checked against code (base `0f0f0068`)

Confirmed and addressed (each has a red test, see `tasks.md`):

1. Top bar. The page grid is `auto | minmax(0,1fr) | auto`; the left title-bar cell spans only the `auto` column (`App.tsx:6576`, `col-start-1 col-end-2`), so the `1fr` column of row 1 stays empty and a long breadcrumb grows column 1 into the right cell. The right cell has no `whitespace-nowrap`; `Mark as safe` (`App.tsx:6663`) and the namespace trigger (`NamespaceScope.tsx` trigger) can wrap. The disabled scope control prints a full sentence (`ns-scope-reason`, `NamespaceScope.tsx`). Breadcrumb crumbs truncate (`max-w-40 truncate`, `Breadcrumb.tsx`) without a `title`. The context name is a text node twice in the window, measured at base: the `cluster-banner` chip and the status pill `banner-pill` (`App.tsx:6972-6975`, `6990-6993`). The audit counted 4 in the live app; the other two are the native select's selected value and one more surface that is not a text node in jsdom (see OQ-1).
2. Namespace popover. `NamespaceScope.tsx` panel is `absolute left-0 ... w-72` inside the right-aligned cell, so it extends past the right edge and the body gets `scrollLeft`.
3. Namespace scope reset. Reproduced by `App.q4.nsReset.test.tsx` (4 red). Cause: a sidebar click opens a PREVIEW tab (`shellStore.ts` `replacePreview`, CS-26-4 rule 3); a cluster-scoped kind replaces the unpinned namespaced preview tab, which leaves `recency`; `stickyNamespace` then returns `null` and `App.tsx:1893` falls back to `pinned?.defaultNamespace`. The existing `App.stickyns.test.tsx` pins the tab (`deploymentsIn`, comment "Pin the tab ... so the CS-27 invariant is still exercised") and therefore never saw the bug.
4. Table width and filter row. `ListFrame.tsx` root has no `min-w-0`, so inside the flex row it grows to the table's content width and an ancestor with `overflow-hidden` clips Node, IP, Age and Actions. The filter/controls group (`flex min-w-0 flex-wrap ... ml-auto`) wraps misaligned when the Inspector narrows the frame. Both tables use `w-full` (`PodsTable.tsx:834`, `ResourceTable.tsx:1088`), so a two-column Namespaces table stretches Name over the full width.
5. List inconsistency. Generic table puts Namespace before Name (`ResourceTable.tsx:1096`) while Pods puts Name before Namespace. The Namespace cell wraps (`ResourceTable.tsx:1192`, `PodsTable.tsx` namespace cell). Row height: both set a 30px inline height (`ROW_SIZE = 30`, Pods compact 30), but the Pods action cell is `px-2 py-1` around a 24px button (32px), so the row grows; live 38 vs 33 is content-driven and is checked by EVD-cs-ui-q4-1, not in jsdom. Nodes headers read `CPU (metrics-server)` (`App.tsx:426-427`) and an unavailable cell prints `N/A (metrics-server not available)` (`ResourceTable.tsx:1223`). `displayCell` passes `<none>` / `<unset>` through (`emptyGlyph.ts`).
6. Inspector. Created shows the raw instant (`InspectorView.tsx:1107`; `ObjectBody.tsx:157` appends it in parentheses); condition `Since` shows the raw instant (`ConditionsTable.tsx:44`); a container prints `Ready true` (`InspectorView.tsx:751`); the YAML tab's section is titled `Raw JSON` (`InspectorView.tsx:528,1151`, `ObjectBody.tsx:1033`); the Topology svg is always five layers wide (`layout.ts` width) so a lone root leaves a blank canvas with a scrollbar.
7. Scrollbars and sidebar. `:root` sets `scrollbar-color` (`index.css:189`); in Chromium 121+ the standard properties take over and the `::-webkit-scrollbar` rules are ignored, which is consistent with the native arrow buttons (to be confirmed live, OQ-4). A custom-resource group name is `truncate` with a fixed `h-6.5` row (`Sidebar.tsx` group row).
8. Dark theme. The status chip count carries `opacity-70` (`PodsStatusChips.tsx:42`). The storage dot is not a token problem: `q4.theme-and-source.test.ts` (green guard) shows every group token is at least 3:1 on all four dark surfaces, storage included. The dot is 6px (`size-1.5`, `Sidebar.tsx`); q4-8 enlarges it to 8px and the live check decides whether anything else is needed (OQ-6).

Dropped, already fixed by cs-ui-q3 (no work, no test):

- "Select rows for bulk actions" line: now `sr-only` (`list/ListFrame.tsx:55`, q3-4, `ListFrame.refresh.test.tsx`).
- Boxed row `...` and Logs buttons: ghost `IconButton` and `RowMenu` (`PodsTable.tsx` Logs `variant="ghost"`; `RowMenu.ghost.test.tsx`, q3-3). The generic table uses the same `RowMenuButton` (`ResourceTable.tsx` row-menu cell), so it inherits the ghost style. If the live app still shows a box, that is a q3-3 regression and goes to CS-H2.
- Inspector title truncated with free space: wraps and keeps `title` (`InspectorView.refresh.test.tsx`, q3-6).
- Pods header scope line and green Live: q3-4.

Out of scope:

- The Inspector YAML tab secret-env redaction gap: a separate Zone A/B change that waits for the maintainer. q4-7 only changes the section label on the YAML tab and does not touch the manifest loader, masking or any redaction path (so no `security-reviewer` run is needed for this change).
- Theme persistence, window chrome theme, new icons, new dependencies.

## Rulings needed

Existing tests are not edited. Existing tests pin today's behaviour and constrain the design:

- `NamespaceScope.test.tsx:94` pins the text and test id of `ns-scope-reason`, so the reason becomes `sr-only` (kept in DOM and in the `title`), exactly how q3-4 handled the bulk hint.
- `index.css.test.ts:195` pins `scrollbar-color` and the webkit thumb rule, so q4-1 adds `scrollbar-width: thin` and a hidden `::-webkit-scrollbar-button` instead of removing `scrollbar-color`. If the live check (EVD-cs-ui-q4-3) shows arrows remain, removing `scrollbar-color` needs an `integrity-ack` edit of that test; the worker must escalate, not edit.
- `App.icons.test.tsx:139-142` pins the status pill's `context` icon and the name in its `textContent`, so the pill keeps both and the name only becomes `sr-only` (OQ-1).
- `lib/inspect/inspect.test.ts` pins `stateText` (`Running since <instant>`), so the Inspector formats the instant in `InspectorView` and leaves `stateText` alone.
- `App.stickyns.test.tsx` keeps pinning the tab; it stays green and unedited. The new regression lives in `App.q4.nsReset.test.tsx`.

## Open questions

See `design.md` (OQ-1 to OQ-6), each with a recommended option that this change already assumes.
