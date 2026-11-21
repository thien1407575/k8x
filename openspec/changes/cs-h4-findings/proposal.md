# cs-h4-findings — sweep of the non-blocking CS-32 / CS-33 review findings

## Why

DECISIONS #46 caps review at one fix round: MED/LOW/NIT findings are recorded and swept later. CS-H2 and CS-H3 were already
closed when CS-32 (metrics history) and CS-33 (helm / topology / multi-doc) finished, so their deferred findings ("-> CS-H4")
have no home. This change is that home. Sources: `cs-32-metrics/g2-review.md` + `tasks.md`, `cs-33-helm-topology/g2-review.md`
(G2-33-1, 33-2a, 33-2b, 33-3 incl. the fix-round ruling on LOW-3) and `design-review.md` Residuals.

Every finding was re-checked against the code on this branch (based on `p1-integration` 5c1d0f0, incl. CS-32, CS-33, CS-H3).
Verdicts: **present** (fix here), **closed** (already satisfied, dropped with the evidence line), **residual** (accepted, no code),
**open question** (Opus decides, `design.md` section 6). The register in `design.md` section 1 is the contract.

## What changes

| Slice | Zone | Lane | Summary |
|---|---|---|---|
| H4-0 | C path (planner, **done**) | - | spec + red tests: `crates/k8x-kube/tests/multidoc_h4.rs` (1 red), `crates/k8x-core/tests/h4_findings_guard.rs` (4 red), green guard `crates/k8x-kube/tests/prometheus_hint_pin.rs` (2) |
| H4-1 | B | rust | helm/multidoc glue: apply fails closed on a scope flip, resolved cluster id, helm ticket epoch, execute preflight before consume (spawn-free), runner/helm nits (H4-1..H4-9; H4-10 waits for OQ-1) |
| H4-2 | C | ui | static error copy instead of `e.message` (LOW-3), `copyQuery` after unmount, series cap, `clock`, `api.ts` imports, one NIT-5 test (H4-13..H4-18) |
| Zone A | - | - | **none**: no verified finding lives in a Zone A path (see `design.md` section 4). H4-10 (Windows `HOME`) would become Zone A only if Opus answers OQ-1 with a fix that must live in `kubeconfig/*` |

## Out of scope

- Anything that changes a frozen interface, `ui/src/lib/bindings.ts` (no new `HelmUnavailableReason` variant, no new command), `zones.toml`,
  `docs/vi/*`, `docs/agent/*`, `.github/*`.
- Re-opening the CS-32 / CS-33 designs; nothing here changes a ratified decision.
- Residuals R1-R5 of `cs-33 design-review.md` (accepted; R1 by the maintainer 2026-11-21) and CS-32 G2-32-2 NIT-2 (accepted by design).
