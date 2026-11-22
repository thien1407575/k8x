# cs-h7-chip-proposed-api — Tasks

> Routing: ONE slice, Zone C, done by Opus interactively (maintainer-reported regression on the test installer).
> Zone C → no G2 security review required.

## Slice H7-1 (Zone C)
Allowed files:
- `ui/src/components/terminal/TerminalView.tsx` (Terminal options + write-hook guard only)
- NEW `ui/src/components/terminal/TerminalView.h7.test.tsx` (acceptance, READ-ONLY after this change)
- `openspec/changes/cs-h7-chip-proposed-api/**`

READ-ONLY guards that must stay green: `TerminalView.test.tsx`, `TerminalView.chip.test.tsx`,
`TerminalView.focusChip.test.tsx`, `TerminalView.h3.test.tsx`.

## Red status
`vitest run TerminalView.h7.test.tsx` on the pre-fix component: **0 passed / 4 failed** (no `allowProposedApi`;
`Error: You must set the allowProposedApi option to true to use proposed API` thrown out of the write loop and
the synchronous path; acks lost). After the fix: 4/4 green; terminal suite 46/46.

## Definition of Done
- [x] acceptance test red → green; guards green
- [x] `just ui-check` green (318 files / 3079 tests)
- [ ] merged into `ai/cc/p1-integration`; installer rebuilt; maintainer retest: kubectl output appears AND the
      chip shows on the command row
