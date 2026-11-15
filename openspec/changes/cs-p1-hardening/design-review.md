# cs-p1-hardening — Design review (spec owner)

VERDICT: APPROVED
Reviewed-Commit: 0fab8f8

Reviewed `feature.md` + `ui-ux.md` (designer) against design.md, tasks.md, spec delta and the red tests.

## Rulings
- R1 Spec-review blocker fixed by spec owner: merged fixture `1e21` → `1e15` (B4 rejects integral f64 ≥ 2^63 by
  design); recorded in design.md and listed for `integrity-ack`.
- R2 C3 message text is frozen as in D-C3 ("filter contains control or bidirectional characters"). The FilterBar keeps
  appending ` (col N)` and the warning icon; ui-ux.md's mockup omitting the suffix is not a spec change. No hint text
  is added (checklist item 10 deviation accepted: the column already says where, and the fix is obvious — remove the
  character).
- R3 C1 asserts the shell enum `"sh"`, never `"/bin/sh"`.
- R4 hp-b: Qwen implementer, Opus security review; hp-c: Qwen implementer, Sonnet review (DECISIONS #41). hp-b runs
  first; hp-c stacks on hp-b green.
- R5 B1 kind e2e is unverified locally; if a kind run shows the scale subresource ignores `metadata.uid`, STOP and
  escalate.
