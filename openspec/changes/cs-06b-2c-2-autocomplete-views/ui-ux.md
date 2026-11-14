# cs-06b-2c-2-autocomplete-views — UI/UX

Sources: `proposal.md`, `design.md` (D-1…D-6, "NamespacePicker DOM contract"), `feature.md` (B-items), `docs/vi/design/ui-shell.md` §2.1/§2.2 (titlebar), §5.3 (resource table), §24–§26. `docs/vi/design/ipc-contract.md` is not consulted: this change adds **no IPC** (design header). Autocomplete and named views are not part of this change.

## 1. Placement

- **Titlebar** (ui-shell §2.2): the picker lives in the titlebar's right cell, **after** `ContextPicker` so the context picker stays the first focusable of that cell (design D-6). Only rendered while a cluster is connected.
- Reached by click, or by Tab from `ContextPicker` then Enter/Space. **No command id and no default keybinding** are added (the registry catalog is pinned; design D-6 "Agents").
- Type scale: global (`index.css` `@theme`). Numeric alignment: Pods table (`PodsTable`) and generic table (`ResourceTable`) in the Main area.
- Filter bar and Copy-as-kubectl status: existing `FilterBar` region above the table; only messages change.

## 2. Mockup

Titlebar, connected (existing `ContextPicker` + new `NamespacePicker`):

```
┌ TITLEBAR ────────────────────────────────────────────────────────────────────────────┐
│ k8x │ breadcrumb … │ [prod-eu-west ▾ ContextPicker] [Namespaces (2)] │ palette │ …   │
└──────────────────────────────────────────────────────────────────────────────────────┘
          (trigger: text only — no icon, no glyph chevron, DECISIONS #36)
```

### State A — hidden (no cluster connected)

```
│ [ContextPicker: choose a context ▾]                                                    │
```
`ns-picker-trigger` absent.

### State B — disabled (connected, no live Pods activity)

```
│ [prod-eu-west ▾] [Namespaces]   Open a Pods tab to filter by namespace                 │
│                  ^disabled       ^ns-picker-reason (visible text, not tooltip-only)    │
```

### State C — collapsed (default / with selection)

```
│ [prod-eu-west ▾] [Namespaces]        selected = []          → "Namespaces"             │
│ [prod-eu-west ▾] [Namespaces (2)]    selected = [a, b]      → "Namespaces (2)"         │
```
`aria-expanded="false"`.

### State D — open (panel inline under the trigger, not a portal)

```
│ [prod-eu-west ▾] [Namespaces (2)]                                                      │
│                  ┌ ns-picker-panel ─────────────────┐                                  │
│                  │ [x] checkout   ns-picker-option- │   checkbox + text label,         │
│                  │ [x] payments   <ns>              │   checking order = apply order   │
│                  │ [ ] web                          │                                  │
│                  │ ...(≤ 200 rows, scrolls)         │                                  │
│                  │ [ Namespace name        ][ Add ] │   ns-picker-manual / -add        │
│                  │ [ Apply ]                        │   ns-picker-apply                │
│                  └──────────────────────────────────┘                                  │
```
Focus moves into the panel on open (see §5). `aria-expanded="true"`.

### State E — at limit (6 checked)

```
│                  │ [x] a  [x] b  [x] c  [x] d      │
│                  │ [x] e  [x] f  [ ] g (disabled)  │  unchecked options disabled
│                  │ at most 6 namespaces — one watch each; uncheck one to add another │  ns-picker-limit role=status
```
Note text = `NAMESPACE_LIMIT_MESSAGE` (frozen in `ui/src/lib/namespaces.ts:23`); it contains "6" as the test pins.

### State F — manual-entry error

```
│                  │ [ Bad_NS...          ] [ Add ]  │  input aria-invalid="true"
│                  │ not a valid namespace name — use lowercase letters, digits and "-" (at most 63 characters) │  ns-picker-error role=alert, fixed text
```
Same shape for blank input → "enter a namespace name" (`NAMESPACE_EMPTY_MESSAGE`) and a 7th name → "at most 6 namespaces — one watch each; uncheck one to add another" (`NAMESPACE_LIMIT_MESSAGE`). All three literals are frozen in `ui/src/lib/namespaces.ts:20-23` (tasks.md:28 forbids editing them). The typed text is never repeated.

