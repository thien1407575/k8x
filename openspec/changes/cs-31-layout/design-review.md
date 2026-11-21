# cs-31-layout — G1 design review (Claude Opus, 2026-11-20)

VERDICT: APPROVED
Reviewed-Commit: c2c8476
Re-bound 2026-11-20 (Opus): design.md §4.1 app-glue interfaces from integrity-ack IA-31-2-a (security-reviewer Fable APPROVE-WITH-NITS, MED-1/LOW-1..3/NIT-1/NIT-4/NIT-5 fixed in 3dd31ec/8f279cb). No scope or UX change.
Re-bound 2026-11-20 (Opus): redock event renamed "k8x://layout.seed" -> "k8x://layout-seed" (a1669fc; Tauri 2.12 event names reject ".", worker escalation dccc78e). Rename only; no scope, security or UX change.
Reviewed-Commit: a1669fc
Re-bound 2026-11-21 (Opus): design.md §3 read_layout_bytes doc wording "bounded read only" (CS-H3 H3-19, 58391a9). Wording only; matches the shipped code; no scope, security or UX change.
Reviewed-Commit: 58391a9
Security-Design-Review: APPROVED (security-reviewer, Sonnet; APPROVE-WITH-CONDITIONS on c2c8476, conditions encoded as red pass 2 in 6167124)

Reviewed: `proposal.md`, `design.md` (frozen interfaces §2–§5, threat model), `feature.md`, `specs/`, `tasks.md` OQ-1..19, `security-design-review.md`, red tests 55de4bb / 60482b8 / 6167124.
Process: DECISIONS #46 G1; rulings provisional (maintainer batch), recorded in `tasks.md` "Opus G1 rulings".

## Scope of this approval
- **Approved:** slice 31-1 (pure core `k8x-core/src/layout.rs`, Zone B) and the 31-2 *design* (IPC + window flow, Zone B).
- **Zone A `cs-31a`** (`k8x-config` layout store): design approved; code is Opus-written with Fable 5.2 review in an interactive session, own branch/merge. 31-2 waits for it.
- **Not approved here:** `ui-ux.md` / `mockup.html` — maintainer design gate (jobs row `maint|cs31-design`). 31-3 also waits for 31-2 merged to integration (CS-26 is merged, 8e38e23).

## Binding conditions
- MED-1, MED-2, LOW-1..4, cond. 7b and NIT-1 from `security-design-review.md`, as carried per slice in `tasks.md`.
- No capability / `tauri.conf.json` / window-label / `zones.toml` change, no new dependency, no `unsafe`, no `unwrap`/`expect`/`panic!` in production paths, never log layout content.
- `parse_layout_file` walks `serde_json::Value` by hand, depth-safe; one bad tab never fails the file.

## Design gate (maintainer)
VERDICT-DESIGN: APPROVED by maintainer 2026-11-20 ("approve cs-31") on mockup.html + ui-ux.md. Unblocks 31-3 UI.
