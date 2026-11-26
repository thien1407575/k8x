# cs-46-inspector-frame — G1 design review (Opus, 2026-11-26, headless ops tick)

Reviewed (docs @ ddf6c4a, reds @ 9a767be): proposal.md, design.md (frozen §2 model, §3 frame props), tasks.md, ui-ux.md, feature.md, specs/inspector-frame/spec.md and the four [red] acceptance files (9a767be), against docs/vi/design/mockups/phase4-v1.html (approved ab9ef46) and the Phase 4 critique.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only (no Zone A/B file in any slice).

## Red-test verification (executed at G1 — the planner could not run them)

`pnpm exec vitest run` on the four files in worktree cs-46: **29 failed, 2 passed**.
- inspectorModel.test.ts: all fail — stub throws "not implemented" (right reason).
- InspectorFrame.unified.test.tsx: eyebrow/badge, built-in Copy name/Refresh, tablist cases fail (right reason); "exactly one close" passes today = guard, OK.
- ObjectInspector.retarget.test.tsx: both fail (Topology survives same-id retarget; Event has no tablist) — right reason.
- inspector.noBreakAll.test.ts: scan fails on break-all hits; non-empty-glob guard passes — right reason.
No test is wrong; no planner amendment needed.

## Design findings

- Layering (model = what, host = how; gating stays in ResourceActions + mutation dialogs) keeps #40/#50/#51/#55 behaviour in one place. ACCEPTED.
- §2/§3 frozen interfaces are sufficient for CS-47/CS-48 (reserved ids additive; badge passthrough; Related tab extension point). ACCEPTED as interface-defining: 46-1 review is BLOCKING before CS-47/48 prep (they already wait on merge-cs46).
- §5 identity-keyed child must not break CS-41 invariants (one describe per identity; peekDescribe read at keyed mount). 46-2 implementer test (a) + existing CS-41 tests cover it. ACCEPTED.
- §8 `[overflow-wrap:anywhere]` arbitrary property: no new CSS/token. ACCEPTED.

## Open questions — rulings (all = planner recommendation)

1. Stale content: keep identity-keyed child + reuse test as the guarantee; CS-54/demo owner re-checks the symptom after 46-2. ACCEPTED.
2. `inspectorPodLayout` becomes a no-op, `inspectorSectionShortcuts` selects tab n; keys stay (bindings.ts off-limits). Settings-row removal = later follow-up -> CS-H2. ACCEPTED.
3. Right zone: drop visible × and Pin; Close/Pin stay in the strip overflow menu (keyboard reachable). Bottom dock unchanged. ACCEPTED.
4. List-side duplicates owned by CS-44/CS-49; inspector icon row is the superset. ACCEPTED.
5. Refresh stays as a model action in the icon row. ACCEPTED.
6. Only Pod fills `badge` here; CS-47/48 pass badges per kind. ACCEPTED.
7. Additive `ResourceActions presentation` prop. ACCEPTED.

## Binding notes for implementers

- 46-2 touches App.tsx (hot): ops merges p1-integration (CS-42 2787b8c touched App.tsx) into cs-46 BEFORE 46-2 starts (queue row sync-cs46). Do not rebase yourself.
- Integrity-ack list in tasks.md is pre-sanctioned in shape only; Opus decides each at G2. Never weaken target-identity, one-call or safe-cluster assertions.
- Use `just ui-check` / `just guard` and plain single git commands (no compound cd/&&).

VERDICT: APPROVED
Reviewed-Commit: ddf6c4a675edb85e2168d0be65bc3f6e62596e5d
