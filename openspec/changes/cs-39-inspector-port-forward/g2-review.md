# CS-39 — G2 whole-change review

VERDICT: APPROVED

Scope: `git diff ai/cc/p1-integration...HEAD` (18 files, ui/ + this change dir). `just ui-check`: PASS (vitest 384 files / 3705 tests green).

## Checked (no issue)
- Conformance to design-review incl. G1b: chip = quick forward (`localPort 0`, no dialog, `starting` + `aria-busy`, inline `role="alert"` via the single exported `startErrorText`); separate icon button `inspector-port-dialog-*` opens the dialog preselected, stays enabled while active; Ports line unchanged when neither handler is passed (and for non-main containers).
- Pinned-cluster `null` => typed `notFound` rejection; request is exactly clusterId/namespace/pod/remotePort/localPort 0 through the existing `startForward`.
- Trigger lookup by exact `data-testid` equality (no selector interpolation); cluster strings via `displayText` / text nodes.
- Async: rejection always handled, sync-throw guarded, `pendingRef` blocks double starts, unmount guarded.
- Files: only `ui/` + change dir; no `bindings.ts`, `package.json`, lockfile; no new dependency/IPC. `startErrorText` is a single export (not duplicated). No logging added.
- Tests: planner-owned acceptance tests unchanged since planner commits (only the sanctioned `Icon.test.tsx` integrity-ack edit); implementer-owned App test updated for the new contract.

## Findings (none blocking)

| id | severity | file:line | issue | fix |
|---|---|---|---|---|
| G2-39-1 | LOW | ui/src/components/inspector/InspectorView.tsx (import line `InspectorFrame,{ type FrameState }`) | Formatting slip: missing space after comma (prettier would flag). | Reformat to `InspectorFrame, { type FrameState }`. |
| G2-39-2 | LOW | ui/src/components/inspector/InspectorView.tsx (`quickForward`/`settle` + pod-change effect) | A quick start still in flight when the pod changes: the effect clears `pendingRef`/`quick`, but the late `settle` writes `quick[key]` (same container/port key) into the new pod's state, so a stale error or cleared pending can show on the new pod. | Capture a per-pod generation/ref in `quickForward` and skip `setQuick` in `settle` when it no longer matches. |
| G2-39-3 | LOW | ui/src/components/inspector/InspectorView.tsx (`inspector-port-dialog-${key}` vs `inspector-port-${key}`) | Known testid-prefix collision (container `dialog-x` chip vs container `x` icon); already accepted in G1b, deferred to CS-H2. | Filter by a `data-role` attribute. |
| G2-39-4 | NIT | ui/src/components/portForward/PortForwardDialog.tsx (`preselFocused` effect) | Focus effect runs again only guarded by a ref; fine, but duplicates the mount-focus effect logic. | Optionally merge the two effects. |

Counts: BLOCKER 0, HIGH 0, MED 0, LOW 3, NIT 1 (all deferred to CS-H2).
