# cs-09-yaml-apply (09-2) — Zone C security review (YAML editor UI)

Scope: `ui/src/components/yaml/*`, branch `ai/oc/cs-09-2-ui` at `c4b43f3`. Rulings are the spec owner's.

## Round 1 — SECURITY VERDICT: CHANGES REQUIRED

No Critical or High findings.

### M (MEDIUM) — write actions stay actionable on a stale/locked tab

- `ManifestEditor.tsx`: the `ready` Apply block and the conflict `onForce` did not check `locked === null`;
  `onApplyOk` did not check `locked`/`editable`. A tab locked by a window cluster switch kept Apply/Override
  actionable, so a write could start from a stale tab (violates R6 and DECISIONS #34).
- **Fix:** Apply/confirm/Override render only when `locked === null && editable`; `onApplyOk` and the force path
  return early when locked; locking clears result/confirm/review and bumps `seqRef` so late settles are dropped.

### L2 (LOW) — dirty lost when locked

- `dirty` derived from `editable`, which is false when locked, so closing a stale tab with unsent edits skipped the R4
  confirm. **Fix:** `dirty = view !== null && view.editable && text !== baseText`, independent of `locked`.

### L3 (LOW) — consumed ticket's Apply stays visible after an apply failure

- **Fix:** clear `result` (and confirm) on apply error; the error message stays and the user must Review again.

### L4 (LOW, accepted — documented only)

- Other opens into the main zone (inspect/logs/palette/cluster switch) can unmount a dirty yaml editor without the R4
  confirm. Noted as a known limitation in `design-review.md` (R4).

### Verified OK

- Only two implementer test files were added (`ManifestEditor.states.test.tsx`, `App.yaml.test.tsx`).
- Registry entry: `agentAllowed: false`, `mutating: true`; `y` bound in tableFocus only.
- Cluster is pinned at open; Apply is gated by a fresh dry-run plus an inline confirm.
- Override needs a double confirm plus a forced dry-run; no double-submit (applyBusy guard).
- Secrets are read-only and masked; all server text is rendered as text nodes (no HTML injection).
- Diff is bounded: `MAX_DIFF_LINES` before the DP, 4M-cell LCS cap with linear fallback.
- R4/R5 behaviour as specified.

**Verdict (`c4b43f3..bae7618`): APPROVE.** Apply/Override and `onForce` are gated on `locked === null && editable`; locking bumps the seq and clears review/result/confirm; dirty is independent of the lock; an apply error clears the spent ticket's result; L4 is documented as a known limitation. Only the implementer test file gained tests (additions only).
