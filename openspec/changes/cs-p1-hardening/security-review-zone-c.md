# cs-p1-hardening hp-c — Zone C review (Sonnet)

Diff `51987df..6da19c1`. vitest 176 files / 1542 tests; tsc clean; eslint clean on changed files.

**Verdict: APPROVE.** No findings.

- C1 real `<App />` with only the api boundary and TerminalView faked; asserts shell enum `"sh"` (R3); init-only pod
  shows the R5 notice, no tab.
- C2 `MutationDialog` mounted only when `pinned?.id === mutationFlow.clusterId`; close-on-switch effect unchanged;
  layout-effect probe test guards the one-render gap (not run against pre-guard code).
- C3 frozen texts; route literal independent; no value echo.
- C4 slice matches the existing MAX_LABEL_SCAN_ROWS cap; null-prototype widths consumed only via `Object.keys` /
  `Object.hasOwn`; `__proto__`/`constructor` test still green.
- No new deps, no `dangerouslySetInnerHTML`; only the planned `parse.control.test.ts` amendment.
