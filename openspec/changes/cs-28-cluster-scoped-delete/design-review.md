# CS-28 design review (G1, DECISIONS #46)

Reviewer: Opus 5.5 (interactive session 060af4bf), 2026-11-19.

## Maintainer design approval
- Q2 ruled 2026-11-19: high-impact kinds keep typed `delete`, no typed name. DECISIONS #40 is unchanged.
- Q3 ruled 2026-11-19: deleting the pinned namespace resets the window to All namespaces and shows a one-line notice.
- Dialog mockup (`mockup.html`: button states, variants A/B/C, Q3 notice) approved 2026-11-19 ("approve mockup").

## Technical rulings (Opus)
- Q1, Q4, Q5 and Q6 are accepted as recommended. Q1: hard protected list, no override in v1. Q4: the palette stays closed. Q5: namespace content counts are a follow-up. Q6: stale discovery fails closed.
- D1–D8 are accepted. Scope is proven from discovery and fails closed (D1), and the response-namespace check (D6) adds defence in depth. This makes the cluster path strictly narrower than the namespaced path.
- A separate entry point leaves the CS-12 refusals (`namespace: None`) and their tests untouched. There are no new IPC commands, no wire or `bindings.ts` change and no new dependencies.
- The slice split is accepted: 28-1a, 28-1b and 28-2 are Zone B (`security-reviewer` before merge), 28-3 and 28-4 are Zone C, and 28-5 is Zone A docs (Opus, Fable 5.2 review).

## Security (design level)
The threat model covers the main risks: scope confusion, protected objects, TOCTOU (uid precondition plus a single-use ticket), wrong window or cluster, agent access (commands stay `agentAllowed:false`), lockout and error-text leakage. Input trust is correct: the UI `ResourceRef` is untrusted, and discovery and object bodies are DATA used only to refuse.

## Conditions
- Red tests are at 3654d02. The 28-3 dialog tests (variants A/B/C, Q3 notice) are added before 28-3 runs. Commits that only add tests do not invalidate this approval.
- Any later edit to feature.md, ui-ux.md, design.md or specs/ invalidates this approval until the diff is re-reviewed.

VERDICT: APPROVED
Reviewed-Commit: b507623
