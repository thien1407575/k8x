# cs-31-layout — Feature description

- Surfaces: UI (commands also reachable from the palette and the `:` bar; no CLI-headless, no deep link)
- Depends on: CS-18a (zoned tab shell), CS-23 (window per cluster, `WindowManager`), CS-16a (command registry), CS-07 (settings dir)
- Source of truth: proposal.md, design.md (frozen interfaces), tests: `crates/k8x-core/tests/layout_contract.rs`, `crates/k8x-core/tests/layout_seeds.rs` (31-1); 31-2/31-3 tests are added after G1 / the mockup gate (tasks.md)

## 1. Goal
The user can arrange the workbench — split the main area, pop a data tab into its own window and bring it back — and the arrangement of pinned tabs comes back after restarting k8x, per cluster. A broken or hostile `layout.json` never stops the app.

## 2. Users & entry points
- Who: cluster operator / developer using the desktop app.
- Entry points: tab context menu (Pop out · Split right/down · Move to group · Re-dock); palette + `:` bar (`workbench.popOut`, `workbench.redock`, `workbench.splitRight`, `workbench.splitDown`, `workbench.unsplit`, `workbench.reloadLayout`, `workbench.resetLayout`); no default keybindings (bindable in `keybindings.json`). Not available to agents (`agentAllowed:false`), no deep link.

## 3. Behaviour (numbered, testable)
B1. Given a window bound to cluster `prod-eu` with a pinned Pods tab in main, when the app restarts and a window binds to `prod-eu`, then that tab is restored in main. → test: `serialize_then_parse_is_lossless`, 31-3 `App.layout.test.tsx`
B2. Given a pinned tab in the right zone (Inspector), when the app restarts, then it is not restored; a right-zone entry in a hand-edited file is ignored. → `only_pinned_tabs_outside_the_right_zone_persist`, `right_zone_tabs_in_a_hand_edited_file_are_dropped`
B3. Given unpinned tabs, then they are never written. → `only_pinned_tabs_outside_the_right_zone_persist`
B3a. Given a file entry with missing visibility or tabs, then zones are visible and tabs empty; a layout value that is not an object is dropped. → `missing_or_invalid_fields_default_like_the_ts_side`
B4. Given `layout.json` larger than the cap, not JSON, or the wrong shape, when it loads, then the default layout is used, the user sees a message, and the app works. → `oversize_file_…`, `garbage_and_wrong_shapes_…`, `deeply_nested_input_…`
B5. Given a file with some invalid tabs (unknown kind/zone, over-long strings, over the per-zone or key caps), when it loads, then only those entries are dropped and the rest is used. → `unknown_kind_zone_…`, `per_zone_tab_cap_…`, `layout_key_cap_…`
B6. Given a file with a newer `version`, when it loads, then the default layout is used and the file is never overwritten. → `newer_version_…`, `layout_state`: `a_newer_version_load_makes_…`
B7. Given the saved file, then it contains only `kind`, `namespace`, `target`, `zone`, `group`, split and visibility (no routes, filters, selections, session ids, cluster data). → `serialized_file_holds_only_whitelisted_fields`
B8. Given two windows on the same cluster, or a pop-out, when a non-owner window changes its tabs, then `layout.json` is not changed by it; the owner is the lowest-numbered non-pop-out window and moves on when it closes. → `layout_state`: `owner_is_the_lowest_numeric_…`, `save_decision_checks_…`, `a_popout_never_saves_…`
B9. Given a window with no cluster, then nothing is saved for it. → `layout_state`: `save_decision_checks_…` (`Unbound`)
B10. Given a data tab (Pods, Resources, YAML, Diff, Topology, …), when the user chooses Pop out, then a compact window bound to the same cluster opens with that tab and the cluster banner, and the tab leaves the source window. → 31-2 `plan_popout_…`, 31-3 `App.layout.test.tsx`
B11. Given a Logs or Terminal tab, then Pop out is disabled with "Live sessions cannot move between windows yet". → `data_kinds_validate_and_session_kinds_cannot_move`, 31-3
B12. Given a pop-out window, when the user chooses Re-dock, then the tab appears in the owner window of that cluster and the pop-out closes; if no owner window exists, an error is shown and the pop-out stays. → `a_seed_is_one_shot_…`, 31-2 `redock_targets_owner_…`
B13. Given the main area, when the user chooses Split right/down, then two groups appear with a draggable divider (20–80 %); Unsplit merges group 2 after group 1. → 31-3 `shellStore.split.test.ts`, `MainSplit.test.tsx`
B14. Given a split, then group and ratio are restored with the pinned tabs; without a split all tabs are in group 1. → `split_ratio_is_clamped_…`, `groups_without_a_split_collapse_…`
B15. Given `workbench.reloadLayout`, when the file is valid, then the layout is re-applied; when invalid, the current layout stays and the message is shown. → `layout_state`: `a_defaulted_load_keeps_the_last_good_doc_…`
B16. Given `workbench.resetLayout`, then this cluster's saved layout is removed and the default is applied (confirmation required). → 31-2/31-3
B17. Given an agent source, then every layout command returns `agentForbidden`. → 31-3 `commands/layout.test.ts`
B18. Given an invalid key (empty, control characters, > 253 chars) or too many keys, then it is rejected without touching the stored layouts. → `layout_keys_are_cluster_contexts_…`, `update_layout_rejects_…`

