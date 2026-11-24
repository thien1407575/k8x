# CS-35 G2 whole-change review (Opus)

Round 1: `k8x-wt/logs/g2-review-cs35.md` — CHANGES_REQUESTED (HIGH 2, MED 3, LOW 3, NIT 1), Reviewed-Commit c2fc8db.
Fix round 1 (Sonnet, one round per DECISIONS #46): b8927d1, e44f4b1, e923069.

## Verdict: APPROVE

- H1 resolved: App.tsx builds `tableSettingsOf(settings.values)` and one `BulkConfig` per pinned cluster
  (per-cluster `createRowAccess`, ops = existing `prepareMutation`/`executeMutation`, threshold, hiddenRows) and passes it with
  `sortCycle` to ResourceTable, NodesUsageTable and PodsUsageTable. Bulk runs through the already-reviewed BulkConfirmDialog
  and sequential single-object path; no new IPC, no backend change. App-level test `App.tableWiring.test.tsx` (5 tests).
- H2 resolved by wiring plus ruling: RowMenuButton mounted per row (RBAC-disabled items with reason, `table.rowMenuHover`),
  actions dispatch the same registered `resource.*` commands (same prepare -> confirm -> execute dialog); cluster-scoped delete
  uses `openMutation`. Events Warning tone + default sort, Node bars, Job/CronJob default columns wired.
  ListFrame adoption and the Pods Warning column are deferred to CS-35c (tasks.md R-G2-35-1/2).
- MED/LOW/NIT -> CS-H2 (tasks.md "G2 rulings").
- No existing test edited in the fix round. tsc + eslint clean (worker); full vitest re-run on the merged tree is the merge gate.

Reviewed-Commit: e923069
