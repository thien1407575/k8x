# cs-h4-findings — G1 design review

VERDICT: APPROVED
Reviewed-Commit: d72d5c3 (last design-doc commit = ui-ux.md, Opus-written, copy-only; design re-reviewed at 9477a7e; Opus self-approval per DECISIONS #52, 2026-11-22)
Security-Design-Review: not required at G1 (no Zone A file; Zone B items get `security-reviewer` at G2 on the whole-change diff)

Opus checked the finding register against the code on `ai/cc/cs-h4-findings` (spot checks: `multidoc.rs` default-ns fallback, `helm.rs` consume order,
`kubeconfig/overlay.rs::default_kubeconfig_path`, `terminal.rs` precedent, `k8x-kube/src/error.rs::map_kube_error`, the 5 pinned UI tests).
The amendments below are BINDING and override `design.md` / `tasks.md` where they conflict.

## Answers to the planner's open questions

- **OQ-1 (H4-10) -> (a) fix, Zone B, no Zone A slice.** See G1-A1. R6 is withdrawn.
- **OQ-2 (H4-12)** accepted: CS-32 LOW-1 is closed by the green Rust pin `prometheus_hint_pin.rs`; UI unchanged.
- **OQ-3 (H4-5)** accepted: static hint string on the existing `Failed`, no new `HelmUnavailableReason` variant, no `bindings.ts` change.
- **OQ-4 (H4-9)** accepted: keep the dead `!value.is_object()` branch with a defence-in-depth comment.
- **OQ-5 (H4-13 pinned tests)** accepted. Opus verified that each of the 5 tests rejects with a kind outside `IpcError` (`invalidArgument` x3, `forbidden` x2),
  so the new copy is the generic fallback "Request failed." in all five. The edits are made by Opus in a separate `[integrity-ack]` commit (IA-H4-1) BEFORE
  any worker runs; the worker never edits them. These 5 tests are then red until H4-13 lands (they are part of slice H4-2's red set).
- **OQ-6 (R7)** accepted as a PROPOSED residual; needs maintainer acceptance before merge (reported to the maintainer 2026-11-22).
- **OQ-7** UI reds and the H4-5..H4-8 / H4-10 Rust reds are written by a pass-2 planner (`plan-csh4-red2`). `cs-h4/ui/node_modules` exists (junction), but the
  headless planner cannot run vitest: Opus verifies the UI reds before slice H4-2 is queued.
- **OQ-8** accepted: H4-17 (`api.ts` import move) is the last commit of H4-2, alone.
- **H4-11 -> R8** accepted as a PROPOSED residual; needs maintainer acceptance before merge. `tasks.md` "H4-11" in the H4-1 worker list is void (not implemented).

## Binding amendments

- **G1-A1 (H4-10, OQ-1 (a)).** Add a pure helper in `k8x-helm` (e.g. `env.rs`: `pin_default_kubeconfig(env: &mut Vec<(OsString, OsString)>, default: Option<PathBuf>)`),
  applied AFTER `scrub_env` (not inside it, so `helm_env.rs` pins stay valid). It injects `KUBECONFIG=<default>` only when the scrubbed env has no
  `KUBECONFIG` entry or every entry is empty, and only when `default` is `Some` and absolute; otherwise the env is unchanged. `k8x-app/src/helm.rs` calls it
  with `k8x_kube::kubeconfig::overlay::default_kubeconfig_path()` (same resolution k8x uses; precedent `terminal.rs:94`) for reads AND mutations, before
  `kubeconfig_is_absolute`; it spawns nothing, so it belongs to the H4-4 preflight path too. Unconditional (not `cfg(windows)`) so CI exercises it.
  No Zone A file is edited. Tests (pass-2 planner, `k8x-helm/tests/helm_env_h4.rs`): absent -> injected; empty value -> injected; present non-empty ->
  unchanged; `None` default -> unchanged; relative default -> unchanged.
- **G1-A2 (H4-13 copy).** `ipcErrorCopy` does NOT append `hint` for `{kind:"k8s"}`. `map_kube_error` hints are static templates but interpolate `verb`/`gvr`/
  namespace, and `gvr` can come from server discovery (CRD plurals); keep the UI copy fully static (the code-based lines of design section 3 only).
  `reason` was already not rendered. Rationale recorded for G2.
- **G1-A3 (H4-6).** The mutation-only opt-in must be a NEW function (e.g. `run_capped_mutation`); `run_capped` and all read callers stay byte-for-byte
  behaviour-compatible (`helm_runner.rs` stays green unchanged).
- **G1-A4 (scope of slice H4-1).** H4-1 runs only after `plan-csh4-red2` and covers H4-1..H4-10 (H4-5..H4-8, H4-10 against the pass-2 reds); H4-11 is not
  implemented. Allowed files gain `crates/k8x-helm/src/env.rs` (G1-A1 helper) and the pass-2 test files as READ-ONLY.
- **G1-A5 (writers).** One writer per worktree: IA-H4-1 (Opus) -> `plan-csh4-red2` -> rust `H4-1` -> ui `H4-2`, strictly sequential.

## Residuals

R7 (chip overlap, OQ-6) and R8 (H4-11 string-coupled reasons) are PROPOSED; the cs-h4 merge is blocked until the maintainer accepts or rejects each.
R6 withdrawn (fixed by G1-A1). Earlier R1-R5 unchanged.
- **R7 and R8 accepted by the maintainer 2026-11-22** ("approve r7 và r8"); no residual blocks the cs-h4 merge.