## 4. Flows
Start: window binds to cluster → `layout_get` (file read once, validated) → UI restores pinned tabs/split → user edits tabs → after 500 ms of quiet the owner window saves.
Pop out: tab menu → Pop out → Rust validates, allocates a `cw-<n>` window bound to the same cluster, parks the seed → new window starts, takes the seed once, opens the tab.
Re-dock: pop-out → Re-dock → Rust parks the seed for the owner window, notifies it, closes the pop-out → owner takes the seed and opens the tab.
Alternative: window cap reached → static error "Too many windows are open - close one and try again" (no window created). Seed never taken (window crashed) → slot freed on window destroy.

## 5. States & data
| State | Trigger | What user sees | Error |
|---|---|---|---|
| default | no file / unbound window | default layout | — |
| restored | valid file | pinned tabs in place | — |
| partially restored | some entries dropped | restored layout + info toast "N layout entries were ignored" | — |
| defaulted | invalid / oversize file | default layout + toast with Reload / Reset | static |
| read-only | newer version | default layout + toast "layout.json was written by a newer k8x - changes are not saved" | static |
| saving failed | write error | toast "Could not save the layout - it will be re-tried on the next change" | static |
| pop-out open | Pop out | compact window | — |

## 6. Errors & messages (exact text; never echo file content, paths or ids)
- Defaulted: "The layout file could not be read, so the default layout is shown. Fix or delete layout.json, then run Reload layout."
- Newer version: "layout.json was written by a newer version of k8x. The default layout is shown and your changes will not be saved."
- Partially restored: "{n} layout entries were ignored because they were not valid."
- Save failed: "Could not save the layout. It will be tried again after your next change."
- Pop out disabled (session tab): "Live sessions cannot move between windows yet."
- Pop out refused (window cap): "Too many windows are open. Close one and try again."
- Re-dock without owner: "No window for this cluster is open to dock into. Open the cluster in a window first."
- Pop out in unbound window: "Connect to a cluster before popping out a tab."

## 7. Security & privacy notes
`layout.json` is untrusted on load (design §2.2, T1–T3). Only tab coordinates the user created are stored (T4). The destination cluster of a pop-out is the source window's binding, never client-supplied (T6). Layout restore never starts a session (T5). All layout commands are agent-forbidden, with no deep link (T12/T13).

## 8. Out of scope
Drag-and-drop of tabs; `left` zone; pop-out of live sessions; restoring pop-outs after restart; fleet windows; file watcher; per-cluster templates; N-way split grids; any new capability or window label; agent access.

## 9. Spec conflicts / open questions
None between proposal/design/tests and the grounding docs after the second pass (the pin rule was corrected from kind-based to zone-based against CS-26 R-26-6; command IDs aligned with `ui-shell` §6). Decisions for Opus are listed in tasks.md "Open questions (planner)" (16 items, each with a recommendation).
