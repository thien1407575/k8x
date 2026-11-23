# CS-35 — UI/UX: Resource list (all kinds)

Status: DESIGN. Order follows ui-quality §2.9: token plan (§1), wireframes (§2-§8), consistency review and self-critique (§11). Companions: `feature.md`, `mockup.html`, `current-state.md` (P1..P19). Freelens is a pattern source only (research §9: Adopt / Adapt / Avoid); no name, icon, text or code is copied. Inspector design: CS-34 (`cs-34-inspector-ux`); the list and inspector share tokens and copy.

## 1. Token plan (no new token)

| Role | Token | Notes |
|---|---|---|
| App / list surface | `--bg` (dark #0d1015, light #fff) | table body |
| Header row, toolbar, bulk bar | `--bg2` / `--panel` | bulk bar uses `--panel2` + `--accent` left rule so it reads as a mode, not a new colour |
| Row hover | `--panel` | focus row: `--panel2` |
| Checked row | `--accent` at 12% over row bg (`color-mix`) | selection = accent (item 2); check box uses `--accent`, glyph `--onaccent` |
| Borders | `--border`, strong `--border2` | row separators `--border` |
| Text | `--fg`; secondary and column heads `--muted`; hints `--faint` | |
| Status tones | `--ok`, `--warn`, `--err`, `--info`, neutral `--muted` | always icon + text + colour (P1) |
| Focus ring | 2px `--accent` outline, offset -2px on cells, 2px on controls | `:focus-visible` only |
| Type | `--text-sm` 13px body, `--text-xs` 11.6px heads/chips/hints, `--text-2xs` 10.3px badges | mono (names, IDs, IP, numbers) via existing `--mono` |
| Density | compact 30px row (DECISIONS #9, existing), comfortable 36px | `table.density` exists |
| Motion | 150ms opacity for hover/menu; 200ms bar swap; reduced motion keeps the state change (swap without fade) | item 7 |

Open token question: none. Tone backgrounds (badge fills) use `color-mix(in srgb, var(--ok) 14%, transparent)`, an expression of existing tokens, not a new token.

## 2. List frame (one for every kind)

```
+--------------------------------------------------------------------------------------+
| Pods                          Filtered 12 / 148   [Reset filters]                    |  header: title, count, reset
| [ Namespaces: default x  kube-system x  +2 v ] [Clear]                               |  chips (namespaced kinds only)
| [ search/ kubectl-paste: "name, node, ip, status..."                         ] [Copy]|  filter bar, per-kind placeholder
|                       [Columns v] [Density: Compact v] [Wide] (o) Live  [Refresh]    |  toolbar (one layout)
+--------------------------------------------------------------------------------------+
| [ ]  Name ^        Namespace   Ready   Status        Restarts  Age     [!]       ⋮   |  header row (sortable, aria-sort)
| [ ]  api-7d9f...   default     2/2     (ok) Running  0         3d4h                ⋮   |
| [x]  web-5c...     default     0/1     (err) CrashL..  14      42m      !          ⋮   |
+--------------------------------------------------------------------------------------+
```

- Header: title = kind plural; right of it "N items" or "Filtered x / y" plus "Reset filters" when a filter or namespace subset is active (Freelens count header, adopted). The count is a live region (`aria-live=polite`, debounced 400ms).
- Namespace multi-select (P6): same control on every namespaced kind; chips with x, "Clear"; "All namespaces" when empty. Cluster-scoped kinds show no control and no empty slot. A selection that the user lacks RBAC for shows the 403 state (§8), not an empty list.
- Filter bar (P7): the existing parser for every kind. Placeholder per kind: Pods "Filter by name, node, IP, status, or paste kubectl get pods ..."; Deployments "Filter by name, image, or paste kubectl get deploy ..."; Nodes "Filter by name, role, version ..."; Events "Filter by reason, message, object ..."; Secrets "Filter by name or type ..."; generic "Filter by name or any column ...". Chips show server/local badge as today. Position never drifts: the bar is directly under the header on every kind.
- Toolbar (P11, P19): Columns menu, Density, Wide, live status, Refresh. One layout; items not meaningful for a kind are disabled with a reason, not removed (Wide on a 3-column kind: "All columns are already shown").
- Row: first cell checkbox (only kinds that can be deleted, §7), cells, last cell "⋮" (visible on row hover, focus and focus-within; always visible on touch/coarse pointer). No hover action buttons (OQ-35-4).

## 3. Per-kind default columns

Name is always first (after the checkbox), sticky, min 160px, truncates last. Numeric columns right-aligned tabular mono (item 8). Hidden by default marked (h).

| Kind | Default columns | Optional |
|---|---|---|
| Pods | Name, Namespace, Ready, Status, Restarts, Age, Warning | Node, IP, QoS, CPU, Memory, Containers (brick row with ready count) (h) |
| Deployments | Name, Namespace, Ready, Up-to-date, Available, Age | Images, Strategy, Selector (h) |
| StatefulSets | Name, Namespace, Ready, Age | Service, Images (h) |
| DaemonSets | Name, Namespace, Desired, Ready, Up-to-date, Available, Age | Node selector (h) |
| Jobs | Name, Namespace, Status, Completions, Duration, Age | Images (h) |
| CronJobs | Name, Namespace, Schedule, Suspended, Active, Last schedule, Age | Timezone (h) |
| Nodes | Name, Status, Roles, Version, CPU, Memory, Pods, Taints, Age | OS image, Kernel, Internal IP (h) |
| Events | Type, Reason, Object, Message, Count, Last seen | Namespace, First seen, Source (h) |
| Services | Name, Namespace, Type, Cluster IP, External IP, Ports, Age | Selector (h) |
| ConfigMaps | Name, Namespace, Keys, Age | |
| Secrets | Name, Namespace, Type, Keys, Age | values never (CS-24) |
| PVC / PV | Name, Namespace (PVC), Status, Capacity, Storage class, Age | Volume, Access modes (h) |
| CRD instances | CRD printer columns (priority 0), then Name, Namespace, Age | priority > 0 columns (h) |

Kind extras (S9): Pod Warning column = icon with count of Warning events in the last hour, tooltip lists up to 3 reasons (data from the events read; OQ-35-1); Events involved-object cell is a link that opens the object's inspector in the same window; Events default sort Last seen desc; Node CPU/Memory = bar + percent, or "N/A" with reason "metrics-server not available" (never an empty cell); Containers cell = one small square per container (ok/warn/err) + ready count.

## 4. Status tone mapping (one function, all kinds)

Tone = icon + text + colour. Never colour alone. Text is the raw status word.

| Tone | Icon | Words (examples) |
|---|---|---|
| ok | check circle | Running (ready), Succeeded, Complete, Bound, Active, Ready, Available, Normal (event) |
| warn | triangle | Pending, ContainerCreating, PodInitializing, Init:x/y, Terminating, Suspended, SchedulingDisabled, Progressing, Warning (event), Unknown, Released, Retry |
| err | x circle | Failed, Error, CrashLoopBackOff, ImagePullBackOff, ErrImagePull, CreateContainerError, OOMKilled, Evicted, NotReady, Lost, BackOff, Init:Error, Unschedulable |
| info | info circle | Completed with running jobs, Scaling, Updating, Available (partial rollout) |
| neutral | dot | Unknown CRD text, empty, N/A |

P16 states covered: Terminating (warn), Evicted (err), Init:N/M (warn), Init:Error (err), PodInitializing (warn), CreateContainerError (err), OOMKilled (err). Ready x/y with x < y is warn, 0/y with y > 0 is err (P1: Deployment 0/3 is red, 2/3 amber, 3/3 green); a scaled-to-zero Deployment (0/0) is neutral with text "0/0". Sort by Status uses severity rank (err, warn, info, ok, neutral), then name, so "worst first" is one click (Freelens sorts alphabetically, avoided).

## 5. Sort, columns, age, truncation

- Sort (P3): header cell is a button inside `role=columnheader`; click cycles asc, desc, default order (3 states, OQ-35-2); `aria-sort` on the header; icon in the header; sort is stable, tie-break by namespace/name. Columns without a meaningful order (Containers brick, Warning, Labels) are not sortable and expose no button. A secondary sort key is a non-goal.
- Columns (P4): Columns menu (checkbox list, keyboard operable, "Reset columns"); drag the header edge to resize (also Left/Right on a focused resize handle, 8px steps, Shift 32px); double-click edge = fit; widths and visibility saved per kind in UI state, per cluster-agnostic (not per context). Wide = show all optional columns for this session, not persisted.
- Age (P2): one `formatAge` for all lists, two units maximum: 42s, 14m, 4h12m, 3d4h, 2y40d; hover title gives the ISO timestamp.
- Truncation (P9, item 1): cells `text-overflow: ellipsis`, `title` with full value, text selectable (item 9); the inspector holds the full value. Secret key names appear only in a tooltip; values never.

## 6. Row interactions and keyboard

| Action | Mouse | Keyboard |
|---|---|---|
| Open inspector | click row | Enter on focused row |
| Row menu | click ⋮ | Shift+F10 or Menu key, or `.` |
| Context menu | right-click row | same as row menu |
| Focus next / prev | | Down / Up; Home / End; PageUp / PageDown |
| Filter | click bar | `/` focuses the bar, Esc leaves it |
| Refresh | button | `r` |
| Logs / Shell / Port-forward | menu entry | `l` / `s` / `F` only on kinds where the action exists (P8); disabled-with-reason in the menu otherwise |
| Selection keys | | §7 |

Menu content (RBAC-filtered via SSAR, cached per verb/resource/namespace; disabled with a visible reason such as "You cannot delete pods in kube-system (RBAC)"): Open, Logs (Pods; Deployments: disabled "Choose a pod to read logs", OQ-35-8), Shell (Pods), Port-forward (Pods, Services), Copy name, Copy as kubectl, Restart (workloads), Scale (Deployments, StatefulSets), Cordon / Uncordon (Nodes), Delete (separator before, danger tone text + icon). "Force delete" and "Force finalize" appear only in the single-row menu under a second "Advanced" separator and are never beside Delete without a separator (Freelens avoid); not bulk (OQ-35-11). Menus: arrow keys, type-ahead, Esc returns focus to the row; render in a portal; focus moves to the first enabled item.

Single click behaviour: click opens the inspector and focuses the row; it does not toggle the checkbox. Double-click is not used. Right-click on an unchecked row while others are checked acts on that row only; on a checked row it acts on the whole checked set (the menu title says "3 selected").

## 7. Selection and bulk actions (slice S8, own slice)

### 7.1 Model
- First column: checkbox, 32px, only on kinds that support Delete (all in §3 do; Events and read-only kinds hide it). Header checkbox is tri-state (none, some, all) and selects every row matching the current filter, not rows hidden by it; its label states the scope: "Select all 12 filtered rows".
- Row click = focus + inspector. Checkbox click or Space on the focused row toggles. Shift+click or Shift+Space selects the range from the last toggled row (in the current sort order). Ctrl/Cmd+click toggles one row. Ctrl/Cmd+A selects all filtered rows (when the grid has focus). Esc clears the selection first; a second Esc clears the filter focus/bar as today.
- Checked state is keyed by uid (falls back to kind/ns/name), so it survives sort, resize and live updates. A row that disappears (deleted elsewhere) drops out of the set; a polite live-region note says "web-5c... was deleted and removed from the selection".
- Filter change while rows are checked: rows that become hidden are unchecked and announced ("2 hidden rows unselected"). Alternative (keep + "3 selected (1 hidden)") is rejected because a destructive action on rows the user cannot see is unsafe (OQ-35-9).
- Rows in the Terminating state stay checkable but are excluded from a new Delete (already deleting).

### 7.2 Bulk bar
Appears when 1 or more rows are checked and replaces the toolbar row (same height, no layout shift): 

```
| 5 selected   [ Delete 4 of 5 ]  [ Restart ]  [ Clear ]        1 not allowed: kube-system/coredns (RBAC) |
```

- Always: "N selected", Delete, Clear. Kind actions: Restart for Deployments, StatefulSets, DaemonSets; Cordon / Uncordon for Nodes (OQ-35-13: ship Delete first, kind actions in the same slice if cheap, otherwise follow-up).
- RBAC per item (SSAR): "Delete 4 of 5" with a text line "1 not allowed (reason)" (expandable list); the button acts only on allowed items. If 0 allowed the button is disabled and the reason is visible text, not only a tooltip.
- No bulk Force delete / Force finalize (OQ-35-11).
- Live region announces "5 selected" on change (debounced).

### 7.3 Delete confirm dialog (modal: destructive and multi-object, justified for item 4)
```
+-----------------------------------------------+
| Delete 5 pods?                                |
| Namespaces: default, kube-system              |
| api-7d9f   web-5c..   worker-1   db-0   cache |  <= 5 names, then "and 12 more" (expands)
| 3 of these are owned by a ReplicaSet and will |
| be recreated.                                 |
| [ Cancel ]                         [ Delete 5 ]|
+-----------------------------------------------+
```
- Title names verb, count and kind ("Delete 5 pods?"); body states namespaces; list shows at most 5 names then "and N more" which expands in place (scrollable, max 8 rows visible).
- Warning when owned objects are recreated by a controller (Pods owned by ReplicaSet/StatefulSet/DaemonSet/Job): "N of these are owned by a controller and will be recreated."
- Typed confirmation: for more than 10 items, or when the cluster is tagged prod, the user types the count ("Type 12 to confirm"); the button stays disabled until it matches (OQ-35-10).
- Focus lands on Cancel; Enter does not confirm a destructive action by default (Enter on Cancel closes). Esc cancels. Focus returns to the bar's Delete button, or to the list if the bar is gone.
- Secrets and ConfigMaps can be deleted in bulk; the dialog shows names only, never keys or values.
- Single-row Delete from the menu uses this same dialog with 1 item (no second dialog style).

### 7.4 Execution and result
- Goes through the existing per-object delete command and the existing policy/approval/audit path: one audit entry per object. No batch IPC (OQ-35-12). Sequential (one at a time) so approval prompts and audit order stay deterministic.
- Progress replaces the dialog body: "Deleting 3/12" with a progress bar (`role=progressbar`), current name, and "Cancel remaining" (stops after the current call).
- Result summary: "9 deleted, 1 failed, 2 skipped". Failures list name + reason (from `IpcError.kind` copy, item 10) and a "Retry failed" button; a second Retry only touches the failed ones. Close returns focus to the list.
- Rows turn to the Terminating tone (warn) until the watch drops them; the selection is cleared of deleted rows and keeps failed ones checked so Retry is one more click.
- Zones: UI is Zone C. If a batch IPC command were added it would be Zone B; any change to policy/approval would be Zone A. Recommendation: neither (OQ-35-12).

## 8. States

| State | Content | Notes |
|---|---|---|
| Loading | skeleton: header row + 8 rows with the real column widths; no spinner | item 6 |
| Empty | "No pods in these namespaces." + next step: "Choose other namespaces" or "Create from the terminal (kubectl apply -f ...)" | names the next action; copy 80ch max |
| No match | "No items match this filter." + [Reset filters] | Freelens adopted |
| Forbidden (403) | "You cannot list pods in kube-system." + hint "Ask an admin for the list permission or choose other namespaces." + [Choose namespaces]; no Retry (P18) | mapped to `IpcError.kind` |
| Other error | what broke, why, next step; Retry only when retry can help (timeout, network) | three distinct states, not one "Failed to load" |
| Disconnected | "Cluster unreachable. Showing the last data from 14:02." + [Reconnect] | list stays, dimmed 60% |
| Stale | rows dimmed 80%, status line "Last updated 14:02", live chip "Stale" | |
| Live | chip "Live" with dot; "Reconnecting (2)" with warn tone during backoff (P5) | reduced motion: no dot pulse, text carries state |
| Load more | footer row "Showing 2000 of 5120 - Load more" | existing paging |

## 9. Settings (user preferences; default = recommendation)

| Key (`SettingKey`) | Values | Default | Where |
|---|---|---|---|
| `table.density` (exists) | compact, comfortable | compact | Settings > Tables |
| `table.rowMenuHover` | hover, always | hover | Settings > Tables (OQ-35-4) |
| `table.confirmTypeThreshold` | 5..50 or off | 10 | Settings > Safety (OQ-35-10) |
| `table.hiddenRowsOnFilter` | unselect, keep | unselect | Settings > Tables (OQ-35-9) |
| `table.sortCycle` | three-state, two-state | three-state | Settings > Tables (OQ-35-2) |

`SettingKey` additions are Zone A (`crates/k8x-config/src/settings.rs`, the `ALL` array) with Fable review (slice S7). Column visibility/width and namespace selection are UI state, not settings.

## 10. Open questions (each with a recommendation)

| ID | Question | Recommendation |
|---|---|---|
| OQ-35-1 | Pod Warning column: needs an events read per list. Default on? | On, icon-only 24px; one namespace-scoped events watch shared with the Events list; off by RBAC denial. |
| OQ-35-2 | Sort cycle: 2-state (Freelens) or 3-state? | 3-state (asc, desc, default order); setting `table.sortCycle`. |
| OQ-35-3 | Namespace selection scope: per list, per window, per cluster? | Per window and cluster, shared by all namespaced lists (P6); chips show it everywhere. |
| OQ-35-4 | Row hover action buttons? | None; only the ⋮ menu (hover/focus), setting to make it always visible. |
| OQ-35-5 | Default sort for Pods: name or status severity? | Name asc; severity is one click away. Events: Last seen desc. |
| OQ-35-6 | Age format | Two units max (3d4h); ISO in title. |
| OQ-35-7 | Live data for generic kinds: watch or 10s poll? | Watch where the kind supports it (Zone B), poll fallback with "Live (poll 10s)" label. |
| OQ-35-8 | Logs/Shell on Deployments/Jobs | Disabled-with-reason in the menu; pod picker later. |
| OQ-35-9 | Filter change with checked rows | Unselect hidden rows and announce; setting available. |
| OQ-35-10 | Typed confirmation threshold | More than 10 items or a cluster tagged prod; count typed. |
| OQ-35-11 | Bulk Force delete / Force finalize | Not offered in bulk; single-row Advanced only. |
| OQ-35-12 | Batch delete IPC? | No; reuse the per-object command sequentially (keeps audit per object; no Zone A/B change). |
| OQ-35-13 | Bulk kind actions (Restart, Cordon) in S8? | Delete first; Restart/Cordon in the same slice only if each maps to an existing per-object command (they do). |
| OQ-35-14 | Persist column widths per kind or per context? | Per kind, shared by all contexts. |

## 11. Consistency review and self-critique

### 11.1 Consistency review (against ui-shell and existing components)
Reuses: PodsTable header/sort/column menu/resize (becomes the shared frame), virtualisation, kubectl-paste parser, Settings panel pattern, CS-34 token use, inspector docking (CS-21). New component styles, each justified: checkbox column (selection needs a standard control), bulk bar (mode swap of the toolbar), tone badge (generalises PodsTable `statusTone`), confirm dialog with progress (destructive batch; the existing single delete dialog is reused and extended, not a second style). No new colour, no new icon dependency (inline SVG, #36).

### 11.2 Checklist verdicts 1-21
| # | Verdict |
|---|---|
| 1 | Pass (doc): §5 truncation + title + copy; Secret masked. |
| 2 | Pass: accent only for selection, focus, primary Delete in dialog uses danger tone not accent. |
| 3 | Pass: §11.1 lists new styles with reasons. |
| 4 | Pass with note: modal only for delete confirm (destructive, multi-object); menus/popovers portal, focus target named in §6/§7.3. |
| 5 | Pass: states listed in mockup; disabled items carry reasons (§6, §7.2). |
| 6 | Pass: §8. |
| 7 | Pass: §1 motion row. |
| 8 | Pass: §1, §3 (numeric right, tabular). |
| 9 | Pass: §5. |
| 10 | Pass: §8 error copy mapped to `IpcError.kind`; §7.4 failure reasons. |
| 11 | Pass: all icons inline SVG in the mockup. |
| 12 | Code/EVD: tokens inherit the CS-34 contrast set; checked by implementer (EVD deferred, #32). Mockup uses real tokens in both themes. |
| 13 | Code/EVD: min-width 0 on cells; horizontal scroll inside the table at narrow width, Name sticky. |
| 14 | Code/EVD: themed scrollbar in the mockup; to verify in app. |
| 15 | Code/EVD: §6/§7 key map, live regions in §7.1/§7.2/§8; tone has icon + text. |
| 16 | Pass: §1 then §11.1. |
| 17 | Pass: "Delete" everywhere, "Clear" for selection, "Reset filters", "Choose namespaces"; no Remove/Erase. |
| 18 | Pass: no "Name:" captions; the count header is data, not a caption. Chip row has no "Selected namespaces" label beyond the control name. |
| 19 | Pass: no numbered markers in the product UI (the mockup's note markers are design annotation only). |
| 20 | Code/EVD: dialog/empty/error prose `max-width: 60ch` in the mockup. |
| 21 | Deferred to the implementer (EVD, #32); S-slices must list wireframe differences. |

### 11.3 Self-critique
- The bulk bar swaps the toolbar: a user who has checked a row then wants Columns must Clear first. Accepted: selection is short-lived; Esc clears; the Columns menu remains reachable via the header context menu (S3).
- Typed-count confirmation can annoy; threshold is a setting.
- Sequential deletion of 100 objects is slow; progress and cancel mitigate, and the 2000-row page limit bounds it. A batch IPC would be faster but costs a Zone A/B review and one audit entry per object must still hold (OQ-35-12).
- Warning column adds an events read per list (cost); off on RBAC denial.
- Namespace multi-select over many namespaces for generic kinds may need a Zone B fan-out (S4).

## 12. P-number map

| P | Where | P | Where |
|---|---|---|---|
| P1 | §4 | P11 | §2 toolbar |
| P2 | §5 | P12 | §6 |
| P3 | §5 | P13 | §7.1, §8 a11y (uid keys) |
| P4 | §5, §3 | P14 | §7 |
| P5 | §8 | P15 | §6 |
| P6 | §2 | P16 | §4 |
| P7 | §2 | P17 | S1: row hint timing moves into the frame state machine (no component coupling), noted in S1 |
| P8 | §6 | P18 | §8 |
| P9 | §5 | P19 | §2, §5 |
| P10 | §8 | | |

Accessibility summary: `role=grid` with `aria-rowcount`/`aria-colindex`, row `aria-selected` = checked, `aria-current` on the focused row, roving tabindex (one tab stop in the grid), `aria-sort` on headers, row ids from uid, live regions (count, selection, deletion progress), dialogs `role=alertdialog` with named focus target, menus `role=menu`, high-contrast keeps icon + text.

## 13. Mockup interaction list

`mockup.html` (offline, fake data, both themes, Settings of density): kinds Pods, Deployments, Nodes, Events, Secrets, a CRD; sort, Columns menu, namespace multi-select with chips, filter incl. `!text`, row menu and right-click (one item disabled by RBAC), checkbox/Space/Shift-range/Ctrl-click/Ctrl+A/Esc, tri-state header, filter unchecks hidden rows with announce, bulk bar with one RBAC-forbidden item, confirm dialog with "and N more" and typed count above 10, progress with one failure and "Retry failed", state switcher (loading, empty, no match, 403, disconnected, stale), live tick, keyboard `/`, `r`, arrows, Enter.

## 14. Deviations from Freelens (with reasons)

| Freelens | k8x | Reason |
|---|---|---|
| Namespace filter as a plain dropdown | chips + clear | the active scope stays visible |
| Status sorts alphabetically | severity rank | worst first |
| Delete beside Force Finalize | separated Advanced | accident prevention |
| One "Failed to load items" | 403 / other / disconnected | next step differs |
| Bulk delete lists all names | at most 5 + "and N more" | dialog size, still reviewable |
| No RBAC awareness | SSAR-filtered, disabled-with-reason | no failing clicks |
| Mouse-first | full key map | item 15 |
| Silent default container for Logs/Shell | explicit pick, disabled-with-reason on workloads | no wrong logs |
