# cs-49-dialogs-interactions — G1 design review (Opus, 2026-11-26)

Reviewed (planner docs @ 02ee37f, G1 doc fixes @ 39fcd2c, after sync merge 0564181 of `ai/cc/p1-integration` incl. CS-42/45/46/55): proposal.md, design.md (§1-§6), tasks.md, ui-ux.md, feature.md, specs/dialogs-interactions/spec.md and the six [red] acceptance files. No mockup.html.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only (no Zone A/B file, no IPC, no Rust, no dependency).

## Facts spot-checked in code (cs-49 @ HEAD after sync)
- `RowMenu.tsx`: `RowMenuAction` = open/copyName/restart/scale/cordon/uncordon/delete; RBAC reason `row-menu-reason-<action>` and pod Shell reason `row-menu-reason-shell` have no id / `aria-describedby`; pod port submenu (`portQuick` + `row-menu-portforward-dialog`); `RowMenuConfig` has only `pod.safeCluster` (App.tsx ~3815); trigger already `min-h-hit min-w-hit` (CS-45).
- `App.tsx`: `resource.describe` (~4679) is pod-only (ignores gvr); `resource.editYaml` (~4741) defaults to `v1/pods`; gvr-aware `onRowAction` (~5676) already routes non-pod yaml/inspect; `onPortQuickForward` (5468, 5525); three `bg-bg/80` overlays (6763, 6804, 6870).
- `writeGate.ts` `SAFE_REASON` + `writeGate`; `mutation.ts` `isProtectedClusterObject`, `MAX_SCALE_REPLICAS=1000`; `IconButton` `ICON_BUTTON_ICON_ONLY` (`min-h-hit`, `--spacing-hit: 24px`).
- `Icon.tsx` has `plus`, NOT `minus`; `Icon.cs38.test.tsx` pins the exact name set.
- `index.css.test.ts:136/:144`: light block must override every `@theme` colour, and every `--color-*` must be 6-digit hex -> the planner's `rgb(... / a)` scrim token would break an existing test (fixed, see below).
- Backdrops present: MutationDialog:468, DrainDialog:509, RollbackDialog:225, CheatSheet:69, CommandPalette:394, SettingsPanel:479 (`bg-bg/70`), BulkConfirmDialog:57 (`bg-black/50`). `ServicePortPopover`, `ObjectBody` `service-forward-header` (528, 600), `InspectorView` `onPortQuickForward` present. k8s error shape `{kind:"k8s",code,reason,hint}` matches §2.2.

## Red-test verification (executed at G1, after sync)
`pnpm exec vitest run` on the six files: **6 files failed; 19 tests failed, 4 passed** (23 tests in the 4 runnable files). `retryable.test.ts` and `popoverPosition.test.ts` fail on the missing module (intended NEW files); the rest fail on assertions for missing behaviour. No red file passes as a whole; none of the scope was delivered by CS-45/46/55.

## Assessment
- #40 kept exactly: delete/force-delete typed phrases untouched; Restart gains the Scale-style Review step and stays Confirm-only after dry-run. Retry only for 409/429/5xx k8s errors; unknown shapes fail closed (no Retry).
- #51/#55: G1 fixed the blocked set (was "every write" with no list and no wiring). Now explicit: safe cluster blocks restart/scale/cordon/uncordon/delete/evict with `SAFE_REASON`; Shell stays blocked; Edit YAML opens (Apply already gated by CS-37 ApplyDocuments, same as inspector); Port-forward allowed (CS-40). Protected target -> Delete disabled with CS-28 copy. `RowMenuConfig.safeCluster` added.
- HIGH fixed in docs: §3 wiring routed generic Describe/Edit YAML to pod-only commands (would open pods for deployments). Now non-pod rows use the gvr-aware `onRowAction` path; Describe = open object inspector + focus (CS-46 has no Describe tab).
- #57: stepper uses `IconButton` (24 px floor, aria-label+title, focus ring) instead of `min-h-6`; `minus` icon added in 49-1.
- Scrim: hex token `#000000` / light `#0f1720` + `bg-scrim/50` (compatible with `index.css.test.ts` and the red `/\bbg-scrim\b/`).
- Popover: portal + fixed + `z-50` + pure `placePopover`; row-menu clamp moved into 49-3 Allowed files (`RowMenu.tsx` placement only).
- Integrity-ack lists replaced with exact file lists (tasks.md); implementers report, never edit.
- CS-45/46/55 overlap: none of CS-49 scope is already delivered; 49-x must build on CS-45 hit tokens/`IconButton` and the CS-46 inspector frame.

## Binding conditions
1. Implement the blocked set, wiring and scrim exactly as design §1/§3 (post-G1); no generic `resource.describe` for non-pods.
2. Every disabled reason (new, RBAC, Shell) gets id + `aria-describedby`.
3. Superseded tests only via the exact Integrity-ack lists; lead rewrites in one `test(cs-49): supersede …` commit.
4. Rebase each slice on `p1-integration`: App.tsx overlaps CS-43/44/52/53/54; ResourceTable CS-43/44; PodsTable CS-44; Icon.tsx/index.css CS-51; SettingsPanel CS-52.

## Rulings on open questions (provisional; maintainer pending where noted)
OQ-1 Evict: slot dormant (prop-gated); Zone B backend slice later. OQ-2 CS-39 quick chip: remove (one entry per surface, as the approved 2026-11-26 critique asks); supersedes the 2026-11-25 amendment -> **maintainer APPROVED 2026-11-27** ("cho phép bỏ chip quick-forward"). OQ-3 Restart test churn: lead supersede commit. OQ-4 Scrim: hex token + `/50` modifier; confirm alpha at first demo.

VERDICT: APPROVED
Reviewed-Commit: 39fcd2cb079a6ad24038b1b6d4c48adbe29673b4
