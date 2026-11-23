# cs-h7-chip-proposed-api — Design

- **D1** Enable `allowProposedApi` instead of dropping decorations: the CS-30 design (D4/D10) anchors chips with
  `registerMarker` + `registerDecoration`; the overlay alternative was rejected in the CS-30 spike.
- **D2** Defence in depth: the write callback is xterm's own loop. Anything thrown there freezes the terminal
  permanently, so hooks are best-effort (`runHook` swallows errors → no chip) and the ack is returned in
  `finally`, so the backend credit window can never drain because of UI decoration code.
- **D3** The acceptance test uses its own fake that mirrors real xterm (proposed-API gate; `flush` stops at the
  first throwing callback). `TerminalView.chip.test.tsx` is CS-30 planner-owned and stays unchanged.
