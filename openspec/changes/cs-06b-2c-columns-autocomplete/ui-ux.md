# cs-06b-2c-columns-autocomplete — UI/UX

> Scope = slice **2c-1** (proposal.md §Split): security carry-overs L1–L4 + per-tab column resize/hide (UXR-11). Autocomplete, named views and the titlebar namespace picker are **2c-2 (proposal-only)** and are not documented as behaviour here (§9). Follows `docs/vi/design/ui-shell.md` (§2 layout, §3 activity model, §5.3 resource table, §6.3 keybindings, §7 state matrix, §8 theme, §9 untrusted, §25 CS-06b-2b, §26 CS-UI-Q1) and `docs/vi/design/ipc-contract.md` (§7.1 watch lifecycle — **no IPC change in this slice**, design.md header). Behaviour/test mapping: `feature.md` §3 (B1–B17). Frozen contracts: design.md §PodsTable / §PodsColumnsMenu / §App wiring; stub headers committed at `c1d98bf`.

## 1. Placement

- **Activity/view:** workloads activity (`kind: "workloads"`, ui-shell.md §3/§5.2), Pods view region `pods-view` (`App.tsx`). The change adds controls inside the existing pods view — no new activity, panel or zone.
- **New affordances:**
  - **Columns button** (`PodsColumnsMenu`, `pods-columns-button`) in the pods view toolbar area while a live pods tab exists — design.md §App wiring 4 suggests the filter row next to `FilterBar` (exact slot within toolbar/filter row is the implementer's choice; the mockups below use the filter row).
  - **Resize handles** (`pods-resize-<id>`) at the end of every visible base column `<th>` in `PodsTable` (forwarded through `PodsUsageTable`, design.md fact 9).
- **Click path:** `g w` (or palette `view.showWorkloads`) → Pods tab → filter row → **Columns** → tick/untick; or drag/keyboard a header handle.
- **Command IDs / keybindings:** none new (design.md D-C2). Existing (ui-shell.md §6.3): `view.showWorkloads` = chord `g w` (when `tableFocus || !inputFocus`); `table.filter` = `/` (when `tableFocus`); `table.filter.clear` = `Esc` (when `tableFocus`, filter open or chip active); `workbench.navigateBack/Forward` = `Alt+←`/`Alt+→` (macOS `Ctrl+-`/`Ctrl+Shift+-`); `workbench.refresh` = `r`.
- **IPC:** none new; pods data keeps flowing over `resource_watch_pods` / `watch-batch` / `resource_unwatch` (ipc-contract.md §7.1). Column state is local shell state (`Activity.columns`), never sent over IPC, never persisted (CS-07).

## 2. Mockup

ASCII wireframes for every state are in §4 (S1–S14). Conventions: box-drawing characters are layout placeholders; `┊` marks the resize-handle position — the real handle is a **text-free** `<span role="separator">` (no glyph rendered, design.md §PodsTable); `[x]`/`[ ]` mark `aria-checked` state (the real UI may use the existing `check` SVG icon — no new icon, design.md fact 8). Per ui-quality.md §4, ASCII characters are position placeholders, not spec glyphs.

Main state (S1, populated — single namespace, no usage columns):

```
┌─ workloads tab (Activity kind="workloads") ─────────────────────────────────────────┐
│ pods-view toolbar (App.tsx)                                                        │
│  ns prod · live · updated 2s ago                          [Density] [Refresh]      │
│  (pods-scope) (live-status)                                                        │
├────────────────────────────────────────────────────────────────────────────────────┤
│ filter row (App.tsx)                                                               │
│  [FilterBar: filter-input "Filter pods"............] [Copy as kubectl] [Columns]   │
│                                                            (pods-columns-button)   │
├────────────────────────────────────────────────────────────────────────────────────┤
│ PodsTable (via PodsUsageTable) — virtualized, compact rows ~30px                   │
│  Status┊ Name┊          Ready┊ Restarts┊ Node┊      IP┊          Age┊  │ actions  │
│  ────────────────────────────────────────────────────────────────────  │ (logs)   │
│  Running nginx-7d9f…    1/1    0         worker-2   10.244.1.7    3d    │          │
│  Running api-6b4c…      2/2    1         worker-1   10.244.2.9    12h   │          │
│  …(virtual scroll — no pagination, ui-shell §5.3)                                  │
└────────────────────────────────────────────────────────────────────────────────────┘
```

`┊` = `pods-resize-<id>` handle (present only when `onColumnsChange` is given). Column set notes (unchanged rules): `Namespace` appears after Status when `-A`/subset (`showNamespace`); `CPU (metrics-server)` / `MEM (metrics-server)` appear after Restarts when usage is shown (`columnsFor`, `PodsTable.tsx`); label columns (`-L`) and the actions column are never hidden/resized in 2c-1 (design.md D-C2).

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `PodsColumnsMenu.tsx` (new) | `columns: PodColumnState`, `available: readonly PodColumnId[]`, `onChange` — local shell state, **no IPC** | Columns button + hide/show menu + Reset (frozen contract in file header) |
| `PodsTable.tsx` | new `columns?`, `onColumnsChange?` + existing props; rows from existing `watch-batch` pipeline (unchanged) | hide columns, stored widths, resize handles (mouse + keyboard), `<th aria-label>`, `Object.hasOwn` sort lookup |
| `PodsUsageTable.tsx` | forwards `...tableProps` (file **not modified**, design.md fact 9) | usage wrapper — receives `columns`/`onColumnsChange` via App wiring 5 |
| `App.tsx` (wiring 1–6) | `liveActivity.columns`, `dispatchShell(setColumns)`, `openOutcome`, `bufferPending`, `awaitPendingCloses` — no new IPC | menu placement + `available` filtering; truthful `view.showWorkloads`; bounded buffer/close wait |
| `lib/table/podColumns.ts` (new) | pure | ids/labels/bounds, toggle/width/reset helpers, `normalizeColumnState` (untrusted boundary) |
| `lib/shell/shellStore.ts` / `activity.ts` | pure reducer | `Activity.columns?`, `setColumns`, `openOutcome` |
| `lib/filter/route.ts` | pure | control/bidi rejection after decode + 3 frozen message constants |
| `lib/liveMulti.ts`, `lib/closeWait.ts` (new) | pure | `bufferPending`/`forceCollapse`; `awaitPendingCloses` (5 s) |

## 4. States (each with wireframe or exact description)

**S1 — populated, default columns** (main mockup, §2). All base columns visible, no stored widths; handles present; Reset would be disabled. Tests: `PodsTable.columns` guard + width/handle test; `App.columns` travel test.

**S2 — menu open, customized state** (Node hidden; single-ns tab without usage columns, so `available` = status, ready, restarts, node, ip, age — B16):

```
 filter row: [FilterBar …] [Columns]  ← aria-expanded="true"
                           ┌─────────────────────────────┐
                           │ [x] Status                  │ pods-column-toggle-status
                           │ [x] Ready                   │ pods-column-toggle-ready
                           │ [x] Restarts                │ pods-column-toggle-restarts
                           │ [ ] Node                    │ pods-column-toggle-node (aria-checked=false)
                           │ [x] IP                      │ pods-column-toggle-ip
                           │ [x] Age                     │ pods-column-toggle-age
                           │ ─────────────────────────── │
                           │ Reset columns               │ pods-columns-reset (enabled)
                           └─────────────────────────────┘
 focus on first item (Status) when opened; menu stays open after each toggle
```

Conditional items (exact texts = `POD_COLUMN_LABELS`): `Namespace` when the Namespace column is shown (`-A`/subset); `CPU (metrics-server)` / `MEM (metrics-server)` when usage columns can be shown. `Name` is never listed. Tests: `PodsColumnsMenu` all 3; App-level `available` filtering untested by design (feature.md B16, design.md Deviations 6) → EVD-cs-06b-2c-1-1.

**S3 — menu open, default state** (Reset disabled):

```
                           ┌─────────────────────────────┐
                           │ [x] Status                  │
                           │ [x] Ready                   │
                           │ [x] Restarts                │
                           │ [x] Node                    │
                           │ [x] IP                      │
                           │ [x] Age                     │
                           │ ─────────────────────────── │
                           │ Reset columns  (disabled)   │ ← no hidden, no widths stored
                           └─────────────────────────────┘
```

Disabled reason: state is already default (D6 wording not frozen — see §9 OQ-2). Test: `PodsColumnsMenu` › "Reset columns clears the state (disabled when already default); …".

**S4 — column hidden** (Node unticked; no watch reopened, filter untouched):

```
│  Status┊ Name┊          Ready┊ Restarts┊ IP┊          Age┊  │ actions │
│  Running nginx-7d9f…    1/1    0         10.244.1.7    3d    │         │
```

No Node `<th>`/`<td>` anywhere; `name` can never be hidden. Tests: `PodsTable.columns` › "hidden columns render neither header nor cells; name is never hidden"; `App.columns` › "hiding a column and resizing another never reopens a watch".

**S5 — stored width + drag preview** (Restarts widened; drag in progress):

```
│  Status┊ Name┊          Ready┊ Restarts┊        Node┊      …
│                                └── th style.width="200px" (preview during drag;
│                                    committed ONCE on mouseup; Escape cancels)
```

Stored width → `<th style.width="<n>px">`, cells follow; clamp [48, 640]. Tests: `PodsTable.columns` › "a stored width sizes the header; …", "mouse drag previews on the header and commits once on mouseup; Escape cancels", "double-click resets; …".

**S6 — keyboard focus on a handle** (example: stored 120 px, ArrowRight → 136):

```
│  … Restarts┊ …          ┊ = focused handle (token focus ring, ui-shell §26.4)
     role="separator" aria-orientation="vertical" tabindex=0
     aria-label="Resize Restarts column" aria-valuemin=48 aria-valuemax=640 aria-valuenow=136
     <th aria-label="Restarts">  ← columnheader accessible name unchanged (design fact 7)
```

Keys: Arrow ±16, Shift ±64, Home 48, End 640, Delete reset — one commit each. Test: `PodsTable.columns` › "keyboard resize: arrows ±step, Shift ±large step, Home/End bounds, Delete resets — one call each".

**S7 — loading (UNCHANGED — no new loading state; columns are local, no I/O):**

```
│  pods-skeleton (aria-hidden) — 5 rows × 7 cells, shape-matched bars (bg-panel2)   │
│  ▭▭▭ ▭▭▭▭▭▭▭ ▭▭▭ ▭▭▭ ▭▭▭▭ ▭▭▭▭▭ ▭▭▭                                            │
│  …(×5)                                                                            │
```

Existing `TableSkeleton` (`App.tsx`); shown while connecting / first snapshot. No centered spinner (ui-shell §7). Columns menu/handles are not part of the skeleton (table not rendered yet).

**S8 — empty (UNCHANGED):**

```
│                              No pods                                              │
│                     0 pods in namespace prod.                                     │
│              (pods-empty; exact existing text, PodsTable.tsx)                     │
```

Next-action guidance for empty:no-object (ns switch) is a pre-existing ui-shell §7 gap outside this slice (§9 self-check #6). Toolbar/filter row (incl. Columns button) remain visible while a live tab exists.

**S9 — error (UNCHANGED — `IpcError.kind` mapping per ui-shell §7):**

```
│  error-state (role="alert", border-err/40 bg-err/10)                              │
│  [warning icon] <describeViewError heading>                        [Retry]        │
│  <message: what broke + why + next step, per kind: auth/config/k8s/notFound/      │
│   invalid; 403 → forbidden verb/resource, actions disabled + tooltip (D6)>        │
```

Existing `ErrorState` + `describeViewError` (`App.tsx`); retry = `error-retry`, context issues → focus-picker action. No new error kinds; deep-link failures produce **no** UI error surface (S13).

**S10 — stale / disconnected (UNCHANGED):**

```
│  ns prod · live-status hidden · stale since 14:02        [Density] [Refresh]      │
│  table at opacity-60 (existing stale rendering)                                   │
```

Existing `stale-label` + banner per ui-shell §4.2/§7. Column state is **kept** when the cluster goes stale (design.md Open question 3 default — purely presentational).

**S11 — subset overflow / large-list warning (L1; existing warning, frozen count on overflow):**

```
│  large-list-warning (role="status", border-warn/40 bg-warn/10)                    │
│  [warning icon] Too many pods — this scope has 52 340 pods, above the safe        │
│                 limit of 2 000.                                                   │
│  Narrow it with -n <namespace>, -l <label-selector> or --field-selector … ,       │
│  or load everything (may be slow).                                    [Load anyway]│
```

Exact existing strings (`App.tsx`); on buffer overflow count = frozen `buf.rows`, limit = 2 000 (`MERGED_LARGE_LIST_THRESHOLD`) or 50 000 when `allowLarge` (design.md D-S4); no pod rows rendered, every subset watch closed. "Load anyway" is the existing user-only path — agent routes never `allowLarge`. Tests: `liveMulti.pending` 4; `App.close` › "rows buffered … (L1 guard)".

**S12 — close wait timed out (Info; no dedicated indicator — exact description):** the screen shows the normal opening sequence (S7 skeleton → S1 rows). A hung previous close delays the new watch by at most 5 s, then the run proceeds silently; a superseded run stops with no visual change. No toast/banner is specified (design.md D-S5). Tests: `closeWait` 4; `App.close` › "a hung close blocks the next run at most CLOSE_WAIT_TIMEOUT_MS".

```
│  (unchanged pods-view) → after ≤ 5 s: S7 skeleton → S1 rows                       │
```

**S13 — agent deep-link failure (no UI change — exact description):** on any `view.showWorkloads` failure the screen stays exactly as before (no tab opens, no watch, no toast); the outcome `{ ok:false, code:"failed", message }` is returned to the caller (agent/palette). Messages: `invalid route` / `route is too long to keep on the tab` / `TAB_NOT_OPENED_MESSAGE` (feature.md §6). There is no palette UI that supplies a route (design.md D-S2). Tests: `App.route.agent` 4.

```
│  (screen identical to the state before the dispatch — nothing opens)              │
```

**S14 — usage + all-namespaces variant (menu availability, B16):** with `-A` and metrics-server available, the menu gains `Namespace`, `CPU (metrics-server)`, `MEM (metrics-server)` items in table order; without metrics-server the cpu/mem items are absent and the existing metrics-unavailable rendering ("—" + reason, never `0`, ui-shell §7 / CS-17) is unchanged.

```
                           ┌─────────────────────────────┐
                           │ [x] Status                  │
                           │ [x] Namespace               │ ← only when Namespace column shown
                           │ [x] Ready                   │
                           │ [x] Restarts                │
                           │ [x] CPU (metrics-server)    │ ← only when usage columns can show
                           │ [x] MEM (metrics-server)    │
                           │ [x] Node                    │
                           │ [x] IP                      │
                           │ [x] Age                     │
                           │ ─────────────────────────── │
                           │ Reset columns               │
                           └─────────────────────────────┘
```

App-level filtering untested by design (design.md Deviations 6) → EVD-cs-06b-2c-1-1; component rendering of a given `available` list: `PodsColumnsMenu` test 1.

## 5. Interaction

**Mouse:** click Columns button toggles the menu; click a checkbox item toggles the column (menu stays open); click Reset columns resets + closes; mousedown outside button+menu closes. Handle: mousedown (button 0) starts drag → header-only preview → mouseup commits once; dblclick resets; handle clicks never sort, select a row or move grid focus (frozen contract). Row selection/sort/Inspector behaviour unchanged (CS-08a/2b).

**Keyboard (all new actions keyboard-reachable; component-level keys — no new registry command IDs, design.md D-C2):**

| Target | Key | Action |
|---|---|---|
| Columns button | Tab → Enter/Space | open/close menu (native button) |
| Menu item | Enter/Space | toggle column (`aria-checked` flips) |
| Menu (any item) | Escape | close + refocus button |
| Reset columns | Enter/Space | reset + close (disabled when default) |
| Resize handle | Tab (tabIndex=0, header order) | focus |
| Resize handle | ArrowRight / ArrowLeft | ±16 px (Shift: ±64) |
| Resize handle | Home / End | 48 px / 640 px |
| Resize handle | Delete | reset stored width |
| Drag in progress | Escape | cancel, no commit |

Existing bindings unchanged: `/` filter, `Esc` clears **only** the filter (columns stay — B15), `Alt+←/→` history restores per-tab columns, `r` refresh, `g w` workloads (ui-shell.md §6.3). Arrow-key navigation *between menu items* is not in the frozen contract — see §9 OQ-4 (items remain Tab-reachable buttons).

**Focus order:** toolbar (Density, Refresh) → filter row (FilterBar input, Copy as kubectl, Columns button) → table headers/handles → rows (DOM order). On menu open: focus first item; on close (Escape/outside/Reset): focus back on the button (frozen). **Selection model:** unchanged; column operations never change row selection. **Context menu:** none new.

**Interactive states (checklist #5):** Columns button — default (neutral border, like Density/Refresh `App.tsx`), hover (`hover:text-accent` pattern), focus-visible (token ring), active (pressed), never disabled while shown (absent when no live pods tab). Menu items — default/hover/focus-visible/active + checked (`aria-checked`; optional existing `check` icon). Reset — same + **disabled when default** (reason wording not frozen → OQ-2). Handles — default (invisible hit area at header edge), hover/focus-visible (token ring; suggested `col-resize` cursor — affordance suggestion, not frozen), active (drag preview); no disabled state.

## 6. Accessibility

- **Roles/labels (frozen, design.md):** button `aria-haspopup="menu"` + `aria-expanded`; `role="menu"`; `role="menuitemcheckbox"` with `aria-checked` = visible and header text as label; `role="menuitem"` Reset; handle = `role="separator"` `aria-orientation="vertical"` `aria-label="Resize <header> column"` `aria-valuemin=48` `aria-valuemax=640` `aria-valuenow=<width>`; `<th aria-label>` = header text keeps the columnheader accessible name unchanged (design.md fact 7 — old App tests query headers by name).
- **Focus visible:** token focus ring (ui-shell §26.4); menu focus targets named (first item on open, button on close).
- **Contrast:** tokens only (C1, eslint-enforced); WCAG AA in both `k8x-dark` and `k8x-light` (ui-shell §8); EVD-cs-06b-2c-1-1 screenshots both themes.
- **No colour-only state:** checked = `aria-checked` + text (optional existing `check` SVG icon, `aria-hidden`); status rendering stays colour + icon + text (D3, unchanged); `large-list-warning` keeps `role="status"` (existing live region).
- **Screen readers:** header names unchanged; handle values announced via aria-value*; no text inside handles (header `textContent` unchanged).

## 7. Untrusted content rendering

- `Activity.columns` is normalized at the boundary (`normalizeColumnState`): closed id set, own keys only, integer clamps [48, 640], `hidden` ≤ 32, unknown/duplicate/non-hideable dropped, prototype keys (`__proto__`, `constructor`) never become columns (design.md §podColumns). Render is attributes/text only — no HTML, no `dangerouslySetInnerHTML` (ui-shell §9.1; tasks.md FORBIDDEN).
- Route values: control/bidi rejected after decode before parse/render (D-S1); failed decodes render nothing (tab starts empty); agent errors never echo decoded values (D-S2).
- Cluster-sourced cell strings: unchanged — text only, truncated with `title` full value (`PodsTable.tsx` header + cells), Secret masking unchanged (ui-shell §9.4; no Secret surface in this slice).
- No `console.*`/logging of route, filter or column state (tasks.md FORBIDDEN). No I/O, no watch, no IPC from column operations.

## 8. Test & evidence mapping

| State | Acceptance tests (vitest/Testing Library) |
|---|---|
| S1 populated/handles | `PodsTable.columns` › guard, "a stored width sizes the header; handles are text-free separators with aria values" |
| S2/S3 menu | `PodsColumnsMenu` › all 3 tests |
| S4 hidden | `PodsTable.columns` › "hidden columns render neither header nor cells; name is never hidden"; `App.columns` › "hiding a column and resizing another never reopens a watch" |
| S5 width/drag | `PodsTable.columns` › width test, "mouse drag previews … Escape cancels", "double-click resets; …" |
| S6 keyboard | `PodsTable.columns` › "keyboard resize: …" |
| S7/S8/S9/S10 | unchanged — existing suites stay green (tasks.md: UI 1268/1268, no test edits) |
| S11 overflow | `liveMulti.pending` 4; `App.close` › "rows buffered … (L1 guard)" |
| S12 close wait | `closeWait` 4; `App.close` › hung close + unmount guard |
| S13 deep-link failure | `App.route.agent` 4; `shellStore.open` 4 |
| S14 availability | `PodsColumnsMenu` test 1 (component side); App side untested by design → EVD-1 |
| per-tab travel / Esc | `App.columns` › "columns travel with the tab …", "a filter keeps the columns … Esc clears only the filter"; `shellStore.columns` 4 |

**Evidence (design.md §Evidence plan, docs/agent/04-evidence.md, DECISIONS #32):**
- **EVD-cs-06b-2c-1-1** (GUI) — `deferred (pre-demo)`: hide Node via Columns menu, drag-resize Restarts, keyboard-resize with the handle focused, Alt+← to another tab and back (columns restored), **both themes** (covers S1–S6, S14).
- **EVD-cs-06b-2c-1-2** — `just ui-check` + `BASE_REF=1b0fa2f just guard` logs (no Rust change ⇒ `just check` optional).

## 9. Out of scope / open questions

**Out of scope (do not build):** autocomplete from cache, named-view shape/serialization, titlebar namespace multi-select picker — **2c-2 proposal-only** (`../cs-06b-2c-2-autocomplete-views/proposal.md`); persistence/settings (CS-07); label/actions column hide/resize; new icons, keybindings, command IDs, IPC; `parse.ts` changes (feature.md §8).

**[doc] self-check vs `docs/agent/ui-quality-checklist.md` (principles: `docs/vi/design/ui-quality.md`):**

| # | Item | Verdict | Where |
|---|---|---|---|
| 1 | long strings: truncation + full value + copy, no unbounded column | PASS | existing `truncate` + `title` cells (`PodsTable.tsx`); widths clamped ≤ 640 px; copy/Inspector unchanged; masked values untouched (§7) |
| 2 | accent only for primary/selection/focus/state | PASS | neutral toolbar-button pattern (Density/Refresh); accent = focus/hover/state only (§5) |
| 3 | reuse shell affordances; new styles justified | PASS | text button like Density/Refresh; standard menu roles; text-only because no new icon allowed (design fact 8) |
| 4 | modal last resort; popover focus target + portal | PASS w/ deviation | non-modal menu; focus targets named; **portal not specified** → OQ-1 |
| 5 | all interactive states; disabled gives reason | PASS w/ deviation | states listed (§5); **Reset disabled reason not frozen** → OQ-2 |
| 6 | skeleton shape-matched; empty names next action | PASS (unchanged) | S7 shape-matched skeleton; S8 empty text is the frozen CS-05 state — the missing ns-switch CTA (ui-shell §7 empty:no-object) is a **pre-existing gap outside this slice**, noted not fixed |
| 7 | motion 150–250 ms, reduced-motion keeps feedback | PASS | no new motion required (instant show/hide/preview); any added transition must follow ui-shell §26.2 / ui-quality §2.3 |
| 8 | token type scale; mono; tabular right-aligned numbers | PASS (unchanged) | existing mono cells + `tabular-nums` (ui-shell §26.4); type-scale/right-align = cs-ui-q2 follow-up (ui-shell §26.6), not regressed |
| 9 | cluster text selectable/copyable; chrome only `user-select:none` | PASS | cells selectable (ui-shell §26.1); th/menu/handles are chrome; masked copy rules unchanged |
| 10 | buttons name action; errors what/why/next + IpcError.kind | PASS w/ deviation | "Columns"/"Reset columns" name actions; **agent errors intentionally generic** (L3 no-echo) → OQ-3 |
| 11 | no emoji/glyph icons; inline SVG + label | PASS | text-only menu; optional existing `check` icon (`aria-hidden`); no new icon (`ICON_NAMES` asserted); ASCII placeholders ≠ spec glyphs (ui-quality §4) |

**Open questions (deviations/gaps — not conflicts with the frozen interfaces; defaults where noted):**

- **OQ-1 (checklist #4):** the frozen `PodsColumnsMenu` contract names focus targets but does not specify portal/popover rendering. Recommendation: render via portal/popover so the menu is not clipped by `overflow` (ui-quality §2.4); additive to the frozen contract — needs Claude's confirmation in design-review.
- **OQ-2 (checklist #5, D6):** Reset is disabled when already default, but the contract specifies no reason text. Suggested tooltip: "Columns are already at their defaults" — not frozen; confirm in design-review.
- **OQ-3 (checklist #10):** `invalid route` deliberately omits what/why/next-step detail so no decoded value reaches the agent (design.md D-S2, L3). Documented security trade-off; detailed guidance belongs to agent docs, not the UI. No change proposed in 2c-1.
- **OQ-4 (ARIA menu pattern):** arrow-key navigation between menu items is not in the frozen contract (items are Tab-reachable buttons; focus-first + Escape are frozen). Recommendation: add ArrowUp/Down/Home/End roving as an additive enhancement — confirm in design-review.
- **OQ-5 (placement):** design.md §App wiring 4 says "e.g. the filter row, next to the FilterBar" — exact toolbar slot is implementer's choice; mockups use the filter row. No conflict.
- Inherited from design.md §Open questions (planner defaults, non-blocking): new tabs start default columns (Q1 **No** inheritance); label-column resize deferred to 2c-2 (Q2 **No**); columns kept when stale (Q3 **Kept**).
