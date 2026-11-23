# cs-h4-findings — Tasks

> Routing: H4-1 Zone B rust lane, H4-2 Zone C ui lane. **No Zone A slice** (design.md section 4): if Opus answers OQ-1 with "fix", a Zone A slice
> `H4-A` (Opus writes, Fable 5.2 `security-reviewer` approves, DECISIONS #41; `crates/k8x-kube/src/kubeconfig/*` + its own test file) is added by a planner delta.
> Branch `ai/cc/cs-h4-findings` carries the red tests. Finding ids, fixes and verdicts: `design.md` section 1. Design gate (#52): Opus self-approves, then writes
> `design-review.md`; the planner does not. Escalate after 2 CI failures. Never edit a READ-ONLY test. A needed pin update = BLOCKED, never self-ack.
> Hot files: slice H4-2 item H4-17 rewrites `ui/src/lib/api.ts` — it MUST NOT run in parallel with another change touching `api.ts`; run it last.

## Slice H4-0 (planner, Zone C/B test paths — DONE in these commits)
- `openspec/changes/cs-h4-findings/**` (this spec)
- `crates/k8x-kube/tests/multidoc_h4.rs` (new, **1 red, verified**: `cargo test -p k8x-kube --test multidoc_h4` = 0 passed / 1 failed on `Failed{NotFound} != Failed{Unresolved}`)
- `crates/k8x-core/tests/h4_findings_guard.rs` (new, **4 red, verified**: 0 passed / 4 failed, each on the intended assertion, not a compile or setup error)
- `crates/k8x-kube/tests/prometheus_hint_pin.rs` (new, **2 green guards**, H4-12)

## Slice H4-1 — helm / multidoc glue hardening (Zone B, rust lane, ~120 min) — findings H4-1..H4-9 (H4-10 waits for OQ-1; H4-11 dropped to residual R8)
Allowed files:
- `crates/k8x-kube/src/multidoc.rs` (H4-1 fallback `""` only)
- `crates/k8x-app/src/multidoc.rs` (H4-2; the lint expects the literal form `cluster_id: cluster_id.clone(),` inside the struct literal, which is the intended shape)
- `crates/k8x-app/src/helm.rs` (H4-3 snapshot/compare/revoke, H4-4 `helm_preflight`, H4-5 hint, H4-8 cache re-check)
- `crates/k8x-helm/src/session.rs` (H4-3 `epoch`, `revoke`, `close_window` bump)
- `crates/k8x-helm/src/runner.rs` (H4-6 mutation-only opt-in path, H4-7)
- `crates/k8x-helm/src/lib.rs` (re-export of the new hint const / `cached_program` helper only)
- `crates/k8x-helm/src/mask.rs` (H4-9 comment only)
- NEW test file the worker may add (never edit an existing test): `crates/k8x-helm/tests/helm_epoch.rs` (behavioural `epoch`/`revoke`: bump on `close_window`, per-window, revoke removes only the owned ticket, unknown id = `false`)

READ-ONLY tests (red until this slice lands, then must be green): `crates/k8x-kube/tests/multidoc_h4.rs`, `crates/k8x-core/tests/h4_findings_guard.rs`.
READ-ONLY guards that must STAY green: `crates/k8x-kube/tests/prometheus_hint_pin.rs`, `multidoc.rs`, `multidoc_batch.rs`, `multidoc_net.rs`, `crates/k8x-helm/tests/*`,
`crates/k8x-core/tests/{multidoc_lifecycle_guard,window_lifecycle_guard,window_f1_guard,window_start_recheck_guard}.rs`.
Pass-2 planner tests for H4-5..H4-8 (OQ-7) are committed before those items are queued; until then the worker implements H4-1..H4-4, H4-9, H4-11 only.
> **G1 (design-review.md, BINDING):** H4-11 above is VOID (residual R8, not implemented). Slice H4-1 runs after `plan-csh4-red2` and covers H4-1..H4-10.
> Allowed files also include `crates/k8x-helm/src/env.rs` (G1-A1 `pin_default_kubeconfig`); pass-2 test files are READ-ONLY. H4-6 = new fn (G1-A3).

Do:
1. H4-1: in `MultiDocSession::apply`, `let default_ns = namespace.clone().unwrap_or_default();` (empty = invalid for a namespaced kind); comment why.
2. H4-2: after `resolve_cluster`, build `MultiDocApplyRequest { cluster_id: cluster_id.clone(), confirm_id: request.confirm_id }` and pass `&that` to `state.multidocs.apply`.
3. H4-3: `HelmSession` keeps the per-window epoch map INSIDE the existing ticket store (same lock, no second mutex; no `unwrap`), `epoch(label)` (0 if unseen), `close_window` increments the label's entry and retains in the SAME critical section,
   `revoke(owner, conn_id, id)` removes the ticket only when window, cluster and connection match. `helm_mutation_prepare`: `let epoch0 = state.helm.epoch(&window_label);` BEFORE the first `read_op`;
   after `prepare_*` succeeds, `if state.helm.epoch(&window_label) != epoch0 { state.helm.revoke(&owner, id, &plan.confirm_id); return Err(invalid("window reloaded — review again")); }`.
4. H4-4: add `fn helm_preflight(window, ...) -> Result<(), (HelmUnavailableReason, String)>` BEFORE `consume`. It MUST NOT spawn any process (no `helm version` probe: that stays in
   `run_helm` after `consume`, under the mutation slot — T4); it does cwd create, `scrub_env`, `kubeconfig_is_absolute`, `locate_helm`/`is_file` only. Refactor `run_helm` to share those pieces.
   A preflight failure returns `HelmExecuteResult::Failed { reason, hint }` and leaves the ticket.
5. H4-5 (after its pass-2 test): the relative-`KUBECONFIG` failure carries the static hint (design H4-5), no new reason.
6. H4-9: one comment line at `mask.rs:136`.
7. H4-6 (mutation-only opt-in; reads unchanged), H4-7, H4-8 after their pass-2 tests (OQ-7). H4-10 only after Opus answers OQ-1.

Verify (worker): `cargo nextest run -p k8x-core -p k8x-kube -p k8x-helm --jobs 2` green; `just check`; `just guard`. `k8x-app` has no test targets: compile with `cargo check -p k8x-app`.
Constraints: no `unwrap`/`expect`/`panic!`/`unsafe`/new dependency; no logging of ticket ids, hints from the cluster or any child output; do not edit any test; do not touch `bindings.ts`
(no specta type changes: if `just gen-types` shows a diff, STOP, BLOCKED).

## Slice H4-2 — UI sweep (Zone C, ui lane, ~120 min) — findings H4-13..H4-18
**Red tests: planner pass 2 (OQ-7)**, written in a worktree with `ui/node_modules`; the slice is not queued before they are committed (`red` condition).
Allowed files:
- NEW `ui/src/lib/ipcErrorCopy.ts` (pure helper, design section 3)
- `ui/src/lib/topology/useTopology.ts`, `ui/src/lib/multidoc/useBatch.ts`, `ui/src/lib/helm/useReleases.ts`, `ui/src/lib/helm/useReleaseDetail.ts`, `ui/src/components/helm/RollbackDialog.tsx` (H4-13)
- `ui/src/components/inspector/InspectorHistory.tsx` (H4-14)
- `ui/src/components/metrics/HistoryChart.tsx` (H4-15, H4-16)
- `ui/src/lib/api.ts` (H4-17; imports only; **last commit of the slice**)
- NEW test files named by the pass-2 planner (READ-ONLY for the worker)
Never: `ui/src/lib/bindings.ts`, `ui/package.json`, `ui/pnpm-lock.yaml`, any Rust file (UI-lane rule).

Existing tests edited ONLY by the Opus-owned integrity-ack of OQ-5 (exact edits in `design.md` section 6): `useBatch.test.tsx:86`, `useTopology.test.tsx:61`,
`ApplyDocuments.test.tsx:114,159`, `TopologyPanel.test.tsx:58`. The worker does not touch them; until the ack lands the worker implements H4-14..H4-18 and the helper, and reports BLOCKED on the H4-13 wiring.
Existing tests that must stay green (no edits): everything else under `ui/src/lib/{helm,topology,multidoc,metrics}` and `ui/src/components/{helm,topology,yaml,inspector,metrics}`.

Do (rationale in `design.md` sections 1 and 3):
1. H4-13: implement `ipcErrorCopy`, wire it into the 5 files (`topologyErrorText` stays exported as a wrapper). No `.message` / `e.message` / `err.message` read remains in those files (grep).
2. H4-14: mounted ref guards `copyQuery`'s two callbacks.
3. H4-15: slice to 8 series in chart and legend. H4-16: `clock` returns `"—"` for an invalid date.
4. H4-18: test-only (`useReleaseDetail.h4.test.tsx`), written by the pass-2 planner.
5. H4-17 last: move every mid-file `import` of `api.ts` to the top block; `git diff` must show only moved import lines.

Verify: `just ui-check` and `just guard`; `ui/node_modules` required.

## Constraints (all slices)
- Only the files listed; `zones.toml`, `docs/vi/*`, `docs/agent/*`, `.github/*`, `ui/src/lib/bindings.ts` untouched. No new dependency, no `unsafe`, no `unwrap`/`expect`/`panic!`.
- Never log or render ticket ids, cluster/server text or child output beyond the static strings of the design.

## Definition of Done
- [ ] `cargo test -p k8x-kube --test multidoc_h4` and `cargo test -p k8x-core --test h4_findings_guard` all green (5 tests); `prometheus_hint_pin` still green (2)
- [ ] `cargo nextest run -p k8x-helm` green incl. the worker's `helm_epoch.rs`; `just check` and `just guard` green
- [x] UI reds of pass 2 green; no error-text read (`.message`) remains in `ui/src/lib/{topology,multidoc,helm}/use*.ts` and `RollbackDialog.tsx`; `just ui-check` green
- [ ] Opus integrity-ack for the 5 pinned-test edits (OQ-5) committed before H4-13 is merged
- [ ] G2 on the whole-change diff (Zone B: `security-reviewer`), at most one fix round; proposed residuals R6/R7/R8 (and any not fixed) listed in the first review prompt and the PR description, each **accepted by the maintainer** (not by the planner or Opus) before merge
- [ ] PR from template with AI disclosure; no GUI evidence needed before the first demo (DECISIONS #32)

## Red status - planner pass 2

Written by `plan-csh4-red2` (Sonnet) against `design-review.md` G1-A1..A5. All files are NEW and READ-ONLY for the workers; no existing test, production file or doc was touched.
`cargo test` was run with `--jobs 2` (CARGO_BUILD_JOBS=2). `ui/` tests could NOT be run headless: they are **unverified** until Opus runs `pnpm vitest run <file>` (G1 OQ-7).
"compile-red" = fails only because the new API does not exist yet (`E0432 unresolved import`); rustc stops at that error wave, so the assertions behind it were checked by reading only
(a scratch compile was not possible in the headless session) — the H4-1 worker sees them execute for the first time when the API lands; a type error in them is a planner bug to report, not to fix by editing.

### Rust (slice H4-1; API shapes the worker must match)

| File | Finding | Red result |
|---|---|---|
| `crates/k8x-core/tests/h4_pass2_guard.rs` (7 source lints, comments stripped) | H4-5 hint wired in `helm_preflight`; H4-6 `run_capped_mutation(` used for mutations, `run_capped(` kept for reads; H4-7 `creation_flags` behind `#[cfg(windows)]` per `Command::new`; H4-8 `helm_program` calls `cached_program(`; H4-10 (x3) every `scrub_env(` chunk in `k8x-app/src/helm.rs` is followed by `pin_default_kubeconfig(` and precedes `kubeconfig_is_absolute(`, uses `default_kubeconfig_path(`, helper lives in `k8x-helm/src/env.rs`, `scrub_env` stays pure | **verified red**: `cargo test -p k8x-core --test h4_pass2_guard` = 0 passed / 7 failed, each on its intended assertion (not a setup error) |
| `crates/k8x-helm/tests/helm_env_h4.rs` (12 tests) | H4-10 / G1-A1 `pub fn pin_default_kubeconfig(env: &mut Vec<(OsString, OsString)>, default: Option<PathBuf>)` re-exported from `k8x_helm`: absent -> injected; empty (also several, mixed-case) -> injected, no empty entry left; present non-empty (any case) -> unchanged; one non-empty among empties -> unchanged; `None` -> unchanged; relative default -> unchanged; other entries and `HELM_NO_PLUGINS=1` survive; idempotent; injected value absolute; `scrub_env` alone adds no `KUBECONFIG` | **compile-red** (`cargo test -p k8x-helm --test helm_env_h4`) |
| `crates/k8x-helm/tests/helm_runner_h4.rs` (8 tests) | H4-6 / G1-A3 `pub fn run_capped_mutation(program, args, env, limits, cancel) -> Result<RawOutput, HelmError>` re-exported from `k8x_helm`: exit 0 + abandoned reader -> `Ok{exit_ok:true, stdout:[], stderr_head:[]}`; exit 3 + abandoned reader -> `Ok{exit_ok:false}`; characterization that `run_capped` still returns `Err(Io)` there (reads unchanged); the mutation fn keeps data on a normal run and keeps `Timeout`, `Cancelled`, `TooLarge`, `Spawn`. The orphan is a grandchild of this test binary that holds the inherited pipes for 10 s (it exits by itself) | **compile-red** (unresolved `run_capped_mutation`) |
| `crates/k8x-helm/tests/helm_program_h4.rs` (7 tests) | H4-5 `pub const HELM_KUBECONFIG_RELATIVE_HINT: &str = "KUBECONFIG must list absolute paths — fix the variable and retry"` (exact text pinned, differs from `hint(Failed)`); H4-8 `pub fn cached_program(cache: &mut Option<PathBuf>, is_file: impl Fn(&Path) -> bool) -> Option<PathBuf>`: empty cache -> `None` and `is_file` not called; hit + file present -> `Some`, cache kept; hit + file gone -> `None` AND cache dropped | **compile-red** (unresolved `HELM_KUBECONFIG_RELATIVE_HINT`, `cached_program`) |

Confirmed on the three `k8x-helm` files: `cargo test -p k8x-helm --test helm_runner_h4 --test helm_program_h4` stops with `E0432` on exactly the missing exports named above (`helm_env_h4` was not reached in that run; same cause).
H4-7 has no behavioural test (a console window cannot be observed headless); its guard is the source lint above. H4-6's wiring in `k8x-app` is the lint above; the process-level behaviour is `helm_runner_h4.rs`.
Worker notes: add `pin_default_kubeconfig`, `run_capped_mutation`, `cached_program` and `HELM_KUBECONFIG_RELATIVE_HINT` to the `pub use` lines of `crates/k8x-helm/src/lib.rs` (already in the allowed list). Existing `helm_runner.rs`, `helm_env.rs` stay untouched and green.

### UI (slice H4-2) — all **unverified** (not runnable headless); Opus runs them before H4-2 is queued

| File | Finding | Expected result before the fix |
|---|---|---|
| `ui/src/lib/ipcErrorCopy.test.ts` (design section 3 table with G1-A2) | H4-13 `ipcErrorCopy(err, scope)`: k8s by `code` only (401/403, 404, 408/504, 429, >=500, else "Request failed."), NO hint appended, `kind` copy for invalid (per scope) / notFound / auth / cancelled, config + unknown shapes -> "Request failed." (helm: "Helm request failed."), never reads `.message`/`.path` (throwing Proxy + throwing `Error.message` getter), pure | red: the module `./ipcErrorCopy` does not exist (whole file fails to load) |
| `ui/src/components/inspector/InspectorHistory.h4.test.tsx` | H4-14 | 5 source-lint tests (2 of them pass trivially-shaped checks on `copyQuery`'s presence) — the `useRef(true)`, unmount-clear and both callback-guard lints are red; 3 behavioural tests green today and must stay green. React 19 emits no unmount warning, so a runtime red is impossible |
| `ui/src/components/metrics/HistoryChart.h4.test.tsx` | H4-15, H4-16 | H4-15: 3 red (10/9/12/30 series -> 8 in chart AND legend, order kept), 1 green sanity (0/1/3/8 series untouched); H4-16: 2 red (out-of-range `start`/`end` -> no "Invalid Date", >=3 "—" ticks), 1 green (normal range) |
| `ui/src/lib/helm/useReleaseDetail.h4.test.tsx` | H4-18 | test-only, expected GREEN against the current hook (3 tests: revision change, release change, repeated key changes mid-flight never overlap reads, max in flight = 1, stale result dropped) |

The 5 OQ-5 pinned tests (`useBatch`, `useTopology`, `ApplyDocuments` x2, `TopologyPanel`) are Opus's `[integrity-ack]` commit 39be7bd, not part of this pass.
