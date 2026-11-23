# cs-h2-hardening — Tasks

> Routing: **all three slices are Zone A** → **Claude Opus** writes, **Claude Fable 5.2** `security-reviewer` before
> merge (DECISIONS #41); branch `ai/cc/cs-h2-hardening` (carries the red tests). One commit per slice; order
> H2-1, H2-2, H2-3 (independent, any order is safe). Frozen values in `design.md` are FINAL. The planner test file
> `crates/k8x-core/tests/hardening_h2.rs` is READ-ONLY. No new dependencies or Actions. Escalate after 2 CI failures.
> Design gate: no `feature.md`/`ui-ux.md` needed (config/CI only, no user-visible change).

## Slice H2-0 (Zone B path, planner — DONE in this commit)
- `crates/k8x-core/tests/hardening_h2.rs` (new; red: `csp_locks_*`, `csp_keeps_*`, `guard_workflow_runs_*`,
  `guard_workflow_stays_unprivileged`, `clippy_gate_is_in_ci_and_in_just_check`; green guards:
  `clippy_gate_keeps_the_all_targets_warning_gate`, `no_production_unwrap_expect_in_src`)
- `openspec/changes/cs-h2-hardening/**`

## Slice H2-1 — clippy gate (Zone A, Opus, est 30 min)
Allowed files:
- `justfile` (`check` recipe: one line after the existing clippy line)
- `.github/workflows/ci.yml` (one `run:` line after the existing clippy step)
- `docs/agent/02-conventions.md` (one line: the rule is enforced by this gate, name the command)

Verify:
- `CARGO_BUILD_JOBS=2 cargo clippy --workspace --lib --bins --locked -- -D clippy::unwrap_used -D clippy::expect_used` (green, no code change)
- `cargo nextest run -p k8x-core --test hardening_h2 clippy_gate`
- mutation: add a temporary `.unwrap()` in a `src` fn, confirm clippy fails, revert (EVD-H2-1)

Contingency: if the gate flags real production hits (census says 0, but target-specific `cfg` code may differ), do
NOT `#[allow]` them. Split by crate into Zone B/C fix slices (20-60 min each, cheap model) returning `Result`; files
under `k8x-config`, `k8x-store`, `k8x-kube/src/{auth,kubeconfig,client.rs}` stay Zone A (Opus).

## Slice H2-2 — guard.yml from base ref (Zone A, Opus, est 45 min)
Allowed files:
- `.github/workflows/guard.yml`

Verify:
- `cargo nextest run -p k8x-core --test hardening_h2 guard_workflow`
- `cargo nextest run -p k8x-core --test guard_scripts` (read-only, must stay green)
- local simulation (EVD-H2-2): in a scratch clone edit `scripts/ci/zone-guard.sh` to `exit 0` on a branch that also
  touches a Zone A file, run `ZONES_FILE=<base>/zones.toml bash <base>/scripts/ci/zone-guard.sh origin/main <branch>`
  from the PR tree, show exit 1.

Constraints: same pinned `actions/checkout` SHA; all `github.*` values reach scripts via `env:` only.
Maintainer follow-up (not repo code): ruleset/CODEOWNERS review on `.github/**` (Q1).

## Slice H2-3 — CSP (Zone A, Opus, est 45 min)
Allowed files:
- `crates/k8x-app/tauri.conf.json` (`app.security.csp` only)
- `crates/k8x-core/tests/packaging.rs` (`FROZEN_CSP` constant + doc comment only; PR needs label `integrity-ack`)
- `docs/agent/03-security.md` (CSP line)

Read first: the three `<form onSubmit>` handlers (`ui/src/components/portForward/PortForwardDialog.tsx`,
`ui/src/components/portForward/ServicePortPopover.tsx`, `ui/src/components/terminal/PodExecPicker.tsx`) must call
`preventDefault`. If one does not, STOP and report a Zone C fix; do not weaken `form-action`.

Verify:
- `cargo nextest run -p k8x-core --test hardening_h2 csp`
- `cargo nextest run -p k8x-core --test packaging`
- `just check && just ui-check && BASE_REF=ai/cc/p1-integration just guard`
- dev run opening the port-forward and exec dialogs with the console open: no CSP violation (EVD-H2-3 note)

## Slice H2-4 — unwrap fix-ups: NOT NEEDED
Census, non-test code: k8x-acp 0, k8x-agent 0, k8x-app 0, k8x-cli 0, k8x-config 0, k8x-core 0, k8x-helm 0,
k8x-kube 0, k8x-mcp 0, k8x-metrics 0, k8x-registry 0, k8x-store 0, k8x-term 0. Hits exist only in `#[cfg(test)]`
modules (agent 1, cli 6, config 9, core 4, kube 8 = 28; plus `tests/` dirs: config 80, core 284, kube 771,
term 130), all out of the gate's scope.

## Constraints (all slices)
- Only the files listed; `zones.toml`, `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts` untouched.
- No `unwrap`/`expect`/`panic!`, no `unsafe`; no logging of secrets.
- Do not edit `hardening_h2.rs`; if a frozen string must change, escalate to the planner.

## Definition of Done
- [ ] `cargo nextest run -p k8x-core --test hardening_h2` all green (7 tests)
- [ ] `just check` and `just guard` green; `packaging` and `guard_scripts` tests green
- [ ] Fable security review per slice recorded as `security-review-h2-<n>.md`, verdict APPROVE
- [ ] PR from template: AI disclosure + Zone A + `integrity-ack` (H2-3) + evidence EVD-H2-1..3
- [ ] Maintainer told about Q1 (ruleset) and Q2 (no workspace lints)
