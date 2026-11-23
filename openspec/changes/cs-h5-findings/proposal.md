# cs-h5-findings — close the CS-H4 G2 backlog

## Why

CS-H4's whole-change review (`openspec/changes/cs-h4-findings/g2-review.md`, APPROVE-WITH-NITS, merged a7e3773) deferred four non-blocking
findings to CS-H5: LOW-1, LOW-2, NIT-3, NIT-4. DECISIONS #46 caps review at one fix round, so they were recorded, not fixed.
Each was re-checked against the code on this branch (based on `p1-integration` f5d9efa, incl. the CS-H4 merge): all four are **present**.

## What changes

| Id | Finding | Fix | Behaviour change |
|---|---|---|---|
| H5-1 | LOW-1: `Store.epochs` (`k8x-helm/src/session.rs`) gets one entry per window label via `close_window`, never removed | new `HelmSession::forget_window`, called when a window is **destroyed** (not on reload) | none visible; memory bounded |
| H5-2 | LOW-2: `KUBECONFIG=";"` (separators only) is neither pinned nor refused; helm falls back to its own home default (H4-10 gap) | `pin_default_kubeconfig` treats "no non-empty entry" as unset; `kubeconfig_is_absolute` refuses such a value | a separator-only `KUBECONFIG` now gets the pinned default, or is refused when no default exists |
| H5-3 | NIT-3: `cached_program` doc and `helm.rs:884` say "removed or replaced" is re-checked; only `is_file` is | comment fix (see design OQ-1) | none |
| H5-4 | NIT-4: `helm_preflight` and `run_helm` both scrub/pin/check `KUBECONFIG` | comment `run_helm`'s check as a backstop | none |

One slice, Zone B, rust lane. **No Zone A file** is needed (checked against `zones.toml`: `k8x-helm/*` and `k8x-app/src/*` are Zone B).

## Out of scope

- A mtime/len comparison for the cached helm binary (OQ-1 recommends the comment fix only).
- Merging the preflight and `run_helm` checks (NIT-4 asks for a comment, not a refactor).
- `docs/vi/*`, `docs/agent/*`, `zones.toml`, `.github/*`, `ui/src/lib/bindings.ts`, any UI file. No wire/specta type changes.
