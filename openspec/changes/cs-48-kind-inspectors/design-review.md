# cs-48-kind-inspectors — G1 design review (Opus, 2026-11-27)

Reviewed (docs @ 6f30fd3f483cf43aa3c27e82d0c1646ceee19255 incl. G1 fixes, reds @ f676e0f0): proposal, design, tasks, ui-ux, feature, specs/kind-inspectors/spec.md, mockup.html and the four [red] files.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only: no Zone A/B file in any Allowed list.

## Sync
`git merge --no-edit ai/cc/p1-integration`: Already up to date (base 234ee9d = tip).

## Facts spot-checked (cs-48 @ HEAD)
- `ResourceTable.tsx:248,854,867` `onRowAction(action,row,renderedColumns)`: the 4th arg is additive. `App.tsx:5816` is the single snapshot capture. `overviewRows` is called at `ObjectInspector.tsx:306`, so aligned columns fix the Certificate Overview with no change there.
- `inspectorModel.ts` has no Node/Namespace actions yet. `actionsOf` is generic. The Event guard passes today.
- `ObjectInspector.rowActions` (:517) renders only refresh/copy-name/edit-yaml; an id without a handler renders nothing. **There is no "inspector-action map".** The design said "map the new action ids" with no mechanism (fixed, see G1 fixes).
- `openNodeOps` (App.tsx:4244) and `resource.cordon|uncordon|drain` (:4891-4894) exist. `NodeActions`/`opsAccess` exist.
- `workbench.switchNamespace` (:4310) exists; from a Namespace inspector (cluster-scoped, focused) `scopeControlState` is disabled and it takes the Pods-tab fallback.
- `Icon.cs38.test` compares the tail with arrayContaining and `Icon.cs51.test` uses toContain: appending four icons needs no integrity-ack.
- CS-46 already delivered: Event = Overview+YAML, no Delete; `onShowResource` + `InspectorRelated` owner links. CS-45/55 overlap: none (no PodsTable/filter/sort work).

## Reds (executed at G1)
`pnpm exec vitest run` on kindBlocks.test.ts, kindBlocks.storage.test.ts, inspectorModel.cs48.test.ts, ResourceTable.cs48.test.tsx: **4 files failed**. kindBlocks files: all tests fail on the stub "CS-48 kindBlocksOf: not implemented" (right reason). inspectorModel.cs48: 4 fail (missing cordon/uncordon/use-namespace ids and icons), Event guard passes. ResourceTable.cs48: 2 fail (4th arg undefined). No import or fixture errors.

## G1 fixes committed (6f30fd3f)
1. design §4/tasks 3: defined the host mechanism, an optional `ObjectInspector` prop `modelActions` (handler plus `disabledReason`); App builds it with the #50/#55 gate.
2. `use-namespace`: documented the real behaviour of `workbench.switchNamespace` from a cluster-scoped inspector (opens a pinned Pods tab). Dropped the "current scope" indicator (no source). Spec wording aligned.
3. `ResourceLink.namespace: null` maps to `""` for `onShowResource`.

## Assessment
Pure model, own file, safe readers, caps, injected clock, gating on kind AND apiVersion: sound and testable. #57: new actions icon-only with aria-label, tooltip, disabled reason. #40/#50/#51/#55 are routed through the existing dialogs and gates, and no action carries a context (#34). #36: no deps, no new colours. a11y: th scope, buttons, text labels beside colour. The Q1-Q5 deferrals are honest: no mock UI.

## Binding conditions
- B1 (CS-47 overlap, serialise): ObjectInspector.tsx, App.tsx, ResourceTable.tsx are touched by both. In ObjectInspector the model call has ONE `badge` (47 workload badge, 48 cert/node badge): compose by kind, never overwrite. 47-3 adds a synthetic Health column to the rendered columns: `allColumns` must stay the server `table.columns` (1:1 with `row.cells`), never the augmented list. 48 edits inspectorModel.ts (47 treats it as frozen): additive only. Whoever merges second rebases onto p1-integration; never edit tests to resolve.
- B2: the 48-1 ObjectInspector edit is only the blocks call and badge (the snapshot already carries the full columns). Do not add a second overview source.
- B3: Node cordon/uncordon/drain disabled reasons reuse `opsAccess` and `windowSafe`; Delete stays in ⋯ (#51). `use-namespace` is enabled on a safe cluster.
- B4: first step of 48-1: run the four red files. If a test is wrong, escalate; do not edit it.
- B5: `inspector.noBreakAll.test` must stay green for the new files.

## Rulings on open questions (provisional)
Q1 used-by/bound-by: follow-up backend CS (Zone B read), not built, no placeholder. Q2 backend readiness: follow-up. Q3 Renew now: separate Zone B CS. Q4 Open in browser: omit. Q5 namespace counts: follow-up. Q6 default SC mark: in 48-2.

VERDICT: APPROVED
Reviewed-Commit: 6f30fd3f483cf43aa3c27e82d0c1646ceee19255