### State G — Apply disabled (0 checked)

```
│                  │ [ ] checkout  [ ] payments      │
│                  │ [ Apply ] (disabled)            │
```

### State H — empty list (nothing cached)

```
│                  │ [ Namespace name        ][ Add ] │   only manual entry; no invented text (Q1)
│                  │ [ Apply ] (disabled)            │
```

### State I — filter bar errors (existing region, new messages)

```
FilterBar    [ -l app=a<BEL>b                         ]  error under input, at the offending column:
             route contains control or bidirectional characters
Copy as kubectl  →  copy-kubectl-status:  cannot build a kubectl command — the applied filter is not valid
                    (nothing copied; filter text never shown in the message)
```

### State J — numeric columns (Pods table)

```
 Name        Ready  Status    Restarts      CPU      MEM     Age     <- Restarts/CPU/MEM/Age right-aligned
 api-7d9      1/1   Running          0     12m     64Mi     3d
 web-5c1      0/1   Pending         12      —        —       9h
 (Ready, Status, Name, Namespace, Node, IP, label columns stay left)
```
`ResourceTable`: same rule for columns whose type is exactly `integer` or `number`.

## 3. Components

| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `NamespacePicker` (`components/NamespacePicker.tsx`) | `available`, `selected`, `onApply`, `disabledReason?` (frozen, design.md). Data from App only; no IPC | Trigger + inline panel, checkboxes, manual entry, limit note, Apply |
| `namespaces.ts` (`lib/namespaces.ts`) | rows in live store + this cluster's activity pins | `collectNamespaces`, `parseManualNamespace`, `toggleNamespace`, `withNamespaceScope` |
| `App.tsx` | registry `workbench.switchNamespace`, `canonicalFilter`, `handleApply` | Wires the picker into the titlebar after `ContextPicker`; computes `available`, `selected`, `disabledReason` |
| `FilterBar` (`components/FilterBar.tsx`) | `appliedText`, `parseFilter` | Copy-as-kubectl refuses unparseable applied text (State I) |
| `PodsTable`, `ResourceTable` | `NUMERIC_POD_COLUMNS` / `isNumericColumnType` | `text-right` on numeric `<th>` and `<td>` |
| `index.css` | `@theme` tokens | Type scale (below) |

Type scale (design D-4; tokens are the only allowed sizes):

| Token | Size | Line-height | Replaces |
|---|---|---|---|
| `--text-2xs` | 0.6425rem (10.3 px) | 1.4 | `text-[10px]` ×7 |
| `--text-xs` | 0.7225rem (11.6 px) | 1.4 | `text-[11px]` ×3, old `text-xs` (12 px) |
| `--text-sm` | 0.8125rem (13 px) | 1.45 | `body 13px`, old `text-sm` (14 px) |
| `--text-base` | 0.9141rem (14.6 px) | 1.5 | — |
| `--text-lg` | 1.0283rem (16.5 px) | 1.5 | — |

## 4. States

- **loading:** none — list is cache-only, opening issues no request (B19). No skeleton needed (checklist 6 N/A).
- **empty:** State H. Next action = type a namespace name (manual entry) — no extra text invented (Q1).
- **populated:** names sorted, unique, DNS-1123 valid, ≤ 200 rows (`MAX_NAMESPACE_SOURCES`), pins win the cap; selection ≤ 6; trigger shows count.
- **error:** only local, fixed messages (State F / I). No IpcError kind is produced (no IPC).
- **disconnected / context switched:** picker not rendered while no cluster is connected (State A); it never changes the context. **Permission denied:** n/a for the picker (no request); per-namespace 403 stays the existing `ns-failures` notice (ui-shell §24).
- **long data:** ≤ 200 rows, panel scrolls; no virtualization (bounded). Names ≤ 63 chars. Rule (designer proposal, Q3): option labels `truncate` with `min-width: 0` and a `title` attribute carrying the full name.

## 5. Interaction

