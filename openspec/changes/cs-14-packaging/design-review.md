# CS-14 — Design review (spec owner)

VERDICT: APPROVED
Reviewed-Commit: 77867db

Reviewed: `feature.md` (designer, Sonnet) against `design.md`, `specs/packaging/spec.md` and
`crates/k8x-core/tests/packaging.rs`. `ui-ux.md` = N/A (no `ui/` change; the app icon is a bundle asset).

## Rulings
- R1 Bundle targets are frozen as the exact 7-entry set (design §3.1, Q2); the test now asserts the exact set,
  no duplicates. If the first real build shows the CLI rejects targets for a non-host OS, the implementer STOPS
  and asks (fallback `tauri.<os>.conf.json` needs a spec change).
- R2 The SVG-sourced app icon is a new CS-14 decision built on the DECISIONS #36 principle (SVG, no glyph, no icon
  library); #36 itself covers UI icons only.
- R3 Icon outputs (ICO sizes, @2x = 256, `icon.png` = 512, icns) come from tauri-cli; if the pinned CLI produces
  different outputs, STOP and ask — never hand-craft icons to fit the tests.
- R4 Code for 14-0 is blocked until the maintainer approves Q3 (installing tauri-cli as a tool outside the repo).
  Q1, Q2, Q4–Q10 proceed on the design §8 defaults.
- Review minors (B9 `icon.png`, §3.2 cross-reference, Q4 glibc label, PIN section comment) fixed in 77867db.
