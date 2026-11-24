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

## Merge ruling R-M-35-1 (2026-11-24, Opus spec owner)

`cs35_table_settings::cs35_keys_parse_and_are_appended_after_the_existing_nine`
asserted 13 keys / tail at index 9, written before CS-34-2 added 7 `inspector.*`
keys on the integration branch. After merge 737504f the set is 20 keys. The test is
updated to 20 / tail at index 16 — same precedent as `settings.rs`
`cs26b_key_set_grows_to_eight_with_pins_defaulting_true`. The intent (the four
`table.*` keys are appended last, in order, exact-match parse) is not loosened.

The same merge also broke two `settings.rs` tests:
- `cs34_keys_are_appended_in_order_with_design_defaults`: the tail from index 9 now holds 7 `inspector.*` + 4 `table.*` keys; the test takes only the 7 CS-34 keys (R-M-35-1).
- `invalid_values_fall_back_to_defaults_with_a_warning` (R-M-35-2): with 20 invalid keys the snapshot hits the frozen CS-07 cap `MAX_SETTINGS_WARNINGS = 16` (extras dropped, per cs-07 design.md). Production code and the cap are unchanged. The test now expects the first 16 warnings in canonical order. Per-key `table.*` invalid-value warnings stay pinned by `cs35_invalid_file_values_fall_back_to_the_default_with_a_warning_and_never_echo`.

Note: the cap is now below the number of keys, so a file with every key invalid shows 16 warnings. A follow-up for CS-H2 asks the maintainer whether to raise the cap.
