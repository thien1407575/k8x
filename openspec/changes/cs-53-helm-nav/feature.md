# CS-53 — Feature: Helm navigation

**As a** cluster operator, **I want** Helm releases to open, switch and close like any other resource kind, **so that** I don't lose my place and the header always tells me where I am.

## Behaviour
- Click "Helm releases" in the sidebar → opens the Helm tab of that scope, or activates it if it exists (scope = namespace picker; not a preview tab). Re-scoping with "Show all namespaces" changes the tab's scope. Ctrl/Cmd+click or middle-click → a new tab.
- Selecting a release opens its inspector in the same tab; the breadcrumb gains the release name.
- Other tabs stay open while Helm is open; closing the Helm tab returns to another tab (no "Back to tabs").
- Breadcrumb: `namespace ▸ Helm releases [▸ release]`, always matching the active tab.
- No releases in a namespace: a short message and a "Show all namespaces" button.

## Acceptance (red tests)
- `ui/src/lib/shell/activity.helm.test.ts` — kind + tab title.
- `ui/src/lib/commands/breadcrumb.helm.test.ts` — breadcrumb.
- `ui/src/components/shell/Sidebar.helmNav.test.tsx` — label, chevron, new-tab gestures.
- `ui/src/components/helm/ReleasesTable.empty.test.tsx` — compact empty state + CTA.

Evidence deferred until the first demo (DECISIONS #32).
