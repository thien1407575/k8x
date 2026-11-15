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
- R4 Q3 APPROVED by the maintainer (2026-11-15, "ok Q3 cài tauri-cli đi"): tauri-cli pinned at exactly 2.12.4
  (latest 2.x; matches tauri 2.12.5 / @tauri-apps/api 2.12.4 major.minor), installed locally with `--locked` into
  `k8x-wt/.tools/tauri-cli` (outside the repo); CI installs the same exact version.
  Q1, Q2, Q4–Q10 proceed on the design §8 defaults.
- Review minors (B9 `icon.png`, §3.2 cross-reference, Q4 glibc label, PIN section comment) fixed in 77867db.
