# CS-45 — Design

## 1. Token (frozen)

`ui/src/index.css`, inside `@theme`: `--spacing-hit: 24px;` — Tailwind v4 exposes it as `min-h-hit`, `min-w-hit`, `size-hit`, `h-hit`, `w-hit`. One declaration, no light/dark override (size, not colour). No new colour.

## 2. IconButton (additive, signature frozen)

- `ICON_BUTTON_ICON_ONLY = "h-6 w-6 min-h-hit min-w-hit text-sm"` — keeps `h-6 w-6` (cs-38 test pins them) and adds the floor.
- `ICON_BUTTON_WITH_TEXT = "h-6 min-h-hit px-2 text-xs"`.
- Callers still pass layout classes only.

## 3. Row actions

- `RowMenuButton` trigger (`RowMenu.tsx` ~502): replace `rounded border border-border px-1.5 py-0.5 …` with the IconButton token set (`min-h-hit min-w-hit`, centred, `focus-visible:ring-2 focus-visible:ring-accent`). Visibility: `hover` mode → `opacity-60 group-hover:opacity-100 focus-visible:opacity-100` (also full when `open`/row selected); `always` → no opacity class. `opacity-0` must not appear. Keep `data-testid="row-menu-trigger"`, `data-hover`, aria attributes, popover.
- Logs cell in `PodsTable` already an `IconButton`; keep, ensure the cell has no extra padding that shrinks the hit area. Selected/hovered rows restore opacity as in the mockup (`td.act .ib{opacity:.55}`).
- Row height 28px is the mockup value; keep current 30/38 unless CS-46 changes it.

## 4. Icons

Redraw inside the frozen 16×16 `LINE` style (no new names, order unchanged):
- `logs`: document outline with 3 text lines (e.g. `M4 2h5.5L13 5.5V14H4z`, fold, two/three `h` lines).
- `density`: three rows with squeeze arrows (e.g. `M2.5 3h11M2.5 13h11M6 6.5 8 8.5l2-2M6 9.5l2-2 2 2` adjusted).
Exact path data is the implementer's; tests pin "not a pure horizontal stack" and "logs ≠ density".

## 5. Text buttons → IconButton

Mapping (use existing icon names; add none): Refresh→`refresh`, Copy→`copy`, Close→`close`, Edit→`edit`, Follow→`follow`, Wrap→`wrap`, Undo→`undo`, Clear→`close`, Download→`follow`. Each keeps `label` (accessible name unchanged so existing role/name queries pass) and gets a tooltip (default `title`). Text variant (`text=`) is allowed only for the exceptions in #57. A button with no icon in the set stays text and goes in Open questions, not a new icon.

## 6. Table font

`ResourceTable.tsx` ~1062/1076: drop blanket `mono` on every cell; apply `mono` when the column is the name column (`name === "Name"`) or id-like (`/^(uid|ip|cluster-ip|external-ip|image|pod ip|host ip)$/i`) via one small helper `isMonoColumn(name)`; extra columns (CS-29a) sans. PodsTable: guard only.

## 7. Neutral chrome

`Sidebar.tsx` ~172/304: active marker `border-fg` (was `border-accent`); hover/active backgrounds unchanged. Kind marker ~184: `rounded-sm` (was `rounded-full`), colour from the group token as today. Cluster name once: audit title bar / tab labels / sidebar header / status bar; keep the breadcrumb (CS-27) and remove repeats found (see tasks 45-3).

## 8. Risks

- Existing tests asserting `border-accent` or `rounded-full` on the sidebar, or `mono` on ResourceTable cells, become Integrity-acks (Opus decides; expected: update the assertion, not disable).
- `opacity-60` on the trigger lowers contrast: it is a non-text control with a visible border; contrast is restored on focus/hover.
