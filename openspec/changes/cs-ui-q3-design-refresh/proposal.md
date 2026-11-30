# cs-ui-q3-design-refresh — Proposal

## Why

The maintainer reports the shipped UI is "still ugly": text/icon display errors and text-arrangement errors. The approved direction is `docs/vi/design/mockups/design-refresh-v1.html` (commit 39ff5842). This change applies it to the real components in small UI-lane slices, with colour tokens, one alignment grid, quieter chrome and no information repeated.

## Principles (from the mockup, binding)

1. Colour only for abnormal state. A healthy status is neutral text plus a small dot. Restarts > 2 are red. No error row tint.
2. Each piece of information appears once (the cluster name once; the view header is `Pods` + count + Live).
3. One alignment grid: header and cells share padding; numeric columns are right-aligned with tabular-nums; one nil glyph.
4. Fewer borders: ghost icon buttons; row actions visible on hover, selection or focus; no nested bordered cards in the Inspector.
5. Regular-weight mono only for resource names, images, IDs and numbers.

## What changes (Zone C only: `ui/src/**`)

| Slice | Scope |
|---|---|
| q3-1 | `index.css` token deltas (dark + light), UI font `"Segoe UI Variable Text"` first, mono `"Cascadia Mono"`, drop the `tr.err > td` tint. Names unchanged. |
| q3-2 | Neutral healthy status (Pods + generic tables), restarts > 2 red, shared `th`/`td` padding, right-aligned Restarts/Age headers, sort button without inset. |
| q3-3 | Ghost icon buttons (new `variant="ghost"` on `IconButton`, frozen constants kept), unboxed row menu and Logs button, visible on hover/selected/focus-within. |
| q3-4 | Pods header: drop the repeated scope line (single namespace), neutral Live, status chips onto their own token-only row, idle bulk hint becomes `sr-only`. |
| q3-5 | Quiet context picker (still a native select); Helm row on the group-header grid. |
| q3-6 | Inspector header: wrapped (not ellipsised) name, unboxed state chip and namespace, container blocks without nested cards. |
| q3-8 | Regular-weight mono: drop `font-medium/semibold/bold` from `mono` text (11 sites in 10 files: Inspector headings and container name, object inspector name, env/config/spec names, three dialog titles, manifest editor label). Order: after q3-7. |
| q3-7 | One nil glyph: UI components import `EMPTY_GLYPH` (pure source dedupe, no visible change). Lowest priority; may be deferred. |

Out of scope: Rust, IPC, `bindings.ts`, `docs/vi/TASKS.md`, dependencies, new icons, behaviour changes, theme persistence, the window chrome theme.

## Audit findings: status checked against code (base `66dae06e`)

Confirmed and addressed:

- Healthy status coloured green in both tables (`PodsTable.tsx` `TONE_CLASS`, `ResourceTable.tsx` `TONE_VIEW`). q3-2.
- Header inset exists only in `PodsTable` (sort button `rounded px-1`) so headers sit 4px right of cells. q3-2.
- `Pods · namespace: X` duplicates the namespace shown by the breadcrumb/scope. q3-4. The subset form (`namespaces: a, b, c`) is the only place that lists a subset, so it stays (`App.subset.test.tsx:144`).
- Live is green text. q3-4.
- Status chips hard-code Tailwind palette (`sky`/`slate`/`dark:`) and wrap inside the filter slot. q3-4.
- Idle bulk hint is always visible text. q3-4.
- Row actions are boxed and always visible (row menu 60% opacity, Logs boxed). q3-3.
- Helm row is about 4px right of group labels (`gap-1.5` vs `gap-1` + 2px `border-l`). q3-5.
- Inspector name truncated; header chips and container cards boxed. q3-6.
- Heavy mono: `mono` combined with `font-semibold`/`font-medium` at 11 sites (`InspectorFrame.tsx:119,128`, `InspectorView.tsx:731`, `ObjectInspector.tsx:768`, `InspectorEnvironment.tsx:304`, `InspectorPodConfig.tsx:314`, `InspectorPodSpec.tsx:225`, `PortForwardDialog.tsx:242`, `ServicePortPopover.tsx:231`, `PodExecPicker.tsx:115`, `ManifestEditor.tsx:335`). q3-8. The LogsView level tag (`LogsView.tsx:598`) is a label, not a name, and is exempt.

Not confirmed in code (called out, NOT fixed, no test written):

- "Mixed dash glyphs": the source already uses one em dash everywhere (`EMPTY_GLYPH`, `NO_VALUE`, ~28 literals). q3-7 only dedupes the declarations; visible mixing, if any, comes from data.
- "Cluster name appears 4 times": the code shows at most the picker, banner and one more; a `ClusterNameOnce` test already pins part of it. The fourth occurrence could not be located statically; needs a live-app look.
- "Thick scrollbar": already a themed 10px scrollbar (`index.css`). No change.
- "Inspector tabs wrap": no wrapping found in `InspectorTabs.tsx` (single scroll row). No change.

## Spec-owner rulings needed

Existing tests must NOT be edited by implementers. None of the slices is expected to break an existing test, because every change keeps the asserted hook (class token, test id or text). Rulings are listed so the spec owner can pre-approve the edge cases:

- **R-1 (conditional)**: `ui/src/components/list/RowMenu.hit.test.tsx:24-27` pins `opacity-60` at rest plus `group-hover:opacity-100`, `focus-visible:opacity-100`, `focus-visible:ring-2` for `hover="hover"`. q3-3 keeps all four: no ruling needed if the rest state stays `opacity-60`. If the maintainer wants a quieter rest state (`opacity-40`, matching the mockup), proposed new expectation: line 25 `expect(t).toContain("opacity-40")`; `opacity-0` stays banned by line 21 (never invisible, cs-45).
- **R-2 (none)**: `ui/src/components/PodsTable.test.tsx:33` expects the class `err` on abnormal rows. q3-1 removes only the CSS tint, the class stays, test stays green.
- **R-3 (none)**: `ui/src/components/list/ListFrame.cs44.test.tsx:126` pins `min-h-8` for the bulk slot; q3-4 keeps the reserved height and only makes the hint `sr-only`.

## Open questions (default applied)

1. Rest opacity of row actions: keep `opacity-60` (default; no test change) or `opacity-40` (R-1)? Recommend keep `opacity-60`: contrast of a dimmed control at 40% falls below 3:1.
2. q3-7 (nil glyph dedupe, 14 files, no visible change) and q3-8 (mono weight, 10 files): do now or defer? q3-8 changes visible weight; q3-7 does not. Recommend q3-8 now (maintainer-visible), q3-7 deferred unless the queue is idle (drift protection only).
3. Live status text keeps `updated Ns ago` (default) while only the tone becomes neutral; the mockup shows bare `Live`. Recommend keep the age text: it is the only staleness signal besides the `stale` label.

## Accessibility (must not regress)

Status never relies on colour alone (dot + text stay); focus ring unchanged (`index.css` base + `focus-visible:ring-2` on ghost buttons); pointer targets >= 24px (`min-h-hit`/`min-w-hit` kept); reduced-motion block untouched; both themes keep text tokens >= 4.5:1 on bg, bg2, panel and panel2 (`index.refresh.css.test.ts`, `kindColors.css.test.ts`).
