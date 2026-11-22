# CS-H5 G2 review (whole change, Zone B)

- Reviewer: security-reviewer subagent (Sonnet), headless ops tick 2026-11-22
- Diff: f5d9efa..4417e93 (code commit 4417e93)
- Verdict: **APPROVE** (0 BLOCKER / HIGH / MED / LOW)

## G1 binding conditions
- G1-A1 met: `Store.floor` lives under the same mutex; `forget_window` drops tickets, removes the epoch entry and raises the floor in one critical section (`saturating_add`, no unwrap).
- G1-A2 met: `close_window` bumps from `or_insert(floor)` in the same critical section; H4-3 guard intact.
- G1-A3 met: `forget_window_helm` is called only from the `Destroyed` branch of `release_window` (window.rs); reload keeps the epoch entry.
- G1-A4 met: `pin_default_kubeconfig` and `kubeconfig_is_absolute` both classify with `std::env::split_paths`; KUBECONFIG value never logged; separator-only value no longer fails open.
- G1-A5 met: no IPC/specta surface change; bindings.ts unchanged.

## Other checks
- No env-scrub change; only new log is a ticket count. No unwrap/expect/panic/unsafe, no new deps.
- Test integrity: red tests from e205249/4b25d57 unchanged.

## NITs (accepted, no action)
- NIT-1 session.rs `forget_window`: store-wide floor revokes in-flight prepares in other windows once (fail-closed, OQ-3).
- NIT-2 helm.rs `kubeconfig_is_absolute`: empty value relies on caller pinning first (documented).
- NIT-3 helm.rs: in-place binary replacement not detected (documented, OQ-3).
