# cs-45-target-affordance — G1 design review (Opus, 2026-11-26, headless ops tick)

Reviewed (docs + reds @ 56e23a2): proposal.md, design.md (frozen §1–§7), tasks.md, ui-ux.md, feature.md, specs/, and the five [red] acceptance files, against docs/vi/design/mockups/phase4-v1.html (approved ab9ef46) and the Phase 4 critique.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only.

## Red-test verification (executed at G1; planner could not run them)

vitest on the five files: **12 failed, 2 passed**. Failures match the stated reasons (no `--spacing-hit`, no min-h/w-hit floor, `opacity-0` trigger, logs/density line stacks, blanket `mono`, `border-accent` / `rounded-full` sidebar markers). Passing: "the two drawings differ" and "always mode is full strength" = guards. No test is wrong.
(cs-45/ui/node_modules is a junction to cs-46/ui/node_modules; same package.json.)

## Findings

- §1 one size token, no colour token: ACCEPTED. §2 additive IconButton constants keep the cs-38 `h-6 w-6` pins: ACCEPTED.
- §6 `isMonoColumn` heuristic regex: ACCEPTED (OQ-5).
- **R-45-G1-1 (scope, BINDING): 45-3 excludes `ui/src/components/inspector/**`.** CS-46 replaces the inspector header/actions with the model icon row and sweeps `break-all` in those same files; converting them here would conflict. Inspector text buttons left over after CS-46 go to CS-46 G2 or CS-H2. 45-3 must also not touch `App.tsx` beyond what tasks.md lists.
- R-45-G1-2: rebase rule — ops merges p1-integration into cs-45 before 45-3 (TabStrip/Sidebar/statusbar are shared); implementers never rebase themselves.

## Open questions — rulings

1. Keep `table.rowMenuHover`; "hover" = dimmed (opacity-60). ACCEPTED.
2. Row height stays 30/38 here; 28 px question -> CS-46/CS-H2. ACCEPTED.
3. No new icons; text buttons with no fitting icon stay text and are listed in the 45-3 report. ACCEPTED.
4. Inputs get `min-h-hit` where touched; radios/checkboxes get a 24 px label hit area, no visual change. ACCEPTED.
5. Ship the regex; extend on demand. ACCEPTED.

VERDICT: APPROVED
Reviewed-Commit: 56e23a2b814f9e2cea73d8f56a67ca130bfc4606
