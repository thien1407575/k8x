# Design review — cs-12-mutations (12-1 Zone B backend + IPC, 12-2 Zone C UI; Zone A = spec-owner docs only)

Reviewer: Claude (spec owner, DECISIONS #28). Inputs: planner `86ecdc6`, `9361370`; designer (Sonnet) `ba322b1`; qwen spec
review PASS; qwen design review PASS; maintainer ruling `f21e0e9` (DECISIONS #40).

VERDICT: APPROVED
Reviewed-Commit: f21e0e9

Implementation may start with 12-1, then 12-2 stacked on 12-1 green.

## Rulings
- **DECISIONS #40 (maintainer, 2026-11-15):**
  - Delete requires typing exactly `delete`. A `typedDeleteConfirm` option (default on; CS-07 wires it to a setting)
    lets Delete be Confirm-only.
  - Force delete is for pods only (`gracePeriodSeconds: 0`, uid precondition, Background) and ALWAYS requires typing
    `force delete`. The skip option never applies to it.
  - Scale (including to 0) and Restart are Confirm-only after the dry-run. No special handling for prod-like contexts.
- **Force delete design:** it is a separate `MutationAction::ForceDelete` variant, and the ticket binds it, so a normal
  delete ticket can never execute as force. Toggling the force checkbox runs a new prepare. Both new strings (summary
  and blast line) are approved as written in feature.md.
- **Inline + modal (ui-ux):** the dialog is a modal confirm (D5). It traps focus, Esc cancels, and focus returns to the
  trigger. Approved.
- **Defaults:** no bulk delete in P1; no persistent audit until k8x-store; tickets live 120 s with at most 4 per window
  and 16 per process; replicas 0..1000.
- **Bindings:** `ui/src/lib/bindings.ts` was hand-edited in the ruling. The 12-1 implementer must run `just gen-types`
  and commit the generated result. A diff against the hand edit is fine if it is generator-equivalent.
- **Security:** a Zone B security-reviewer (Opus) APPROVE is required on 12-1. It checks the CS-09 ticket pattern
  (connection Weak/ptr_eq plus epochs), uid preconditions, force binding, static errors, capped bodies and SSAR fail-open
  only for display. A Zone C review is required on 12-2. At merge the spec owner adds ipc-contract §30 and a 03-security line.
