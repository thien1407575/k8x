# CS-52 — UI/UX

Visual reference: `docs/vi/design/mockups/phase4-v1.html`, toggle **Settings** (nav, search with highlight, section headers, switches) — and `mockup.html` in this directory for the empty state (states: **Contexts present**, **No contexts**, **Loading**). Mockup chrome (control bars, notes) is not product.

Deviation from phase4-v1 (design D1): the pane shows all sections in one scroll and the nav scrolls to them; v1 shows one section at a time. Everything else follows v1.

## 1. Settings layout
- Dialog 47.5rem × 32.5rem (max 80vh), `border-border2 bg-panel`, backdrop `bg-bg/70` (unchanged).
- Header: `h2 Settings` · search (flex, max 16.25rem; placeholder "Search settings"; no magnifier glyph — `ICON_NAMES` has no `search` and is pinned by `Icon.cs38.test.tsx`, G1 ruling; clearing is Esc, no extra button) · Close icon button (existing).
- Left nav 11.875rem, `border-r border-border`, buttons `rounded px-2 py-1 text-sm`; active = `bg-panel2 text-fg` + `aria-current="true"`; inactive `text-muted hover:text-fg`; count badge `text-2xs text-faint` (`aria-hidden`).
- Pane: `overflow-y-auto px-4 pb-4`; error / read-only / warnings banners stay at the top of the pane (unchanged markup).
- Section: `h3 text-sm font-semibold` with `border-b border-border` and `mt-4`; first section no top margin. Tab colors keeps its own `h4` inside Appearance.

## 2. Rows
- Grid `minmax(0,1fr) | 12.5rem | 5.5rem`, bottom hairline `border-border/60`, vertical padding `py-2`.
- Label `text-sm text-fg`; hint `text-xs text-muted` under the label (never in the control column).
- Control column: select / number `w-full h-7`; switch right-aligned (38×20, accent when on, `bg-panel2` off); colour input as today.
- Right slot: "Modified" chip (`text-2xs`) + undo icon button (`aria-label` "Reset <label> to default", tooltip, ≥ 24px) — an empty slot when unmodified so columns do not jump.
- Disabled (read-only): `opacity-50`, `cursor-not-allowed`, still described by the read-only note.

## 3. Search states
- Typing filters immediately; matches in the label are `<mark>` (`bg-warn/35`, `rounded-sm`, inherits colour).
- Zero results: centred `text-sm text-muted` "No settings match “q”." (`role="status"`).
- Nav items with zero matches during a search: `aria-disabled="true"`, `text-faint`; the count shows the match count.

## 4. Keyboard
- Initial focus: Theme (Close when read-only). Tab cycles search → Close → nav → rows → search; `[hidden]` rows are skipped.
- Nav buttons: Enter/Space scroll to the section; focus stays on the nav button.
- Esc: pending weaken confirm → Keep on; else non-empty search → clear; else close.

## 5. Empty state (main area, `pinned === null`) — see `mockup.html`
- Centred column, `gap-2`, `max-w-md`; `h1 text-lg font-semibold`; body `text-sm text-muted`; CTA text button `rounded border border-border bg-panel px-3 py-1 text-sm text-fg hover:text-accent`, focus ring `ring-accent`, min height 28px.
- Contexts present: "Connect to a cluster" / "Pick a kubeconfig context to see its pods." / **Choose a context**.
- None: "No Kubernetes contexts found" / "Add a kubeconfig file at the default location (~/.kube/config), then reload. To use KUBECONFIG instead, set it and restart k8x." / **Reload contexts**.
- Loading: a single muted line "Loading contexts…" (`role="status"`), no heading, no button.
- Titlebar: `banner-pill` "No cluster" is the only status text; the `ClusterBanner` slot is empty; the statusbar shows no connection item.

## 6. Accessibility
- `nav` has a name; nav buttons are named by label alone; `<section aria-labelledby>` per section; search is `type="search"` with `aria-label`.
- Marks are presentation of the same text — accessible names unchanged.
- Empty-state CTA is a native `button`; "Loading contexts…" and "No settings match" are polite status regions.
- Reduced motion: no scroll animation (`behavior: "auto"`), switch transition under `motion-reduce:transition-none`.
