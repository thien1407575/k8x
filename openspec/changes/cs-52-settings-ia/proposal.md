# CS-52 — Settings IA + no-cluster empty state

Source: Phase 4 visual critique §3 ("Settings (Ctrl+,)" and "Empty state"), approved 2026-11-26 ("duyệt mockup bắt đầu phase 4"). Visual reference: `docs/vi/design/mockups/phase4-v1.html`, toggle **Settings**. The no-cluster state is NOT in v1, so this change ships `mockup.html` for it.

## Why

- Settings is one ~2.2-screen modal: no left nav, no search, section headers are bold labels, bare checkboxes, control widths differ row to row, and "Tab colors" shows a redundant dot next to the colour input.
- With no cluster the UI says "No cluster" four times (titlebar `ClusterBanner`, titlebar `banner-pill`, statusbar, main heading "No cluster connected") and offers no button. While the context list is still loading it also flashes the same "No cluster connected" placeholder.

## What

Zone C, UI only. No Rust, no IPC, no new dependency, **no setting key added or renamed** (`SETTING_KEYS`, `SETTING_LABELS` unchanged — the labels are the frozen accessible names).

1. **Settings IA** (slices 52-1, 52-2)
   - Left nav + search over the existing rows; real section headers; one scroll container with every section mounted (scroll-spy nav, not one-page-per-section, so state and the existing tests survive — design D1).
   - Fixed control column, hint under its label, switches for the boolean rows, swatch dot removed.
2. **Empty state** (slice 52-3)
   - The unbound window says "No cluster" once (the live-region pill). Main area: heading without that phrase and a CTA — "Choose a context" (contexts exist) or "Reload contexts" (none). A loading state replaces the false "No cluster" flash.

## Out of scope

- New settings, a Settings › Kubeconfig page (the string that points to it is fixed instead, OQ-3), persisted nav position.
- Light-theme restyle beyond tokens already in `@theme`.

## Already fixed (not in scope)

- Clusters rows already use switches (CS-37); reset buttons are already icon-only with `aria-label` (CS-38/#57).
- The Settings modal already dims the backdrop (`bg-bg/70`).

## Open questions

See `tasks.md` § Open questions (each with a recommendation).
