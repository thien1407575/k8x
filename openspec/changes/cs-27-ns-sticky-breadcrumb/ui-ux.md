# UI/UX — cs-27-ns-sticky-breadcrumb

Visual reference: CS-26 mockup v6 (card "CS-27 fix", titlebar `kiri-k3s ▾`), https://claude.ai/artifact/TSfF4GbMPJkNeH2VqfbtNS — pending maintainer design approval.

## Titlebar

- Before: `[banner: kiri-k3s] kiri-k3s › shop › Pods › web-1`
- After: `[kiri-k3s ▾] shop › Pods › web-1`
- Banner = native `<button>`, accessible name `Change cluster: <name>`, same PROD accent / colours as today (design tokens only, no hex). Unbound window: plain text "No cluster", not a button.
- Click / Enter / Space on the banner → context picker (`workbench.switchContext {}`, source `menu`). Focus ring per existing tokens.
- Breadcrumb crumbs: namespace › kind › name. Each crumb keeps its current action. Hostile names render as text only.

## Navigation

- Sidebar / palette / Go to keep the sticky namespace; no visual namespace "jump" back to default.
- No new controls, no new copy except the banner aria-label.
