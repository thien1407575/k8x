# cs-43-namespace-scope - G2 whole-change review (Opus, 2026-11-26)

Reviewed `git diff ai/cc/p1-integration...HEAD` (29 files, Zone C only). Acks are recorded in `design-review.md` ("Integrity acks (G2)").

## Verdict
**APPROVED**

## Acks
| Id | Result |
|---|---|
| I-1, I-2, I-3 | Confirmed: edits only rename ids, switch `:ns` expectation, keep valid scenarios |
| I-4 | Accepted (R-26-5 rule 3); assertion tightened to exact `+1` in e282447 |
| I-5 | Accepted (B-1 family of I-3); App.goto.test.tsx:318 passes unmodified (in-place retarget keeps title, list call and crumbs) |
| Task 3.5 | Descoped to CS-44 |

## Review of the diff
Checked: shell-state effect resubscribes on `liveNs` (lastAppliedRef carries namespace, no double-apply); `ResourceTable` keyed by `id:namespace` so stale state resets on retarget; `switchNamespace` gates on `scopeControlState().enabled` (B-1) with the Pods-tab fallback; `rescopedRoute` fails closed; cluster-scoped `view.showResource` pins `*` only when the kind index is loaded; names loader requested lazily, per-cluster guard against stale responses, retry after error; hooks unconditional; no new IPC/dependency/persisted key.

No BLOCKER or HIGH finding. No fix to production code.

Findings (not fixed):
- LOW: with no focused namespaced list (e.g. Settings focused) an enabled control retargets the most recent namespaced tab (sticky) - label shows its scope, so it is visible but not in view. -> CS-H2
- LOW: `ensureNamespaceNames` wrapper listens on capture for Enter/Space/ArrowDown on any descendant; harmless (idempotent) but couples App to the component's open keys. -> CS-H2
- NIT: `listHeader` is tested but unwired until CS-44. -> CS-H2
- NIT: `NamespacePicker.tsx` stays unmounted on disk; delete in cleanup. -> CS-H2

## Results
- `just ui-check`: 429 test files passed, 4475 tests passed, tsc + eslint clean.
- `BASE_REF=ai/cc/p1-integration just guard`: zone-guard OK (changed=29, zoneA=0, zoneB=0); test-integrity OK.
