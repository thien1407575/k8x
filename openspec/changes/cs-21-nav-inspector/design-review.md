# cs-21-nav-inspector — Design review (Claude, 2026-11-16)

Reviewed: `feature.md` + `ui-ux.md` + `mockup/index.html` (commit `e9d2754`), against `proposal.md`/`design.md`/`tasks.md`/`specs/nav-inspector/spec.md` and the red tests (`b4e7e2e`).
Reviewer: Claude (architect), DECISIONS #28. Maintainer reviewed the clickable mockup (artifact) and approved the design on 2026-11-16 ("ok duyệt design").

## Rulings
- Layout patterns follow FreeLens (patterns only, k8x tokens, SVG icons only — DECISIONS #36). Docked right panel; single click opens/retargets; ↑↓ retargets (150 ms debounce); Enter opens and moves focus into the panel; click keeps focus on the row; Esc/X close; outside click does not close.
- Sidebar: Nodes / Namespaces / Events under "Cluster" (frozen `tree.ts`); expand state in memory only; `workbench.toggleSideBar` Ctrl+B = 28th registry ID; denied CRD group stays visible with "no permission".
- Panel width fixed 400 px (min 300); resize is a follow-up.
- Pod container card: per-container Logs/Shell buttons are NOT in CS-21 (ui-ux §10 Q1 default) — follow-up.
- Secret values never shown; CRD = printer columns + Conditions + capped spec/status tree; all cluster text rendered as text only.

## Notes the implementer MUST follow
- Only files listed per slice in `tasks.md`; slice order 21-0 → 21-1 → 21-2a → 21-2b (Zone B, security-reviewer) → 21-2c.
- The mockup is a reference for layout and states, not code to copy into `ui/src`.
- Every slice ends with a web demo (`pnpm build` + `pnpm preview`, fixture mode) for maintainer review before merge.

VERDICT: APPROVED
Reviewed-Commit: e9d275485a65f0a49cb61f178b49c3fdbf94a881
