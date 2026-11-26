# CS-45 — Targets & affordance

Source: `docs/vi/design/reviews/2026-11-26-phase4-visual-critique.md` §2 P1 #1–#2, §3 (⋯ hover-only, mixed fonts, chrome), §4. Mockup: `docs/vi/design/mockups/phase4-v1.html` (row actions, title bar, sidebar). Rules: DECISIONS #57 (icon-only actions, hit target >= 24px, focus ring, aria-label + tooltip), #36 (no icon library). Zone C.

## Why

Hit targets fall below 24px in many places, Logs and Density share one look, the row ⋯ appears only on hover (invisible to keyboard/touch users until focus), table text mixes mono and sans, and the sidebar marker uses the accent colour.

## What

1. **`--spacing-hit: 24px`** in `@theme` (utilities `min-h-hit`, `min-w-hit`). Applied to `IconButton` (all variants) and the row actions (Logs, ⋯).
2. **Dedicated Logs icon.** Redraw `logs` (document) and `density` (rows + squeeze arrows); names and order frozen.
3. **⋯ always visible.** `RowMenuButton` never uses `opacity-0`. Setting `table.rowMenuHover` keeps both values: `hover` = dimmed (`opacity-60`) until row hover/focus/selected; `always` = full.
4. **Remaining text buttons → `IconButton`** (#57). Audit list in `tasks.md` slice 45-3. Text stays on dialog confirm/cancel, destructive buttons and empty-state CTAs.
5. **Table font.** Sans for prose; `.mono` only on names and ids (ResourceTable: Name column + id-like columns). PodsTable already follows this (name, IP mono): guard only.
6. **Neutral chrome.** Sidebar active marker neutral (`border-fg`), group colour marker becomes a rounded square (same `nav-kind-dot` test id). The cluster name is shown once in the chrome (audit; Breadcrumb already done by CS-27).
7. **Test** pins the minimum target size on IconButton.

## Already fixed (dropped from scope)

- Logs button hit size (30×18): now an `IconButton` `h-6 w-6` (CS-38). Remaining work is the shared `min-*` floor and the other controls.
- Breadcrumb shows the cluster once (CS-27 R-27-b).
- Sidebar kind marker already uses the group colour token (CS-26); only its shape and the active marker change.
- Dock/shell/tab controls already use `IconButton` (CS-38).

## Out of scope

Row height change (critique "hàng 22px": track under CS-46 table density if still reproducible), radios/inputs outside tables beyond the audit, Settings layout, new icons beyond the two redraws, Rust/IPC.

## Open questions

See `tasks.md` §Open questions.