- **Mouse:** click trigger toggles; click checkbox toggles; Add; Apply.
- **Keyboard (all reachable):** Tab order = … → `ContextPicker` → `ns-picker-trigger` → (when open) options → manual input → Add → Apply. Enter/Space on the trigger opens. Enter in `ns-picker-manual` = Add. **Esc** (keydown inside the panel) closes without applying and returns focus to the trigger. Apply closes and returns focus to the trigger.
- **Focus target on open (checklist 4):** inside `ns-picker-panel` (frozen: "focus moves inside on open"). Pinned here: initial focus = the first option checkbox; the `ns-picker-manual` input when the list is empty (State H). Tests only assert "inside", so either satisfies them (Q4).
- **Popover, not a modal** (checklist 4). **Rendering: inline, no portal** — spec-owner ruling, same as cs-06b-2c-1 R2. Consequence: the panel must not be clipped by the titlebar's `overflow` and must not break tab order; the implementer must run the `App.shell*`/`App.*` suites (design D-6).
- **Apply semantics:** 1 name → `workbench.switchNamespace` as `menu` (opens/reuses a Pods tab pinned there; current tab's filter not touched, even if it already has `-n`/`-A`); 2..6 → `-n a,b` written into the current tab's filter (other terms kept) and one watch per namespace; 0 → Apply disabled.
- **Panel always starts from `selected`** on every open (discards unapplied toggles).
- **Interactive states (checklist 5):** trigger, option checkboxes, Add, Apply each need default / hover / focus-visible / active / disabled using the existing shell tokens (focus ring from `index.css` `:focus-visible`, cs-ui-q1). Disabled reasons: trigger → `ns-picker-reason`; options at limit → `ns-picker-limit`; Apply with 0 checked → **ruling: no visible reason text**; the empty checklist and the native `disabled` attribute make the cause evident, and no test or design text pins one (same stance as the trigger's reason being optional).

## 6. Accessibility

- Trigger: `<button>`, text label, `aria-expanded`; disabled state also has visible reason text (not tooltip-only).
- Options: native `<input type="checkbox">` with the namespace name as label; manual input `aria-label="Namespace name"`, `aria-invalid="true"` on error.
- `ns-picker-error` `role="alert"`; `ns-picker-limit` `role="status"` (live regions announce changes — checklist 15).
- Colours only via tokens (eslint C1); the limit and error are text, not colour-only. Contrast verification in both themes → EVD-1 (checklist 12).
- Reduced motion: the picker adds no motion (checklist 7).

## 7. Untrusted content rendering

- Namespace names come from cluster rows and are rendered **text only** (no HTML; `<img onerror>` test), ≤ 200 rows; the DNS-1123 filter in `collectNamespaces` drops control/oversize names before render.
- Manual entry is length-checked first (≤ 63) then validated; errors are fixed strings that never echo input.
- Filter/route/namespace values are never logged and never placed in `copy-kubectl-status`.
- No icons/glyphs introduced (`ICON_NAMES` unchanged; DECISIONS #36).

## 8. Test & evidence mapping

| State / behaviour | Test (vitest) | B-item |
|---|---|---|
| A hidden / enabled once connected | `App.nspicker` › "appears in the titlebar only once a cluster is connected" | B18 |
| B disabled + reason | `NamespacePicker` › "a disabled picker shows its reason as text, never opens" | B13 |
| C/D collapsed/open, count, focus | `NamespacePicker` › "is a single collapsed trigger by default…", "the `selected` prop shows as a count…" | B11 |
| D text-only, ≤ 200 | `NamespacePicker` › "renders names as text only and at most 200 rows" | B12 |
| E limit | `NamespacePicker` › "checking and unchecking toggles; at 6…" | B14 |
| F manual entry + errors | `NamespacePicker` › "a valid DNS-1123 name…", "an invalid or blank name…", "adding a 7th name…" | B17 |
| G Apply / Esc | `NamespacePicker` › "Apply is disabled with no selection…", "Esc closes without applying…" | B15, B16 |
| cache-only, no request | `App.nspicker` › "lists cached namespaces only…" | B19 |
| 2+ apply / 1 apply / agent | `App.nspicker` › "2+ names write…", "exactly one name…", "an agent still cannot…" | B20–B22 |
| helpers | `namespaces` (12), `numeric` (3) | B7–B10, B26, B27 |
| I filter/Copy errors | `parse.control` (9), `kubectl.control` (2), `FilterBar.copy` (3) | B1–B4 |
| J numeric alignment | `PodsTable.numeric` (4), `ResourceTable.numeric` (1) | B26, B27 |
| type scale | `index.typescale` (6) | B24, B25 |
| pending buffer | `liveMulti.pending.batches` (5) | B5 |

Evidence (design.md): **EVD-cs-06b-2c-2-1** — screenshots in k8x-dark and k8x-light: picker open with 2 checked + manual entry; `-n a,b` applied in the bar; pods table with right-aligned Restarts/Age/CPU/MEM; titlebar at 200 % zoom — `deferred (pre-demo)` (DECISIONS #32). **EVD-cs-06b-2c-2-2** — gate logs (`just ui-check`, `BASE_REF=cff0c61 just guard`) in `evidence/`. States E/F are covered by `NamespacePicker` tests and I by `parse.control`/`FilterBar.copy` (§8 table); there is no App-level test or planned real-app screenshot for States B, E, F, H, I (Q4, Q6).

## 9. Out of scope / open questions

Out of scope: autocomplete, named views (→ `cs-06b-2c-3-autocomplete-views`), persistence, any IPC/command/icon/dependency.

Self-check against `docs/agent/ui-quality-checklist.md` `[doc]` items:

| # | Item | Result |
|---|---|---|
| 1 | long strings | OK (proposal): names ≤ 63 chars, ≤ 200 rows; labels truncate + `title` with full name (§4); `selected` is rendered unvalidated, hence the rule → Q3 |
| 2 | accent only for primary/selection/focus/state | PASS (no new accent use; Apply is the single primary action) |
| 3 | reuse shell affordances | PASS w/ note: trigger is a plain text button next to `ContextPicker`; the checkbox panel is a new pattern, justified (no existing multi-select component) |
| 4 | modal last resort; focus target + portal | **Deviation (ruled):** non-modal popover; focus target pinned = first option (manual input when list empty), §5; **inline, no portal** by spec-owner ruling (cs-06b-2c-1 R2) — clipping risk accepted, verify in EVD-1 |
| 5 | states + disabled reason | PARTIAL: states listed; per-state token styling not pinned by design (Q4); Apply-disabled (0 checked): ruled no reason text (§5) |
| 6 | skeleton / empty states name next action | PASS (no loading); empty-list text unspecified → Q1 |
| 7 | motion | PASS (none) |
| 8 | token type scale; numeric right-aligned | PASS (D-4/D-5); accepted shrink `text-sm` 14→13 px, `text-xs` 12→11.56 px (spec-owner) |
| 9 | selectable/copyable cluster text | PASS-ish: option labels are native label text; no `select-none` introduced (global rule keeps `button`/`th` non-selectable) |
| 10 | errors: what/why/next | **Deviation:** typed-filter error `route contains control or bidirectional characters` says what but gives no next step and says "route" for a typed filter — frozen by tests and spec-owner ruling — recorded deviation, no wording change possible in this slice; picker messages (State F/E literals) satisfy what/why/next |
| 11 | no glyph icons | **Deviation vs ui-shell §2.1 mockup** (`[ns: checkout ▾]` with chevron glyph): trigger is text only `Namespaces`/`Namespaces (N)` (design D-6, DECISIONS #36) → Q5 |

Open questions (carry to Claude's design-review):
- **Q1.** Empty-list panel text not specified (State H shows only manual entry). Same as `feature.md` §9 Q1.
- **Q2.** CLOSED — the three message literals are frozen in `ui/src/lib/namespaces.ts:20-23` and now quoted in State E/F (`feature.md` Q2).
- **Q3.** Proposed rule: truncate + `min-width: 0` + `title` (full name) on option labels, since the component renders `selected` without validating it (checklist 1, 13). Claude to confirm, or replace with "App validates".
- **Q4.** Per-state token classes are not pinned; focus target and Apply-disabled reason are ruled in §5 (confirm); the initial-`selected` table and the disabled-reason wiring have no dedicated App test (`feature.md` Q4).
- **Q5.** ui-shell §2.1 shows `[ns: checkout ▾]` (current namespace + chevron); this change ships `Namespaces (N)` text-only and the trigger does not show the current namespace (the breadcrumb does — `breadcrumb-namespace`). Confirm, or have the planner update ui-shell (`docs/vi/` is not edited here).
- **Q6.** No acceptance test pins how `FilterBar` renders the control-char error (`feature.md` Q5).
