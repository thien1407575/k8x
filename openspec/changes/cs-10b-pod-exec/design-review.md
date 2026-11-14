# Design review — cs-10b-pod-exec (10b-1 Zone B backend + IPC, 10b-2 Zone C UI)

Reviewer: Claude (spec owner, DECISIONS #28). Inputs: planner `92e1b16`, `2fa9330`; `ws` enabled `3ef8933` (DECISIONS #37);
designer (Sonnet) `c37eba3`; ruling `1beff07` (spec-review BLOCKERs: evolved registry.goto/cheatsheet tests, Q1–Q5
resolved, DECISIONS #38); qwen design review round 0 PASS (7 MINOR).

VERDICT: APPROVED
Reviewed-Commit: 62934b4

Implementation may start: 10b-1 first, then 10b-2 stacked on 10b-1 green. Rulings below are binding.

## Rulings
- **R1 (shellNotFound text, B39):** the message names the shell path that was tried. For `bash` it also suggests `/bin/sh`
  (the frozen test pins this, podExec.test.ts:194-196). For `sh` it names only `/bin/sh`. ui-ux.md is authoritative over
  feature.md §6.
- **R2 (exit banner):** CS-10a's exit banner has no testid. 10b-2 may add `data-testid="terminal-exit-banner"` additively.
  Keep the CS-10a copy ("Close and reopen the tab"), with no new heading or Reopen button.
- **R3 (mockup):** the neighbouring logs tab title is `Logs · pod/web-0`.
- **R4 (copy, checklist 1):** truncated picker headings and tab titles get a `title` tooltip. A copy control is not required
  there, because pod and container names are copyable in the Inspector (UXR-16). Accepted deviation.
- **R5 (empty notice, checklist 6):** `This pod has no container you can open a shell in. Init and ephemeral containers can't be opened — choose another pod.`
- **R6 (activity kind):** `ACTIVITY_KINDS` is a closed enum (ui-shell §13.1). If 10b-2 needs a new kind, it must update the
  enum, `SESSION_KINDS`, `closeRequiresConfirm` and the ui-shell.md §13.1 line in the same commit. This review authorises
  those files for 10b-2. Reusing the existing `terminal` kind with a session variant is preferred if the tests allow it.
- **R7 (ipc-contract):** 10b-1 adds a `pod_exec_*` section to docs/vi/design/ipc-contract.md, following the §26 Channel/credit
  rules. The file is authorised for 10b-1.
- Security: Zone B security-reviewer APPROVE is required on 10b-1 before 10b-2 merges (threat model T1–T7).
  The 4xx error-body cap gap for `Client::connect` goes on the tracked list in docs/agent/03-security.md (Zone A, Claude) at merge.
