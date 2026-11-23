# G2 review — cs-h4-findings (whole change)

Reviewed range: 5c1d0f0..65293d6 (H4-1 c3acae5, H4-2 a244fb9/9f4e9f3/65293d6, fmt 003e28d)
Reviewers: security-reviewer (Zone B, Sonnet subagent) + Opus (headless tick 2026-11-22)
Verdict: **APPROVE-WITH-NITS** — no BLOCKER/HIGH/MED; no fix round.

Gating checks passed: no zones.toml / Cargo.toml / Cargo.lock change; no unsafe and no new
unwrap/expect/panic in production paths; G1-A1 pin_default_kubeconfig runs after scrub_env and
before kubeconfig_is_absolute; G1-A2 ipcErrorCopy never reads .message/.reason/.hint/.path and
all six callers use it; G1-A3 run_capped_mutation is additive, run_capped(tolerate=false)
unchanged; H4-3 epoch bump under the same lock as ticket drop, revoke scoped to
window+cluster+connection; H4-2 apply ticket keyed on resolved cluster id; no new log fields
carry ticket ids, kubeconfig paths or child output.

Deferred to backlog (CS-H5, non-blocking):
- LOW-1 crates/k8x-helm/src/session.rs Store.epochs: one entry per window label, never pruned.
  Drop on window destroy or cap.
- LOW-2 crates/k8x-helm/src/env.rs:71: KUBECONFIG made only of separators (";") is not pinned
  and passes kubeconfig_is_absolute -> helm falls back to its own home default (H4-10 gap).
  Treat "no non-empty entries" as empty; add a test.
- NIT-3 runner.rs cached_program doc / helm.rs:884: says "removed or replaced" but only is_file
  is checked. Fix comment or compare mtime/len.
- NIT-4 helm.rs helm_preflight + run_helm: scrub/pin and relative check run twice; comment the
  run_helm check as a backstop.
