# Design review — cs-35-resource-list-ux

Reviewer: maintainer, personal approval of the mockup (https://claude.ai/artifact/YBpy82k5ap6zXWeGbLd9fV) on 2026-11-23 ("approve mockup"). Opus checked consistency of `feature.md`, `ui-ux.md` and `mockup.html` against `current-state.md` P1-P19 (jsdom smoke test 50/50, 0 JS errors).

Approved content:
- One list frame for every kind (header + count, namespace multi-select with chips, filter bar, toolbar, table, one state set: loading, empty, no match, 403 with hint, disconnected, stale).
- Status tone (icon + text + colour) for every kind; unified age format; truncation with `title`; header sort for every kind with `aria-sort` (3-state); column menu, resize and wide mode for every kind, persisted per kind.
- Row ⋮ menu and right-click menu, RBAC-filtered (SSAR, cached) with disabled-with-reason; Force delete / Force finalize only in the single-row Advanced group.
- Multi-select (checkbox, Space, Shift-range, Ctrl-click, Ctrl+A, Esc) and bulk bar: Delete always; Restart for Deployments/StatefulSets/DaemonSets; Cordon/Uncordon for Nodes; no bulk Scale or Force.
- Bulk delete: per-item RBAC ("Delete N of M"); dialog with up to 5 names + "and N more", Cancel focused, Enter never confirms; typed count when more than 10 items or the cluster is tagged prod; sequential execution with progress, Cancel remaining, Retry failed; names only for Secrets/ConfigMaps.
- Filter change unchecks hidden rows and announces it.
- Settings with defaults = recommendations: `table.sortCycle` (three-state), `table.confirmTypeThreshold` (10), `table.hiddenRowsOnFilter` (unselect), `table.rowMenuHover` (hover).
- OQ-35-1..14 decided per the recommendations in `ui-ux.md` §10.

Rulings for planning:
- Bulk actions reuse the existing per-object delete / restart / cordon commands and the existing policy, approval and audit path (one audit entry per object). No batch IPC; no policy change. S8 stays Zone C.
- Settings keys extend the closed `SettingKey` enum in `crates/k8x-config` → Zone A, `security-reviewer` on Fable (DECISIONS #41).
- SSAR command for row-menu RBAC (S6), watch for generic kinds (S5), multi-namespace fan-out (S4) and the Pod Warning events read (S9) are Zone B if the existing commands do not cover them; the planner greps before assigning the zone.
- Secret values never appear in any list, menu, dialog or copy action (CS-24).
- No new dependencies; inline SVG icons (#36).

Rebind (Opus, 2026-11-23): commits c871887 (design/tasks/spec) and ceb4553 (spec-owner rulings) add planning content only; feature.md, ui-ux.md and mockup.html are unchanged since fb864c8. The bulk "cluster tagged prod" trigger is ON HOLD pending a maintainer ruling (conflicts with DECISIONS #40(1)).

VERDICT: APPROVED
Reviewed-Commit: ceb4553afb84f59322156cc93f42fe0199ad8ac1

Rebind (Opus headless tick, 2026-11-24): 0a59bb8 changes one line of design.md §3 — "Threshold 0 = always" becomes "Threshold 0 = off for the count trigger" (maintainer ruling M1; IA-35-7b-a). This matches ui-ux.md §8 (`table.confirmTypeThreshold`: "5..50 or off"); the prod trigger and the normal confirm dialog are unchanged. feature.md, ui-ux.md and specs/ unchanged.

VERDICT: APPROVED
Reviewed-Commit: 0a59bb836800f12e8d36d67ef35a8128d919301c
