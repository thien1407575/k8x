# Design review — cs-23-window-per-cluster (Opus, 2026-11-16)

VERDICT: APPROVED
Reviewed-Commit: 388e14a572e77350b044bcce089dfa06206803e4

Scope: feature.md + ui-ux.md. Approval covers 23-0..23-3 fully and 23-4 at design level; 23-4 red tests
(clusterSwitch.test.ts, frozen data-testids, mod+shift+n pin list, ui-quality-checklist self-check) are written at its kickoff.
- Rulings OQ-1..10 (39bb9a4) and Q1-Q7 (de4f3a2) applied; 4-window warning deferred (no window-count IPC).
- Security: UI never reads/sends a window label; cluster/context names rendered as React text, truncated, full name in title;
  error copy static (no echo of names/labels); command agentAllowed:false; cluster authority = Rust window binding (F1).
- A11y: icon button aria-label + tooltip, banner text never colour-only, native select with label, textual stale badge.
- Note: designer runner warned ui-ux.md was outside its allowed list — expected (revision explicitly requested it).
