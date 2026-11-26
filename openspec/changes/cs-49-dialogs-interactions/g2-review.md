# CS-49 G2 review

Scope: `git diff badf50c HEAD` on branch ai/cc/cs-49-dialogs-interactions (slices 49-1, 49-2, 49-3).
Spec: openspec/changes/cs-49-dialogs-interactions/ (tasks, design, design-review binding conditions).

## Conformance
- Only ui/ and openspec/changes/ touched. No package.json, pnpm-lock or bindings.ts change. No new dependencies.
- Binding conditions checked: scrim token (bg-scrim/50), Restart opens at Review, replicas stepper clamps 0..MAX and steps from 0 on empty input, Retry shown only for retryable errors, row-menu blocked set computed in RowMenu via rowMenuBlocked (safe cluster blocks restart/scale/cordon/uncordon/delete/evict with SAFE_REASON; editYaml and portForward stay open; safe reason wins over protected-delete), every disabled item has aria-describedby plus a reason id, popovers are fixed-position via placePopover and portalled at z-50 with listener cleanup.
- Security: no new dangerouslySetInnerHTML in non-test code, no console logging added, no secrets handled.
- PodsTable.tsx and ResourceTable.tsx unchanged although mentioned in design; wiring lives in RowMenu and App, behaviour verified by tests.

## ui-check
`just ui-check` after acks: tsc and eslint clean, vitest 451 files / 4646 tests passed.

## Test integrity
Before acks, 33 failures in 11 files, all superseded CS-49 behaviours (declared Integrity-acks). Workers had not applied them; applied by lead in commits "test(cs-49): integrity-ack replacements 49-1/49-2/49-3 ... [integrity-ack]" plus a cleanup commit (3bc14419) removing helpers made unused.
- 49-1: MutationDialog.test, MutationDialog.clusterScoped.test, NodeActions.test, UndoDialog.test
- 49-2: RowMenu.pod.test, PodsTable.cs40.test, App.podMenu.test
- 49-3: InspectorView.portForward.test, App.inspectorPortForward.test, ObjectBody.serviceForward.test, ObjectInspector.servicePorts.test
No undeclared weakening found.

## Findings
- BLOCKER: none
- HIGH: none
- MED: none
- LOW: ServicePortPopover picker branch (no anchor-less multi-port caller left) is dead code; candidate for removal in CS-H2.
- LOW: App.tsx Describe focus uses a bounded rAF poll (20 tries); if the inspector mounts later, focus is silently skipped.
- NIT: kindLabel in MutationDialog hand-maps three kinds; a shared kind-label helper could be reused.
- Manual checks deferred (EVD policy #32): describe-with-focus on non-pod rows, visual flip/clamp of popovers and row menu.

VERDICT: APPROVED
Reviewed-Commit: 3bc14419
