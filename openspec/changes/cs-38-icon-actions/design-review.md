# CS-38 — G1 design review (Opus, self-approved per DECISIONS #52)

VERDICT: APPROVED
Reviewed-Commit: 40b1e28d6f151d73c52f601489505c561af2e798
Reviewer: Claude Opus 5.5 (headless ops tick), 2026-11-25
Mockup: `mockup.html` in this change (Artifact publish skipped headless; optional for the maintainer).

## Checked
- Scope = DECISIONS #57 (icon-first actions); Zone C only: no IPC, bindings, settings, dependency or Zone A/B path. security-reviewer not required.
- Class rule A/B/C is consistent with #57 and #55: destructive/confirm launchers keep text (class B icon + text), confirmations/CTAs/bulk bar stay text (class C).
- a11y: icon-only buttons keep the exact previous visible text as accessible name; `title` default = label (+ shortcut); safe gate via `aria-disabled` + `aria-describedby` and stays focusable (#55).
- Icon contract (cs-ui-q1 R6) unchanged: currentColor only, no `<use>/<image>/<text>/style`, distinct drawings; `regex` drawn from shapes only.
- `IconButton` interface frozen (design §3) with a stub; 38-1 is the interface-defining slice (blocking review); 38-2..38-5 are file-disjoint, App.tsx only in 38-2.

## Rulings
- OQ-1..OQ-7: planner recommendations accepted as written (OQ-3 focus tooltip -> CS-H2 candidate; OQ-5 keep 5 slices).
- **R-38-G1-1 (overlap with CS-39).** CS-39 (runs first) already adds `port-forward` to `ICON_NAMES` (39-1, 97d43d4) and loosened `Icon.test.tsx` to invariants (ea4005f), which supersedes I-1 once both are merged. 38-1 adds `port-forward` on this branch as specified; at merge-cs38 the CS-39 drawing wins and the duplicate entry is dropped (one entry, right after the original 13).
- **Integrity-ack I-2 (Opus, this commit).** `Icon.cs38.test.tsx` "frozen order" tail assertion changed to set membership (original 13 still first and in order; length and uniqueness unchanged). Reason: the order of the additions depends on CS-39/CS-38 merge order; membership is the contract. Not a security pin.
- Queue: 38-1 starts after 39-2-r1 (single UI lane; CS-39 before CS-38). 38-2..38-5 after 38-1 review (interface slice).
