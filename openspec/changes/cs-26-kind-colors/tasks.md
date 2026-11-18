# CS-26 - Tasks

> Gate (DECISIONS #28): UI slices need `design-review.md` VERDICT APPROVED before code (Opus reviews design.md + mockup). Acceptance tests (the `*.kind.test.tsx`, `kindMeta.test.ts`, `tabTitle.test.ts`, `kindColors.css.test.ts`) are READ-ONLY for the implementer; escalate after 2 CI failures. Order 26-1 -> 26-2. One heavy worker at a time.

## Allowed files (exact)

### 26-1 tokens + models (Zone C)
- `ui/src/index.css` (add the 17 `--color-kind-*` tokens to `@theme` and to the `:root[data-theme="k8x-light"]` block only; no other edit)
- `ui/src/lib/nav/kindMeta.ts` (replace the stub bodies; keep exported signatures)
- `ui/src/lib/shell/tabTitle.ts` (replace the stub body)
- `openspec/changes/cs-26-kind-colors/**` (tick boxes, evidence)
- READ-ONLY: `ui/src/lib/nav/kindMeta.test.ts`, `ui/src/lib/shell/tabTitle.test.ts`, `ui/src/kindColors.css.test.ts`, all existing tests

### 26-2 UI (Zone C)
- `ui/src/components/shell/Sidebar.tsx` (dot + `data-kind-color` on item rows only)
- `ui/src/components/shell/TabStrip.tsx` (two-line title, accent bar, `data-kind-color`, `data-active`, sr-only full title)
- READ-ONLY: `Sidebar.kind.test.tsx`, `TabStrip.kind.test.tsx`, `Sidebar.test.tsx`, `TabStrip.test.tsx`, every `App.*.test.tsx`

### 26-3 Evidence (optional)
- `openspec/changes/cs-26-kind-colors/evidence/**`

FORBIDDEN: Zone A/B paths (`zones.toml`, `ui/package.json`, `ui/pnpm-lock.yaml`, `crates/**`), `lib/shell/activity.ts` (`activityTitle` unchanged), `lib/nav/tree.ts`, `Breadcrumb.tsx`, any frozen test, any new dependency.

## Verification
- 26-1: `pnpm -C ui exec vitest run src/lib/nav/kindMeta.test.ts src/lib/shell/tabTitle.test.ts src/kindColors.css.test.ts src/index.css.test.ts`
- 26-2: `pnpm -C ui exec vitest run src/components/shell` then `just ui-check`
- every slice: `just guard`

## Constraints
- Colour values only inside `@theme` / the light block (C1: no hex elsewhere); components use `var(--color-kind-N)` built from an integer slot.
- Cluster data as text nodes only; no `dangerouslySetInnerHTML`.
- No new dependency, no `eslint-disable`, no `.skip`; `activityTitle`, `title` and aria-labels unchanged (OQ-26-7).
- Tool tabs neutral; colour never the only signal.

## Red status at kickoff (planner, `pnpm exec vitest run` on the 5 new files)
41 tests fail for the right reason: stubs return `slot -1 / ""`, `data-kind-color`, `nav-kind-dot`, `tab-kind`, `tab-name`, `data-active` are absent, tokens `--color-kind-*` are undefined. `tsc --noEmit` and eslint on the stubs/tests are clean.

## Definition of Done
- [ ] All 5 acceptance files green; `just ui-check` + `just guard` green; no frozen test edited
- [ ] No new dependency / `unsafe` / `eslint-disable`
- [ ] Opus review of 26-2 diff (visual: both themes) - Zone C so no security-reviewer needed
- [ ] PR from template: AI disclosure + Zone C + checklist + Evidence (EVD-cs-26-1/2, batched at first demo per DECISIONS #32)
- [ ] No new setting (OQ-26-6)
