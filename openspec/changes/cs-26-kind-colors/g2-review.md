# CS-26 G2 review (DECISIONS #46)

Reviewer: Sonnet security-reviewer (headless tick 2026-11-20), Opus accepts.
Head: 1f30340. Verdict: **APPROVE** (0 BLOCKER/HIGH/MED).

Checked clean:
- Zone A files (k8x-config settings.rs + tests) touched only by 26-0 / 26-0b commits (Fable-reviewed); 26-1..26-6 do not alter them. No new deps, no unwrap/expect/panic/unsafe in prod Rust.
- `workbench.groupColors`: groupColors.ts is the only writer of `--color-group-*`, accepts only `^#[0-9a-fA-F]{6}$`, property names from the fixed 7-id list, `isGroupColors` rejects non-plain objects / proto keys, invalid input clears all overrides (fail-closed); re-validated on config-changed broadcast. No new dangerouslySetInnerHTML.
- `workbench.newTerminal`: appended last to COMMAND_IDS, agentAllowed:false, non-mutating, no args, `when: clusterConnected`; cluster from pinnedRef only.
- Preview/pin tab model (shellStore.ts): pure reducer, session / confirm-on-close tabs never preview, duplicate clears sessionId, history/recency cleaned.
- Test edits: IA-26-4-b adds 3 nav-group clicks only (no assertion weakened); other test edits add new fields only.

Deferred to CS-H2:
- NIT-1 keybindings.ts:64 `mod+\`` not suppressed under terminalFocus — confirm no xterm conflict.
- NIT-2 groupColors.ts vs Rust `HexColor::parse` duplicate `#rrggbb` rule — keep both test suites as the contract lock.
- NIT-3 shellStore.ts duplicateTab pins source before withRoom null-check (returns original state; harmless).
