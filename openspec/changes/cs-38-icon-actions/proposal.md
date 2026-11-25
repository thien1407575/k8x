# CS-38 — Icon-first action buttons

> Maintainer request (2026-11-25, verbatim): "ưu tiên dùng icon cho các action button thay vì text button"
> Decision: DECISIONS #57 (icon-only for toolbar / Inspector header / row / tab / panel actions; text kept for dialog confirm-cancel, destructive confirmations, empty-state CTAs, ambiguous icons). Base: `26feb69` on `ai/cc/cs-38-icon-actions`. Zone: **C** (UI only). Lane: `ui`.

## Why

Action rows in k8x (Inspector header, resource table rows, Logs toolbar, Helm and topology panels) are made of small text buttons ("Copy name", "Refresh", "Shell", "Wrap", "Dismiss"). They cost horizontal space, wrap at narrow dock widths, and make the toolbars look uniform and heavy. The maintainer prefers icons for actions. #36 already supplies the in-house `<Icon>` contract (inline JSX SVG, no dependency); #57 says how to use it.

## What changes

1. **Icon set grows** by 25 original glyphs in `ICON_NAMES` (frozen contract of cs-ui-q1 unchanged: 16x16 viewBox, `currentColor`, `aria-hidden`, JSX only).
2. **One shared `IconButton`** (`ui/src/components/icons/IconButton.tsx`): required `label` -> `aria-label` + `title`, >= 24 px hit target, `focus-visible` ring, native `disabled` and the safe-cluster gate (`aria-disabled` + `aria-describedby` reason + `nudge()`, DECISIONS #55) preserved, `data-testid` and ref passthrough.
3. **Conversion of about 45 text action buttons** in 5 slices (inventory and per-button decision in `design.md` section 4). Buttons that #57 keeps as text are listed with the reason.
4. **Accessible names do not change.** Every converted button keeps its previous visible text as `aria-label` (or its existing `aria-label`), so `getByRole("button", { name })` queries stay green. Only `textContent` assertions on removed text break; those are listed in `tasks.md` "Integrity-ack".

## Out of scope

- Menu items (RowMenu, TabStrip menus, columns menu), column-header sort buttons, tabs whose label is navigation content (Helm Values/Manifest/History, Overview/Topology, jump bar), disclosure toggles, breadcrumb/cluster banner (cluster data), link-style buttons.
- Any new dependency, icon font, emoji, remote asset (#36).
- Backend, IPC, bindings, Zone A/B files, settings schema.
- A custom tooltip component (native `title` only; see Open questions).
- Re-theming (tokens unchanged).

## Risks

| Risk | Mitigation |
|---|---|
| Ambiguous glyph hides meaning | Keep text when ambiguous (#57); every icon-only button has `aria-label` + `title`; glyph briefs in design.md section 2 are conventional shapes (pencil, trash, copy) |
| Existing tests pinned to visible text | Accessible names unchanged; remaining textContent pins listed for planner-owned replacement (Integrity-ack) |
| Safe-cluster gate regresses | `IconButton` `safe` prop ports the exact ResourceActions behaviour; tests pin it; `SAFE_DISABLED_CLASS` parity test |
| Hit target below 24 px | Class-token contract (`h-6 w-6`) asserted; 200% zoom check in ui-ux section 7 |
| `App.tsx` hot-file conflicts | App.tsx has its own slice (38-2); no parallel change may touch it (01-workflow) |
