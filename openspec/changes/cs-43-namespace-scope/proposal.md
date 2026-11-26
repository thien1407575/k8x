# CS-43 — One namespace scope for every kind

Source: Phase 4 critique §2 P1 #3 (`docs/vi/design/reviews/2026-11-26-phase4-visual-critique.md`) and its namespace items in §3. Mockup: `docs/vi/design/mockups/phase4-v1.html`, click the title-bar "Namespace" button; set Inspector=Node for the disabled state.

## Why (verified in code at base `ab9ef46`)

| Symptom (critique) | Cause in code |
|---|---|
| The title-bar control is disabled off the Pods tab ("Open a Pods tab to filter by namespace") | `App.tsx` `nsDisabledReason` is non-null whenever `liveActivity === null`; the picker only drives the Pods tab (`handleNamespacePick`). |
| Choosing a namespace opens a new tab | Every path goes through the shell `open` action: picker with 1 name → `workbench.switchNamespace` → `open`; palette `:ns` with a `gvr` scope → `view.showResource` → `open`. `dedupeKey` contains the namespace, so another namespace is always another tab. |
| Other kinds default to `default` and show 0 rows | A new tab takes the sticky namespace of the window; the user had no control to change it on that tab. |
| Cluster-scoped tabs carry a namespace | `view.showResource` pins the sticky namespace on cluster-scoped kinds too (`App.tsx` ~4521); `tabTitleParts` prints it. A Nodes tab is deduped per namespace. |
| No "All namespaces" in the control | The picker lists names only (cache-only). The palette already has the row. |
| List header and rows disagree | Header text is built from `appliedAst` / `liveNamespace` of the live Pods tab, rows from the subscription. Not reproducible by reading code; guarded by R-43-5. |

## What

1. One title-bar **Namespace scope** control, single choice + filter, with an "All namespaces" row; the full list shows before typing (names come from the same loader as the palette, plus the cache).
2. Choosing retargets the **focused namespaced list tab in place** (new reducer action `setNamespace`); no tab is opened. New tabs keep inheriting the window's sticky namespace (CS-27), so the choice carries to every kind opened next.
3. On a cluster-scoped kind (list or inspector) the control is **disabled with a reason**; such tabs open pinned to `*` and their tab label shows the kind, not a namespace.
4. List header and count are derived from the tab's pin and the rows shown.
5. Palette `:ns` already lists namespaces up front (`paletteNeeds(":ns ")`, `fuzzyScore("", x) = 0`, covered by `palette.test.ts`); its choice now also retargets in place.
6. Persistence needs nothing new: the pin lives on the activity and is already in the per-context layout (CS-31). See OQ-3.

Zone C only (`ui/`). No Rust, no IPC, no new dependency, no new command id, `registry.ts` untouched. `workbench.switchNamespace` keeps its schema and `agentAllowed:true`; it never carries a cluster or context (#34).

## Out of scope

- Per-namespace resource counts in the list (mockup fixture data; needs a count source). OQ-5.
- A multi-select picker. Subsets stay reachable through the filter bar `-n a,b` (CS-06b-2a). OQ-2.
- A separate window-level setting persisted outside the layout. OQ-3.
- CS-48 "Use as scope" on a Namespace object (it will dispatch `workbench.switchNamespace`; nothing to build here).

## Open questions

See `tasks.md`.
