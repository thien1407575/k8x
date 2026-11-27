# CS-34 G2 whole-change review (Opus)

Scope: `git diff 6c35982..066906c` (worktree k8x-wt/cs-34). Inputs:
- Zone B security review (Opus security-reviewer, 34-4a pod env values, 34-5a endpoints, UI rendering, 34-2 not weakened):
  `k8x-wt/logs/g2-security-cs34.md` — **APPROVE** (BLOCKER 0, HIGH 0, MED 1, LOW 4, NIT 1).
- Zone C UI conformance review (Sonnet): `k8x-wt/logs/g2-ui-cs34.md` — **APPROVE** (BLOCKER 0, HIGH 0, MED 2, LOW 5, NIT 3).
- 34-2 Zone A settings keys: Fable APPROVE at 4ca9d97; unchanged since 04d7cec.

## Verdict: APPROVE

No BLOCKER or HIGH. No fix round needed. MED/LOW/NIT go to CS-H2 follow-ups (below).

## Ratifications (Opus, spec owner)

All rulings were checked by the security reviewer and the UI reviewer; none loosens a security or acceptance contract.

- R-1c-1..R-1c-6: ratified. (R-1c-6 is narrower than the design in UX only; deleted frame body is inert.)
- R-3-1: ratified (no assertion removed; a dedicated test pins the collapsed Raw JSON default).
- R-3-2: ratified. The three original 34-3 assertions were self-contradicting; 3bcec15 keeps the contract
  (no section tablist by default; shortcuts reach collapsed Metadata). Recorded here because tasks.md did not record it.
- R-5b-1: ratified (widens file scope only).
- integrity-ack 0bbdee3: type-only annotation fix (TS7006) in an existing test, requested at tasks.md:89; no behaviour change.
- Existing-test edits e4f438d, 389a7dd, e86421c, aad7cb9, 04d7cec, bd6c4f9, 3bcec15: audited by both reviewers; none weakens an assertion.

## Follow-ups -> CS-H2

- MED-S1 `pod_env.rs`: no total value-size cap per call (512 refs x 64K-char key ~ 32 MB IPC). Cap ~4 MiB total, set `truncated`, test.
- LOW-S1 envFrom rows over 256 keys dropped without `truncated`.
- LOW-S2 timeout/5xx on a referenced object shown as "Missing - container cannot start"; map to an "unavailable" state.
- LOW-S3 opt-in `inspector.podRawJson` (default off) shows literal env values and last-applied annotation; document it in ui-ux.
- LOW-S4 endpoints call ignores the `continue` token; `truncated` stays false past 500 EndpointSlices.
- NIT-S1 Secret response memory not zeroized (same as CS-24 L-1).
- MED-U1 InspectorFrame overflow menu: focus move on open, arrow roving, focus return, outside-click close.
- MED-U2 header actions narrower than feature.md (Open YAML not in header/overflow); add to overflow or record descope.
- LOW-U1 SectionJumpBar has no scroll-spy; LOW-U2 Shell disabled reason lacks aria-describedby; LOW-U3 tabs layout one tab
  per section (planner-pinned divergence from ui-ux 3.2).
- NIT-U1 tasks.md checkboxes 34-2/34-3; NIT-U2 resize key-up without key-down writes unchanged width;
  NIT-U3 legacy sr-only test-hook spans in ObjectInspector.

Reviewed-Commit: 066906c7b858fee086c4a2a4792e2b423a3ffce1
