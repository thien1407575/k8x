# CS-48 — G2 whole-change review (Sonnet reviewer)

Diff: `git diff ai/cc/p1-integration...HEAD` (cs-48 HEAD 21ca4d01; p1-integration tip 52d63443 already contains CS-47, merge-base 7d5155db): 27 files, +2704/-12.

## Scope
- Every changed file is in a slice Allowed list or is the change's own openspec/evidence artefact (`design*.md`, `proposal.md`, `feature.md`, `ui-ux.md`, `mockup.html`, `specs/`, `evidence/EVD-*`). Shared files are minimal: `ResourceTable.tsx` (4th arg only), `App.tsx` (snapshot capture, `modelActions` for Node/Namespace mount, `opsAccess` effect), `ObjectBody.tsx` (optional `kindBlocks` prop), `ObjectInspector.tsx`, `inspectorModel.ts` (additive), `Icon.tsx` (four icons appended).
- No `package.json`, lockfile, `bindings.ts`, `api.ts`, `crates/**`, `zones.toml`, `docs/vi/TASKS.md` or CS-47 workload files touched. No new dependency, no new IPC (`NodePods` reuses `listResourceTable`). `zone-guard.sh ai/cc/p1-integration`: changed=27 zoneA=0 zoneB=0. `test-integrity.sh`: OK. (Default base `origin/main` is stale and reports Zone B files; not attributable to CS-48.)

## Integrity
No existing test file is modified or deleted (`git diff --diff-filter=MD` on `*.test.*` is empty); only new test files. `Icon.cs38/cs45/cs51` needed no ack (append-only). `ResourceTable.rowaction.test.tsx` untouched. `1c1282ed` edits only the planner-owned red `ResourceTable.cs48.test.tsx` selector (Name == Secret in fixture), disambiguation only, no assertion weakened. Acceptable; noted for the record.

## Binding conditions (design-review.md)
- B1 OK: `ObjectInspector` has ONE `badge`, composed by kind (`wHealth ?? kindExtras.badge`: workload health, Certificate, Node), never overwritten. `allColumns` is `load.table.columns` (server list, 1:1 with `row.cells`), not the Health-augmented rendered list. `inspectorModel.ts` change is additive (optional `unschedulable`, Node/Namespace actions).
- B2 OK: 48-1 ObjectInspector edit is the blocks call and badge; no second overview source.
- B3 OK: cordon/uncordon/drain use `opsAccess` (denied -> `opsAccessReason`) and `windowSafe` (reason text), mock -> `WORKLOAD_NEEDS_DESKTOP`; dispatch through existing `resource.cordon|uncordon|drain` (`openNodeOps` dialogs, #50), args = name only (#34). Delete stays in the overflow menu (`menuOf`, #51). `use-namespace` has no safe gate (allowed per #55) and dispatches `workbench.switchNamespace` with the name.
- B4 OK: reds were run first (commit trail f676e0f0 -> 643ab034 green); now all green.
- B5 OK: `inspector.noBreakAll.test.ts` passes in the full run.
- #57: new actions are `IconButton` (h-6/min-h-hit >= 24px, aria-label, title carries the disabled reason, `aria-describedby` + sr-only reason, `focus-visible:ring`); kind links are buttons with `min-h-6` and focus ring; chips/badges carry text, not colour alone; tables use `th scope=col`.
- Read-only semantics OK: no new write/exec path; only `listResourceTable` (pods, `spec.nodeName`, limit 200) is new. No `dangerouslySetInnerHTML`, `new RegExp`, console logging, `unwrap`/`panic` or storage in the new files (grep clean).

## Checks (from ui/)
- `tsc --noEmit`: clean (exit 0).
- `eslint .`: clean (exit 0).
- `vitest run`: 484 files / 4956 tests passed, 0 failed.

## Findings
HIGH: none. Fixes made by reviewer: none.

MED: none.

LOW
- L1 `tasks.md` task 1.4 (snapshot/allColumns) is still `[ ]` although implemented and covered by `ResourceTable.cs48.test.tsx` (green); tick it.
- L2 `NodePods.tsx` builds `fieldSelector` as `spec.nodeName=${node}` unescaped; node names are DNS subdomains from the route target so it is not exploitable, but a defensive reject of `,`/`=` would be cheap.
- L3 `App.tsx` adds about 60 lines of Node ops gating inline (`nodeAccess` state + `modelActions` reduce); candidate to extract into a hook alongside the existing `NodeActions` gate.
- L4 `ObjectInspector.tsx` `kindExtras` memo reads `Date.now()` once per doc change, so the Certificate "expires in" text does not tick until the doc reloads (acceptable; Refresh recomputes).
- Follow-ups already ruled (Q1 used-by/bound-by, Q2 readiness, Q3 Renew, Q5 namespace counts): not built, no placeholders, as intended.

Merge risk into p1-integration: p1-integration has already merged CS-47, which touches the same hot files (`ResourceTable.tsx`, `ObjectInspector.tsx`, `App.tsx`). cs-48 was merged from p1-integration at 6eeda300 before 48-1; commits since on p1-integration (CS-47 second G2, CS-49 doc) are docs only, so a fresh `git merge ai/cc/p1-integration` should be trivial. Rebase/merge before the final merge and re-run `just ui-check`.

VERDICT: APPROVED
Reviewed-Commit: 21ca4d01
