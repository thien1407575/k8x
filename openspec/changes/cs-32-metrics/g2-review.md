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

## G2-32-2 — APPROVE-WITH-NITS (security-reviewer, 2026-11-21)

Reviewed-Commit: 38f09d0 (diff 3a6d86a..38f09d0: 12b3928 red, 9e1b04f green, 4b947de bindings + api.ts, 38f09d0 evidence).
Pipeline ended rc=6 VERIFIER-ERROR (OpenCode quota; verifier has no fallback) after the Sonnet worker
reported DONE; verification was re-run in-session by Opus (`just check`, `just ui-check`,
`BASE_REF=3a6d86a just guard`, log `k8x-wt/logs/cs32-2-check.log`).

No Critical/High/Medium. Checked OK: 512 KiB frame cap + typed narrow decode (no `Value` walk),
exactly 3 fixed selector GETs `limit=50`, ≤ 8 ports/Service, ≤ 20 deduped candidates, ExternalName
dropped, every candidate re-parsed through `parse_target`; all failures → `Unavailable{reason, static hint}`
(HTTP code only, no server text, no logging); service-proxy only via `resolve_cluster` connection;
PromQL templates unchanged, pods revalidated at IPC boundary and in `fetch_history`; both commands take
the window and resolve first (F1 guard 13/13); no capability/permission/conf change, no new deps, no
unwrap/expect/panic/unsafe; scope within the Allowed list; READ-ONLY tests untouched.

Carry items: **C5 SATISFIED** (static `target` message; wire_prometheus.rs:68-86 marker test).
**N2 SATISFIED** (`dedupe_pods` before the count cap; wire_prometheus.rs:150-157).

### Findings carried
- LOW-1 (-> 32-3 UI copy): discovery 401/403 on cluster-wide `GET /api/v1/services` maps to the
  `services/proxy` hint; discovery needs `list services`. 32-3 shows a discovery-specific static hint
  ("cannot list Services cluster-wide — enter `namespace/service:port` manually").
- NIT-1 (-> 32-3, optional): mid-file `import type` in `ui/src/lib/api.ts` (~867); move to the top block.
- NIT-2 (residual, accepted by design §2/§6): a manually typed target's Service type is not checked,
  so an ExternalName target is not rejected on the history path; grammar cannot express host/scheme.

## G2-32-3 — APPROVE-WITH-NITS (security-reviewer Sonnet + Opus, 2026-11-21)

Range dc18436..79948e2 (7f976d4 impl, 23e3f45 planner red-test fixes, 79948e2 evidence).
Re-run in-session: `just ui-check` rc 0 (277 files), `BASE_REF=dc18436 just guard` OK (zoneA=0, zoneB=0, integrity OK).
Carries: N1 SATISFIED (`key={i}` on series + legend, tested); N3 SATISFIED (empty series → empty `<g>`,
finite scale); G2-32-2 LOW-1 SATISFIED (`DISCOVERY_FORBIDDEN_HINT`, manual entry stays visible).
Checklist: no innerHTML/web storage; SVG via JSX attributes, finite numbers only; IPC/history errors collapse
to static strings; target store session-only, grammar matches Rust `parse_target`; no polling, 15 s floor,
epoch-guarded results, timers cleaned up; scope = 32-3 Allowed files + mock-data.ts (additive).
Integrity-ack 23e3f45 CONFIRMED by Opus: rename `windowLabel`→`historyWindowLabel` (DECISIONS #34 guard),
additive istio-proxy fixture, explicit timer flush keeps the same assertion, storage stubs assert a superset.

Findings -> CS-H2 (non-blocking):
- LOW-1: history banner renders `state.hint` from Rust; safe only while Rust hints stay static. Map reason→static
  hint in the UI (or pin the Rust invariant with a test).
- LOW-2: rapid window/metric toggles start overlapping requests (old result ignored, not cancelled); debounce chips.
- NIT-1: `copyQuery` sets state after unmount; guard with a mounted ref.
- NIT-2: UI does not cap series/points (Rust caps MAX_SERIES=8); optional `slice(0, 8)`.
- NIT-3: `clock(t)` may print "Invalid Date" for out-of-range `t` (cosmetic).
- Carried: G2-32-2 NIT-1 (`import type` mid-file in api.ts) still open.

## Whole-change G2 (merge gate) — APPROVE-WITH-NITS (security-reviewer Sonnet + Opus, 2026-11-21)

Range 324727b..9e8e61b (38 files). Cross-slice contract (Rust commands ↔ generated bindings.ts ↔ api.ts ↔ UI:
reason enum 9 variants, window/metric wire names, caps 8/1500/32) consistent; both commands resolve the cluster
from the window binding (DECISIONS #34) and are not exposed to agents; Prometheus only via API-server service
proxy, fixed PromQL templates on validated labels, capped typed decode, static hints only; no new dependencies.
Merged tree (eae5164): `just check` 1531/1531, `just ui-check` 281 files green.
New: NIT-3 G1/G2 boxes ticked here; NIT-4 duplicate namespace/pod validation (defence in depth, no action).
Open LOW/NIT findings of 32-1..32-3 -> next findings sweep (CS-H4); none HIGH/MED.
