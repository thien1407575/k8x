# Design review — cs-09-yaml-apply (09-1 Zone B backend + IPC, 09-2 Zone C UI)

Reviewer: Claude (spec owner, DECISIONS #28). Inputs: planner `847e28f`, `3ffa956`, `61dc1ae`; designer (Sonnet); qwen spec
review FAIL (1 MAJOR: spec.md scenario vs D7 — fixed in this commit; 1 MINOR: stub header §3.3 → §3.2, fixed); qwen design
review round 1 PASS (MINORs below).

VERDICT: APPROVED
Reviewed-Commit: 4c7d493

Implementation may start with 09-1. The JSON wire and the textarea editor are the behaviour of this change. YAML text
(Q1, `serde-saphyr`) and Monaco (Q2, slice 09-3) wait for maintainer approval and need no test changes.

## Rulings
- **Q3:** Secrets are view-only and masked, with no reveal in P1.
- **Q4:** tickets live 10 min, with at most 4 per window and 16 per process. Edits are capped at 1 MiB. No `resourceVersion` precondition.
- **Q6:** a field owned by another manager conflicts first, and the double-confirm override is the normal path in P1. A
  kubectl-edit-style update path is a follow-up.
- **R1 (inline confirms, checklist 4):** confirms render inline and non-modal, as in cs-06b-2c-1 R2 and cs-11 R2. Escape
  cancels and focus returns to the Apply button.
- **R2 (diff cap copy):** the trigger is total input lines (live + result) over `MAX_DIFF_LINES`. The copy says
  "over 20000 input lines".
- **R3 (examples):** use the ConfigMap `app-config` example consistently in the wireframes. They are illustrative only.
- **R4 (Q-A, unsent edits):** closing or switching a yaml tab with unsent edits asks for confirmation once
  (`Discard unsent changes?`). This is the same confirm pattern as closing a streaming tab (CS-15).
- **R5 (Q-D):** Tab in the textarea moves focus. There is no indent key in P1, because keyboard users must be able to leave the editor.
- **R6 (Q-F):** a stale yaml tab (window context changed) shows the existing stale banner. No "switch window" action is
  added (DECISIONS #34: only the user switches context, through the picker).
- **Security:** a Zone B security-reviewer (Opus) APPROVE is required on 09-1. It checks for path injection in
  `ResourceRef`, masking, single-use tickets, capped bodies, static 409/422 errors and no logging of document text.
  At merge, the spec owner adds a `resource_manifest_*` section to ipc-contract.md and a 03-security.md line.

- **R4 known limitation (L4, accepted):** other opens into the main zone (inspect, logs, palette, cluster switch) can
  unmount a dirty yaml editor without the R4 discard confirm. Only closing/switching the yaml tab itself prompts.
