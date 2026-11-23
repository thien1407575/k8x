# CS-35 — Resource list UX: layout, display and interaction of the main-panel tables

> Maintainer request (2026-11-23, verbatim): "với panel chính tiếp tục tham khảo bố cục và cách hiển thị, tương tác user của các resource trong freelens"
> Base: `ai/cc/p1-integration` (`6c35982`). Status: DESIGN (feature.md + ui-ux.md + mockup.html). Opus self-approves the design (DECISIONS #52); the maintainer approves only principles. Companion: CS-34 (inspector), so the list and the inspector look like one product.

## Why

Two table implementations grew apart: `PodsTable` (rich: status, sort, column menu, resize, density, live watch) and the generic `ResourceTable` used by every other kind (plain text, no sort, no column menu, no live data, no status colour). `current-state.md` lists 19 problems (P1..P19). The biggest are P1 (a Deployment at 0/3 or a NotReady Node looks healthy: breaks colour+icon+text), P3/P4 (no sort, no column menu outside Pods), P5/P6 (no live updates, namespace picker only for Pods), P14/P15 (no multi-select, no row menu) and P18 (403 shows a useless Retry). Freelens (research `docs/vi/research/freelens-ui.md` §2/§9) gives a proven frame (title + count, namespace filter, per-kind search, sortable configurable columns, row menu, bulk delete) and has gaps we can beat it on (no chips, no RBAC check, one "Failed to load" for every error, no stale state, no keyboard).

## What changes (design phase)

1. `feature.md`: goals per kind and a Today -> Proposed table citing every P-number.
2. `ui-ux.md` (ui-quality §2.9 order: token plan, ASCII wireframes, consistency review, self-critique with checklist 1-21, deviations, Settings, open questions).
3. `mockup.html`: one offline file; sidebar stub plus the list for Pods, Deployments, Nodes, Events, Secrets and a CRD; both themes; all states; working sort, columns, namespace multi-select, filter, row menus, bulk delete, keyboard, live tick.
4. After approval: `tasks.md`, red tests, then slices (below).

## Scope

One list frame for every kind (header, namespace multi-select, filter bar, toolbar, table, states) replacing the Pods-only and generic variants; per-kind default columns and status tones; header sort and a column menu with resize and persistence for every kind; unified age format; row interactions (click, row menu, context menu, keyboard); multi-select with a Delete bulk bar; live updates and stale marking for generic kinds.

## Slices and zones (proposal for task-planner)

| Slice | Content | Zone |
|---|---|---|
| S1 Frame and states | `ListFrame`, header count, toolbar, skeleton shaped like the table, empty / no-match / 403 / disconnected / stale copy, `describeResourceError` copy, stable row ids, grid roles | C |
| S2 Status, age, truncation, sort | shared `statusTone` mapping (P16), tone on generic Ready/Status cells (P1), `formatAge` everywhere (P2), truncation + `title` (P9), header sort + `aria-sort` for all kinds (P3) | C |
| S3 Columns | per-kind default columns, column menu, resize, wide mode for every kind, persistence per kind (P4, P19) | C (UI-state storage) |
| S4 Namespace multi-select | one control in the frame for every namespaced kind, chips, clear (P6); a fan-out over several namespaces for generic lists, if the list command cannot take many, is Zone B | C, plus B for fan-out |
| S5 Live lists | watch for generic kinds, reconnect and stale (P5) | B (watch), C (UI) |
| S6 Row actions | row ⋮ menu, right-click menu, RBAC via `SelfSubjectAccessReview` cached per (verb, resource, namespace), disabled-with-reason (P15, P8) | B (SSAR command), C (UI) |
| S7 Settings | new `SettingKey`s (ui-ux §9); `table.density` already exists | A (schema, Fable review), C (SettingsPanel group) |
| S8 Bulk | checkbox column, bulk bar, confirm dialog, N calls through the existing delete policy/approval path (P14) | C; Zone A only if policy changes (it must not) |
| S9 Kind extras | Pod Warning column, Events involved-object link + default sort, Node usage bars, Job/CronJob columns | C (Warning column may need an events read: B) |

S1 and S2 first (largest visible gain, no backend). S8 is deliberately its own slice.

## Non-goals

In-app editing; Scale/Restart/Cordon/Drain redesign (only where they appear in menus); inspector content (CS-34); sidebar changes; a new dependency (virtualisation stays `@tanstack/react-virtual`); Force Finalize / Force Delete; a Logs path for Deployments/Jobs beyond a disabled-with-reason entry (OQ-35-8); saved filter presets; CSV export; Secret values anywhere in a list.

## Open questions

`ui-ux.md` §10, OQ-35-1..14, each with a recommendation. Answers are recorded here under "Decided (date)" when given.

## Decided (2026-11-24, maintainer: "làm theo đề xuất")

- **M1 (review-35-7a):** `table.confirmTypeThreshold = 0` means **off** — no typed-count confirmation for bulk delete
  (the normal confirm dialog still applies). This matches the Rust doc, bindings and ui-ux.md; design.md section 3 and
  `ui/src/lib/table/bulk.ts` must follow it in 35-7b. 35-8 adds a test that pins `0 => off`.
- Fold review-35-7a L1-L3 (enum error text echoes serde, map form accepted, no UI guard tests) into 35-7b.
