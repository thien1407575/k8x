# G2 review — cs-32-metrics

## G2-32-1 — APPROVE-WITH-NITS (2026-11-21)

Reviewer: security-reviewer subagent (Zone B), diff `48796c2..2c41601`. No HIGH/MED findings.
Zone guard: zoneA=0, zoneB=3 (`src/prometheus.rs`, `tests/prometheus.rs`, `tests/prometheus_net.rs`), all on the 32-1 Allowed list.

Conditions: C1 (PromTarget round-trip re-validation before any request; 0 requests on hostile fields),
C2 (`classify_prom_error` is the only mapping; `code` only, server text never read), C3 (strictly increasing
floored timestamps), C6 (Forbidden hint, leading-zero port rejected) — all met. C5 is 32-2 scope.
Capped typed decode (2 MiB body, 64 KiB error body, 8 series x 1500 points, no `serde_json::Value`),
fixed PromQL templates over DNS-1123 names, service-proxy path only, no logging, no unwrap/expect/panic,
no unsafe, no new deps.

### Verification by Opus (resolves L1)
After 2c41601 in this worktree (CARGO_BUILD_JOBS=2):
- `cargo clippy --workspace --all-targets -- -D warnings`: clean.
- `cargo nextest run --workspace --no-fail-fast`: 1474 run, 1472 passed, 2 failed — exactly the IA-32-2-a
  reds `window_f1_guard::f1_command_inventory_is_exact` and `f1_resolved_commands_take_window_and_resolve_before_any_lookup`
  (expected red until 32-2 registers the two commands).
- `BASE_REF=2a30bd1 just guard`: zone-guard OK, test-integrity OK.
- cargo-deny not re-run: no `Cargo.toml`/`Cargo.lock` change in this slice.

### Integrity ack IA-32-1-a (resolves L2)
`crates/k8x-kube/tests/prometheus.rs` (READ-ONLY) was changed by Opus commit 2c41601: rustfmt only.
G2 compared whitespace-stripped before/after: the only difference is 5 trailing commas before `]`;
no token or assertion changed. Precedents: ca2c727, 94c7d55, 007a434.

### Carried to later slices
- N1 (NIT -> 32-3): duplicate `container` labels across series are kept; 32-3 keys series by index
  (planner adds a red test for two series with the same container).
- N2 (NIT -> 32-2): dedupe pod names in `validate_pod_history_request`.
- N3 (NIT -> 32-3): a series with zero points must render without error (empty series tolerated).
