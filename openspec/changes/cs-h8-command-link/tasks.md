# cs-h8-command-link — Tasks

> Routing: ONE slice, Zone C, done by Opus interactively (maintainer UX request). Zone C → no G2 review.

## Slice H8-1 (Zone C)
Allowed files:
- `ui/src/components/terminal/TerminalView.tsx`
- DELETE `ui/src/components/terminal/ChipDecoration.tsx`
- `ui/src/lib/terminal/detect.ts` (add `commandTooltip`, `stripControlChars`)
- `ui/src/lib/commands/registry.ts` (title of `terminal.focusLastChip` only)
- NEW `ui/src/components/terminal/TerminalView.h8.test.tsx` (acceptance, READ-ONLY after this change)
- Superseded tests (below)
- `openspec/changes/cs-h8-command-link/**`

## Superseded acceptance tests (explicit, with reason)
The chip UI they pin is removed at the maintainer's request; each guarantee is re-pinned in `TerminalView.h8.test.tsx`.
- `TerminalView.chip.test.tsx` — describe blocks "chip — shown only for a trusted, applied pin (D5)",
  "chip — untrusted text (§7)", "chip — lifecycle, cost and no PTY write (D4, S1/S2)" and the `chips` helper removed.
  The "links — Ctrl/Cmd+click" block stays unchanged. Ported: pin gate, alt-screen gate, untrusted text, cap 200,
  click navigates without PTY write.
- `TerminalView.focusChip.test.tsx` — whole file removed (no chip button to focus; Esc-to-terminal has no subject).
  Ported: token bump opens the last target; bump with nothing is a no-op.
- `TerminalView.h7.test.tsx` — test "a detected kubectl command shows its chip and its output keeps flowing" removed
  (asserts a chip button). Ported as "a detected kubectl command gets its link and output keeps flowing" (same ack
  assertions). The other three CS-H7 tests stay unchanged.

READ-ONLY guards that must stay green: `TerminalView.test.tsx`, `TerminalView.h3.test.tsx`, the kept parts of
`TerminalView.chip.test.tsx` and `TerminalView.h7.test.tsx`, `keybindings.test.ts`, `registry*.test.ts`, `detect.test.ts`.

## Definition of Done
- [x] acceptance test red → green; guards green
- [x] `just ui-check` green (tsc + eslint + vitest 3077)
- [ ] merged into `ai/cc/p1-integration`; installer rebuilt; maintainer retest: command text underlined on hover,
      tooltip shows, click opens the view
