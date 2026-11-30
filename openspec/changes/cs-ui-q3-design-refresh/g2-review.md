# G2 whole-change review — cs-ui-q3-design-refresh (Zone C)

Scope: cd801f2f..9862113e (ui/ only). Reviewer: Sonnet code-reviewer (read-only), ruled by Opus headless tick 2026-11-30.
Verifier: every slice PASS (q3-1..q3-6, q3-8; q3-7 landed in b845dcba).

**Verdict: APPROVED_WITH_CONDITIONS** — no BLOCKER/HIGH, no fix round needed.

- Conformance B1-B8 OK; changed files within slice allow-lists; no `*.test.*`, zone or `crates/**` file changed.
- No aria-label / role / test id lost; focus-visible ring kept on ghost IconButton, RowMenu, ContextPicker, chips.
- Contrast: all text tokens >= 4.5:1 in both themes (tightest: dark faint on panel2 4.61). border/border2 are decorative.

## Conditions / rulings (provisional, ratify with this batch)
- **R-G2-q3-1 (B3 override):** q3-7 (nil glyph via EMPTY_GLYPH) was implemented although B3 deferred it. Same U+2014 value, files in the q3-7 allow-list, no behaviour change -> ACCEPTED; nilGlyph.test.ts is now green, no accepted red remains.
- **R-G2-q3-2 (MED, -> CS-H2):** light theme row actions (`text-muted` at `opacity-60`, PodsTable Logs IconButton, RowMenu.tsx ~593) rest at ~2.8:1 (< 3:1 non-text). B1 pins opacity-60; kept for now. Follow-up: opacity-75 or text-fg rest colour in light only.

## Follow-ups (CS-H2)
- LOW Sidebar.tsx ~314 active Helm row is colour-only cue: confirm aria-current.
- LOW ContextPicker.tsx ~49 borderless select: check chevron/label affordance at demo.
- LOW PodsTable restarts red only above 2 (intended by q3-2; note inconsistency).
- NIT index.css moved body block comment.
