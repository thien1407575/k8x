# Design review — cs-07-settings (07-0 Zone A store, 07-1 Zone B IPC, 07-2 Zone C UI)

Reviewer: Claude (spec owner, DECISIONS #28). Inputs: planner `b7b1247`, `ce39bd6`, `e9eb5bf`; designer (Sonnet)
`7dc94eb`; qwen spec review PASS; qwen design review round 0 PASS (6 MINOR).

VERDICT: APPROVED
Reviewed-Commit: 7dc94eb

Order: 07-0 (Claude, Zone A, then security-reviewer), then 07-1 (OpenCode), then 07-2 (OpenCode).

## Rulings
- **Design §8 defaults ratified:**
  - Q1 `%LOCALAPPDATA%`.
  - Q2 hot reload and schemars deferred (new crates).
  - Q3 event payload = full snapshot.
  - Q4 modal overlay.
  - Q5 inline confirm to disable typed delete (force delete always typed, DECISIONS #40).
  - Q6 Unix trust blocks other-writable (0o002) only.
- **R1 (backdrop):** the CheatSheet has no backdrop-click close. Settings closes on Escape and the Close button only.
  The backdrop does nothing, so an edit is not lost by a stray click.
- **R2 (focus):** reuse CheatSheet's Tab trap (CheatSheet.tsx:51–65). Q-U4 is closed.
- **R3 (B1 citations):** cite the test that actually pins each constant (`.bak` is pinned by the corrupt-file write
  test, etc.). The tests are authoritative.
- **R4 (B36):** broadcast handling forwards only known keys (`["table.density","bogus.key"]` → `["table.density"]`),
  as pinned by settings.test.ts. Add this to B36.
- **R5 (portal):** the inline modal overlay is ratified (same pattern as CheatSheet; focus target named).
- **R6 (errors):** a write failure shows the static error with "Try again" inside the panel. A density-toggle write
  failure while the panel is closed shows a transient statusbar notice `Settings not saved`, and the in-memory
  value stays applied for this session. Add one implementer test in 07-2.
- **Security:** 07-0 is Zone A and needs an Opus security-reviewer APPROVE before 07-1 starts. Check the path
  resolution and refusal of `.kube`/`.ssh`/`.aws`/`.gnupg` and relative env vars, the depth pre-scan before parsing,
  the size cap, the atomic `create_new` 0600 write plus rename, the link and other-writable trust rule, that
  load never panics and never writes, and that no values are logged. At merge, the spec owner adds ipc-contract §31,
  the ui-shell notes and a 03-security line.
