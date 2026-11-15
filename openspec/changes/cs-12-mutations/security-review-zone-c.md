# CS-12-2 — Zone C security review (UI wiring)

Branch `ai/oc/cs-12-2-ui`. Scope: `ui/src/App.tsx` wiring of the mutation dialog, registry commands, row toolbar.

## Round 1 — CHANGES REQUIRED

### M (MEDIUM) — mutation dialog survives a cluster switch / disconnect
`mutationFlow` was only cleared by the dialog's own `onClose`. `connect()` sets `pinned` to null then to the new cluster, so a ticket prepared for cluster A stayed executable while the window showed B.
Ruling: close the dialog whenever `pinned?.id !== mutationFlow.clusterId` (including null / disconnect). An in-flight execute result arriving after close must not reopen anything.

### Low — `typedDeleteConfirm={true}` hardcoded
Add `// TODO(CS-07): wire to setting confirm.typedDelete (DECISIONS #40)`.

### Verified OK
- Only `AppWiring.test.tsx` was added as a test file; planner acceptance tests untouched.
- Typed-phrase compare is exact: no trim, no case-fold.
- `requiredPhrase` follows DECISIONS #40, including force always requiring the phrase.
- Confirm is gated on plan ready + phrase match; `executingRef` guards double submit.
- Force toggle re-prepares and drops stale results via sequence number.
- `parseReplicas` enforces 0..1000 before prepare.
- Execute sends only `{clusterId, confirmId}`.
- Registry entries: `agentAllowed:false`, `mutating:true`, no keybindings; handlers refuse when not connected or when the focused tab is pinned to another cluster.
- `actionsFor` mirrors the backend `supports` matrix.
- RBAC `denied` disables the action with a static reason; `unknown` fails open with a note.
- All values rendered as text nodes (no HTML injection).
- Modal focus trap, Esc to close, focus return.
- No new dependencies, no style injection.

### Resolution
M: effect on `pinned`/`mutationFlow` clears the flow when the cluster id differs (null included); tests (d) switch and (e) disconnect added to `AppWiring.test.tsx` (red then green). Low: TODO comment added.

**Verdict (`dac627b..7208531`): APPROVE.** The dialog closes whenever the window's pinned cluster changes or becomes null (effect beside the shellFlow one), and an unmounted dialog drops any pending execute result. The one-render gap is not exploitable: React flushes passive effects before the next discrete event, and the backend ticket is bound to the original cluster and object. Optional hardening: a render-time guard. Only the implementer test file gained cases. No planner test was edited.
