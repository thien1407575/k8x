# cs-43-namespace-scope — G1 design review (Opus, 2026-11-26, headless ops tick)

Reviewed (docs @ 01a9f0f, reds @ 0839583, after sync merge 19c6e50 of `ai/cc/p1-integration` incl. CS-42/45/46/55): proposal.md, design.md (frozen §1-§5), tasks.md, ui-ux.md, feature.md, specs/namespace-scope/spec.md and the three [red] acceptance files.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only (`ui/` files; no Zone A/B file, no package/lock, no bindings, `registry.ts` frozen).

## Facts spot-checked in code (cs-43 @ HEAD, after sync)
- `App.tsx` `nsDisabledReason` = "Open a Pods tab to filter by namespace" (:4899), `<NamespacePicker` mount (:6282), `workbench.switchNamespace` handler opens a Pods tab (:4237), `view.showResource` uses the sticky namespace for every kind (:4523), `isNamespaced` from the nav index (:1789), `pods-scope` (:5024) — all as the proposal says.
- `palette.ts` `namespaceItems` (:367): breadcrumb `scope.gvr` → `view.showResource` (frozen by `palette.goto.test.ts:363` → Integrity-ack I-3 confirmed).
- `tabTitle.ts` `tabTitleParts(activity)` one-arg; `TabStrip.tsx:328` single caller. `kindMetaOfGvr(...).label` exists ("Nodes").
- `isValidLayoutNamespace`, `routeToFilter`/`toRouteQuery`, `collectNamespaces`/`MAX_NAMESPACE_SOURCES`, `stickyNamespace`, `snapshotContextLayout`, `<Icon>` `check` all exist. No `chevron-down` glyph: 43-2 may add it per ui-ux "Tokens and rules".
- `ResourceTable.tsx:1142/1147` builds `resource-count` / `resource-scope` → header work belongs there.

## Overlap with merged CS-45/46/55
- CS-46 (unified inspector frame) and CS-45 (target affordance): no namespace control or tab-title logic; no overlap. The inspector disabled state is computed from the shell activity target (`obj/<gvr>@name`), independent of the frame.
- CS-55 (status sort/chips): App.tsx sort/chip state only; does not touch `pods-scope`, the picker or `switchNamespace`. 43-3 must rebase onto the current tip (hot file) and keep CS-55 state intact.
- CS-42 TabStrip edits: `tabTitleParts` call site unchanged; 43-1 adds an optional `isNamespaced` prop only.
Nothing already delivered; no scope to drop.

## Red-test verification (executed at G1)
`pnpm exec vitest run` on the three files: **3 files failed, 24 failed / 1 passed** (25 tests).
- `namespaceScope.test.ts` 15/15 fail: stub throws "CS-43: not implemented".
- `shellStore.setNamespace.test.ts` 8/8 fail: no `setNamespace` case — the reducer returns `undefined` (TypeError / `toBe` mismatch). Right reason (missing action); tasks.md wording fixed.
- `tabTitle.cs43.test.ts` 1 fail (`checkout` vs `Nodes`), 1 guard green as designed.
No import or fixture errors.

