# CS-37 G2 review (whole change)

Reviewed-Commit: 06dbff0
Date: 2026-11-24 (headless ops tick, Opus; UI conformance review by Sonnet reviewer)
Verdict: **APPROVE**

## Scope
- Rust 37-1 (Zone A): security review APPROVED (Fable, 83a5d35).
- Rust 37-2 (Zone B): review-37-2 APPROVE after fix round (31e4c76).
- UI 37-3a + 37-3b (Zone C): `git diff ecbb309..06dbff0 -- ui` (34 files, ~1.1k prod lines) reviewed here.
- Pipeline 37-3b-r2: PASS (worker exit=0, verifier exit=0, 13:46).

## Results
- All write surfaces in tasks.md 37-3a/37-3b are gated (aria-disabled + SAFE_REASON + Settings link). The gate source is the window's own pinned context (`windowSafe`). OQ-A9 bulk bar was skipped by ruling and is tracked as a follow-up.
- Test integrity OK: only 2 ids added to the pinned agent-forbidden lists, per ruling.
- App.tsx stays within R-37-3b-1 (prop threading) plus the 37-3a scope.
- No BLOCKER/HIGH. The backend guard is the enforcement; the UI gate is defense in depth.

## Follow-ups -> CS-H2 (non-blocking)
- MED: command/palette/shortcut handlers (newTerminal, resource.delete/scale/restart/cordon/uncordon/drain, yaml.applyDocuments, helm rollback/uninstall, editYaml) are not safe-gated. The backend refuses, but the UI gives no explanation at entry, and newTerminal leaves an empty tab.
- MED: safe list `null` after a failed first `safe_cluster_list` -> UI fails open (buttons enabled). Should treat it as safe or retry.
- LOW: `toggleWindowSafe` swallows the `safeClusterSet` error. Surface it via windowError.
- LOW: TerminalView safe notice is shown for any exited terminal on a safe cluster. It should be keyed on the close reason.
- LOW: duplicated SafeCluster narrowing (TerminalView vs ipcErrorCopy). Extract one helper.
- LOW: `safeContexts={new Set(...)}` rebuilt every render. Wrap it in useMemo.
- NIT: hard-coded DOM ids (`*-safe-reason`) should use useId. Move SAFE_DISABLED_CLASS/SafeReason to a neutral module.

## Merge rulings (merge-cs37 into ai/cc/p1-integration, 2026-11-25, Opus)

- **R-M-37-1** — CS-35 RowMenu/BulkBar mutation entries are not safe-gated in the UI after the merge. The backend guard still refuses them on a safe cluster (fail-closed), so this is a UI-consistency gap, not a bypass. Deferred to CS-H2.
- **R-M-37-2** — CS-34 added two read-only commands in parallel with CS-37 (`resource_pod_environment`, `resource_service_endpoints`). `safe_cluster_command_partition_is_exact` requires every command to be classified; both are reads, so they go to `NOT_GUARDED`. No acceptance assertion was loosened.
- DECISIONS: the safe cluster entry is renumbered **#55** (#54 was already taken by the OpenCode decision); all references were updated.
- The CS-34 per-container Shell button in the Inspector is now safe-gated (aria-disabled + nudge), the same as the header Shell.
