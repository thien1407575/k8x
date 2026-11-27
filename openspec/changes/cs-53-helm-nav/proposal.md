# CS-53 — Helm navigation

## Why
Critique §3 (Helm) and §3 Chrome: Helm replaces the whole main area through a `helmOpen` boolean in `App.tsx` (with a "Back to tabs" button), has no chevron in the sidebar, leaves a stale breadcrumb, and its empty state is a long paragraph without a CTA. Helm is the only feature that does not behave like the other kinds.

## What changes
1. **Helm is a tab** (`ActivityKind` `helm`): opens like any kind (click = open or activate the single Helm tab of the scope, not a preview tab — G1; Ctrl/Cmd+click and middle-click = new tab), is closable, reorderable, survives tab switching. The tab owns the scope (namespace / all) and the selected release; a pinned Helm tab is session-only (not persisted, G1). The `helmOpen` cover + "Back to tabs" button go away.
2. **Sidebar row** "Helm releases" with the same chevron affordance as the groups (mockup `Helm releases ›`).
3. **Breadcrumb** derived from the active tab, never stale: `namespace ▸ Helm releases [▸ release]`.
4. **Compact empty state**: title + one-line hint + "Show all namespaces" CTA (only when scoped).

## Out of scope
- Helm backend, inspector contents, rollback/uninstall flows (CS-33, CS-37, #40/#55 rules stay as they are; the uninstall dialog uses typed `delete` per #40 — not changed here).
- Release count badge on the sidebar row (mockup shows one; deferred, see Open questions).
- The list filter input shown in the mockup header.

## Already fixed / not in scope
- Helm entry exists (CS-33a), safe-cluster gating exists (CS-37). Helm demo fixture is CS-54's concern.

## Zone / risk
Zone C (UI only). No new dependencies, no IPC change, no `bindings.ts`, no Zone A/B file. Reviewer: Claude.

## Open questions
1. Tab key: one Helm tab per cluster+namespace scope (dedupe) or a single tab? **Decided (G1):** one per `(clusterId, namespace)` in `main`, found by `findHelmTab` (not `dedupeKey`); the release selection lives in `target` and changes via the helm-only `setHelmView` action (design §1a).
2. Release count badge on the sidebar row? Recommend: not in this CS (needs a list fetch while the tab is closed).