## Assessment
- In-place `setNamespace` keeps the tab id, so columns/split/sort survive; the dedupe-collision rule preserves the `dedupeKey` invariant. Reducer stays cluster-agnostic; the caller gates cluster-scoped tabs. Good.
- `rescopedRoute` fails closed (undecodable → `""`, never echoed). Names are text nodes only. No new IPC/persisted key/dependency (#36); persistence rides the CS-31 per-context layout (R-43-7, #34 respected: never keyed by agent).
- `workbench.switchNamespace` stays `agentAllowed:true` with a frozen schema; an agent can now retarget the focused list tab in place instead of opening a Pods tab. It still never carries a cluster or context (#34), and it is a read (#55 safe). Accepted.
- a11y: listbox/option/`aria-selected`, `aria-disabled` focusable trigger with visible reason, Arrow/Enter/Esc, ≥24px, focus ring. Trigger is a value display (text) — #57 exemption justified; icon glyphs through `<Icon>`.

## Doc fixes applied by G1 (commit 01a9f0f, binding)
- **B-1** `switchNamespace` branches on `scopeControlState(...).enabled`: enabled → `setNamespace(targetId)`; disabled (no scope tab or cluster-scoped focus) → today's Pods-tab open. Prevents a palette `:ns` on a Nodes tab from silently retargeting a hidden background tab (task 3.7 + implementer test (i)).
- **B-2** Pods header keeps the subset label when `-n a,b` is applied; `App.subset.test.tsx` must stay green (not an ack).
- **B-3** ui-ux "Empty list" CTA (`No <kind> in <scope>` + `Show all namespaces`) had no task: added as 3.6; `ResourceTable.tsx` allowed for header + optional `onShowAllNamespaces` prop.

## Binding conditions for the slices
1. 43-3 rebases onto the current `ai/cc/p1-integration` tip before editing `App.tsx`; CS-55 sort/chip state and CS-46 inspector wiring untouched.
2. Integrity-acks limited to I-1 (`App.nspicker.test.tsx`), I-2 (`App.inspectorPrefetch.test.tsx` → `ns-scope-*` ids), I-3 (`palette.goto.test.ts:363-375` → expect `workbench.switchNamespace`); any other failing existing test is escalated, not edited.
3. `NamespacePicker.tsx` stays on disk unmounted; its own tests stay green.

## Rulings on open questions (provisional, recommended options)
OQ-1 focused tab + sticky rule. OQ-2 subsets stay in the filter bar, `Namespaces (n)` label, picker deleted in a later cleanup. OQ-3 accept per-context persistence. OQ-4 keep collision rule. OQ-5 per-namespace counts dropped. OQ-6 accept unknown-index fallback. OQ-7 error row + manual-name row.

No open HIGH issue.

VERDICT: APPROVED
Reviewed-Commit: 01a9f0f9680b09faa8e8c5f61682b0c76d99876b

## Integrity acks (G2, Opus ruling 2026-11-26)
| Id | File | Edit | Verdict / reason |
|---|---|---|---|
| I-1 | `ui/src/App.nspicker.test.tsx` | `ns-picker-*` -> `ns-scope-*`; subset scenario now typed in the filter bar; one-name scenario asserts in-place retarget | Accepted. Within I-1. The dropped `registry.audit()` check is no longer valid (the scope control no longer routes through a Pods-tab open); the `-n a,b` and agent-cannot-send-lists scenarios are kept. |
| I-2 | `ui/src/App.inspectorPrefetch.test.tsx` | select namespace via `ns-scope-*` | Accepted. Prefetch assertions untouched. |
| I-3 | `ui/src/lib/commands/palette.goto.test.ts` | `:ns` with `scope.gvr` expects `workbench.switchNamespace` | Accepted. `kind` items and Pods cases unchanged. |
| I-4 | `ui/src/App.stickyns.test.tsx` (`deploymentsIn()` pins the tab; tab count) | R-26-5 rule 3: an unpinned preview tab retargeted in place is replaced by a later sidebar click on a cluster-scoped kind, which would drop the sticky namespace the CS-27 test guards. Pinning keeps that invariant exercised. | Accepted. G2 tightened the count to exact (`=== beforeReturn + 1`, `=== before + 1`; measured 1 -> 1 -> 2, deterministic), so unbounded tab growth is still caught. |
| I-5 | `ui/src/App.palette.test.tsx:178` (`tabsIn("main")` 2 -> 1); `ui/src/components/palette/CommandPalette.goto.test.tsx:230` (`view.showResource` -> `workbench.switchNamespace`) | Same family as I-3 (B-1: enabled scope control retargets the focused tab in place instead of opening a tab). | Accepted, consistent with G1 B-1. `ui/src/App.goto.test.tsx:318` passes unmodified because the in-place retarget keeps the title `Resources · apps/v1/deployments`, issues the kube-system list call and shows crumbs `kube-system / deployments`, which is all it asserts. |

## Descope (G2)
Task 3.5 (header/count via `listHeader`) is DESCOPED from CS-43 -> CS-44 (ListFrame owns headers/kindTitle). `listHeader` stays an unwired, tested pure helper.
