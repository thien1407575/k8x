# cs-h3-findings — sweep of the non-blocking CS-30 / CS-31 review findings

## Why

DECISIONS #46 caps review at one fix round: MED/LOW/NIT findings are recorded and swept later "in CS-H2".
CS-H2 had already merged (9376a23) when CS-30 and CS-31 finished, so their deferred findings have no home.
This change is that home. Sources: `cs-30-terminal-ui/g2-review.md` (findings 1-10), `cs-30-terminal-ui/design-review.md`
(L1-L4, N1-N3), `cs-31-layout/g2-cs31a-review.md` (Zone A store), `cs-31-layout/tasks.md` (G2-31-2 notes),
`cs-31-layout/g2-review.md` (G2-31-3 findings), `cs-31-layout/evidence/EVD-cs-31-layout-5.txt`.

Every finding below was re-checked against the code on this branch (based on `p1-integration` incl. CS-30 + CS-31).
Verdicts: **present** (fix here), **closed** (already satisfied, dropped with a note), **residual** (accepted, no code),
**unrecoverable** (source text not in the repo; Opus decides, see `design.md` "Open questions").

## What changes

| Slice | Zone | Lane | Summary |
|---|---|---|---|
| H3-0 | B path (planner, **done**) | - | spec + red tests `crates/k8x-term/tests/hardening_h3.rs` (7 tests, all red) |
| H3-1 | B | rust | `k8x-term`: constant-time nonce compare, pwsh quoting, fish/bash/zsh arg conflicts, early self-delete, owner check, zsh `.zprofile` chain (H3-1..H3-7) |
| H3-2 | C | ui | linkify gate by resource, stale link intent, rebind flush, load-failure toast, baseline-after-save, duplicate-target merge, NUL byte (H3-9..H3-15) |
| H3-3 | B | rust | pop-out flag after rebind (H3-16) — **conditional on Open question OQ-1** |
| H3-A | **A** | Opus + Fable | `k8x-config` layout store: orphan-temp sweep, test gaps, docs wording (H3-17..H3-19) |

Finding ids, severity, zone and verdict are in `design.md` section 1 (the table is the contract; `tasks.md` slices refer to it).

## Out of scope

- **LOW-2 multi-process last-writer-wins** for `layout.json`: accepted for v1 (atomic rename, no file lock). Fixing it needs a
  cross-process lock in the Zone A store plus a read-modify-write protocol; not trivial. Stays a documented limitation
  (module comment in `crates/k8x-app/src/layout.rs`, PR description).
- cs31a LOW-1 (TOCTOU between dir check and temp/rename), LOW-3 (Unix: no owner check on the layout file, FIFO swap-in), LOW-4
  (Windows: no ACL check): same-user attacker residuals shared with `settings.rs` (CS-07), accepted by the cs-31a G2. No code.
- Anything that changes a frozen interface, `ui/src/lib/bindings.ts`, `zones.toml`, `docs/vi/*`, `docs/agent/*`.
- Re-opening the CS-30 / CS-31 designs: nothing here changes a ratified decision.
