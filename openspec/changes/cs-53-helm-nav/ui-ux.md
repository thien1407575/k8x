# CS-53 — UI/UX

Visual reference: `mockup.html` in this folder (Helm views are NOT in `phase4-v1.html`). The top "Mockup controls" bar is mockup chrome, not product. Fixture data is illustrative.

| Area | Mockup state to look at |
|---|---|
| Sidebar row with chevron | any View; sidebar, "Helm releases ›" under Apps |
| Helm as a closable tab beside Pods | View=List; tab strip (no "Back to tabs") |
| Release list | View=List |
| Release detail (inspector, Values/Manifest/History) | View=Detail, Detail tab = Values / Manifest / History |
| Breadcrumb | List: `all namespaces ▸ Helm releases`; Detail: `… ▸ checkout-api`; Empty: `shop ▸ Helm releases` |
| Empty state | View=Empty |
| Safe cluster | Cluster=prod (safe), View=Detail: rollback/uninstall disabled with reason (#55) |
| Uninstall dialog | "Uninstall dialog" button: type `delete` (#40) |

Rules:
- Sidebar row keeps roving tabindex; chevron is decorative (`aria-hidden`); tooltip mentions Ctrl/Cmd+click for a new tab.
- Scope = the tab namespace: "Show all namespaces" / the all-namespaces checkbox re-scope the tab, so title and breadcrumb never lag the list. A plain sidebar click opens or activates the scope's Helm tab (no preview replace); Ctrl/Cmd+click opens another.
- Rollback / uninstall commands with no release selected: no action, the palette shows the reason "Select a release first" and the Helm list tab is activated (G1 re-review: no per-command disabled state, `helm.ts` is out of scope); the inspector buttons keep their own #55 reasons.
- Tab title: small line `helm`, main line scope or release name; neutral colour.
- Breadcrumb crumbs are buttons with hit target >= 24px; the last crumb has `aria-current="page"` and always matches the active tab.
- Empty state: centered icon + title + one hint line + one text CTA (only when scoped). No paragraph copy.
- Action buttons icon-only with `aria-label` + tooltip + visible focus ring (#57); uninstall keeps text (destructive).
- Tokens only from `ui/src/index.css` `@theme`; no new colours or dependencies.
