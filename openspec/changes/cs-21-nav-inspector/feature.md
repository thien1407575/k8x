# cs-21-nav-inspector — Feature description

- Surfaces: **UI** (Tauri desktop app and the browser demo in fixture mode). One new IPC pair in slice 21-2b (`resource_object_view`, `resource_object_events`); everything else is UI-only.
- Companion docs: `ui-ux.md` (concrete layout, sizes, a11y, component mapping), `mockup/index.html` (clickable static mockup for review), `proposal.md` (slices, "Đã chốt" rulings of 2026-11-16), `design.md` (frozen interfaces), `docs/vi/research/freelens-ui.md` (layout patterns only — no FreeLens brand, colours, icons or assets; DECISIONS #36).
- Language note: the maintainer-facing proposal is Vietnamese; this file and `ui-ux.md` are English (`docs/agent/` convention).

## 1. Goal

Today the only ways to reach a resource type are the command palette, goto, `Alt+←/→`, the breadcrumb and the tab strip. The Inspector opens only for Pods and only with Enter. Every other kind has no Inspector at all.

After CS-21 an operator can:

1. See **every resource type the cluster serves** in a left sidebar and open it with one click or the keyboard.
2. **Click a row** (any kind) and see its details in a **docked right panel** while the table stays visible.
3. Read a consistent panel: **Metadata first, kind-specific section, Events last**.

## 2. Users and stories

| As a… | I want… | So that… |
|---|---|---|
| Operator on a prod cluster | to browse by resource type without remembering palette commands | I find ConfigMaps, Nodes, CRDs quickly |
| Developer debugging a pod | to click a row and see status, node, containers and events next to the list | I do not lose my place in the table |
| Keyboard-first user | tree navigation in the sidebar, `↑↓` + `Enter` in the table, `Ctrl+B` to hide the sidebar | I never need the mouse |
| User of a restricted cluster | a clear "no permission" message when I cannot list custom resources | I do not think the sidebar is broken |
| Security-minded user | Secret values never shown, cluster text never rendered as HTML or links | the IDE cannot leak or be tricked by cluster content |

## 3. Behaviour per slice

Slices merge independently (proposal §Slice). "Acceptance" is in plain language; the machine-checkable scenarios are in `specs/nav-inspector/spec.md`.

### 21-0 — Demo fixtures (no user-visible change in the real app)

- The browser demo (`pnpm -C ui build && pnpm -C ui preview`, fixture mode) shows a realistic cluster: ~22 kinds across core, apps, batch, networking, rbac, storage and `cert-manager.io`; two namespaces; Normal and Warning events; Secrets already masked.
- **Acceptance:** each later slice can be reviewed by the maintainer in the browser; fixture data never appears in the Tauri build; all fake values are `example.com`, `10.0.x.x` or `.svc`/`.local`.

### 21-1 — Sidebar navigation

- **Shown only when connected.** Before a cluster is connected there is no sidebar.
- **Contents.** A tree: Cluster (Nodes, Namespaces, Events) · Workloads · Config · Network · Storage · Access Control · Custom Resources. Only kinds the server serves appear; a group with no served kind disappears. Custom Resources has *Definitions* plus one sub-group per non-built-in API group (for example `cert-manager.io` > Certificates).
- **No counts** next to items (counts need a list call per kind; follow-up).
- **Click an item** → the corresponding table opens in the main area, or the existing tab is focused (no duplicate tab). Namespaced kinds use the window's current namespace (`All namespaces` stays all). Cluster-scoped kinds ignore the namespace. Navigation never changes the cluster or context (DECISIONS #34).
- **Active item** is highlighted and its group is opened automatically when the active tab changes.
- **Group header** click or `←/→` expands/collapses. State is kept for the session only.
- **Collapse:** the header button or `Ctrl+B` (new command `workbench.toggleSideBar`, registry ID 28) shrinks the sidebar to a thin rail; the table gets the width. Focus is not stolen.
- **Keyboard (tree semantics):** `↑↓` move, `Home`/`End`, `→` expand or enter group, `←` collapse or go to parent, `Enter`/`Space` open item or toggle group. Exactly one row is in the tab order.
- **No permission:** if the cluster refuses to list custom resources, Custom Resources stays visible and says "no permission" (with a short explanation) instead of disappearing.
- **Window narrower than ~1100 px:** the sidebar starts collapsed to the rail.
- **Titlebar:** only visual hierarchy changes (spacing, typography, separators). Same controls, same behaviour, same test ids.
- **List header:** kind title and item count on the left; namespace selector and filter box on the right (namespaced kinds only show the selector). Behaviour of the filter is unchanged.
- **Acceptance:** from a fresh connect, a user reaches Deployments, Nodes and a CRD kind by sidebar alone (mouse or keyboard); pressing the same item twice does not open a second tab; `Ctrl+B` toggles; screen reader announces a tree with expanded state.

### 21-2a — Docked panel for every kind (overview + YAML)

- **Single click on a row** (Pods or any resource table) selects it and opens the panel in the right zone, or **retargets** it if already open. Clicking the selected row again keeps it open.
- **Keyboard:** `↑↓` move the selection only; if the panel is already open it follows after a 150 ms pause (fast scrolling does not fire a request per row). `Enter` opens. Existing letter keys (`y` YAML, `d`, logs, delete, …) work as before. `Esc` closes the panel and returns focus to the row.
- **Docked, not overlay:** the table stays visible and usable. The panel closes only by `Esc` or the X button — clicking elsewhere does **not** close it.
- **Panel content in this slice:** header (kind + name), toolbar, an overview taken from the row (columns shown as label/value rows), and the object's manifest as read-only YAML. Works for cluster-scoped kinds (Nodes, Namespaces, …).
- **Toolbar:** *Open YAML* (the same tab as pressing `y`), *Copy name*, *Delete…* for namespaced kinds (typed confirmation exactly as today, DECISIONS #40), *Close*. Cluster-scoped kinds have **no Delete** in CS-21.
- **Secret:** manifest shows keys with every value masked and a note "Secret values are hidden". There is no reveal action.
- **Switching object:** the panel is rebuilt each time the target changes, so nothing from the previous object (scroll, expanded sections) leaks into the next.
- **Acceptance:** click Deployment row → panel with YAML; ↑↓ with panel open changes it after a short pause; Esc closes; Node panel has no Delete; Secret never shows a value.

### 21-2b — Backend for the panel (Zone B, no new UI)

- Two read-only commands: the object as compact JSON (Secret masked, size capped, `truncated` flag) and its events for **any** kind including cluster-scoped (looked up by involved object kind and name across namespaces, at most 200).
- **Acceptance:** Secret values do not appear in JSON or events; malformed or hostile names are rejected without a request; over-size or over-count responses are flagged `truncated`, not crashed. Reviewed by `security-reviewer`.

### 21-2c — FreeLens-style panel body

Order inside the body is always **Metadata → kind section → Events**.

- **Metadata:** Created (age + timestamp), Deleted (only if terminating), Name, Namespace, Labels and Annotations as chips with "+N more", Finalizers, Controlled By (a link that opens the owner's table with the owner selected), then UID / resourceVersion / managed fields / last-applied collapsed by default.
- **Kind sections:** Pod (status, node, IPs, service account, QoS, containers, conditions — reuses the existing Pod inspector), Deployment (replicas, strategy, selector, conditions, ReplicaSets, Pods), Service (type, cluster IP, ports, selector, endpoints), ConfigMap (key names only), Secret (key names only, values hidden), Node (conditions, taints, addresses, OS/kubelet, capacity, allocatable).
- **Any other kind / CRD:** printer-column summary, Conditions, then a **collapsible tree of `spec` and `status`** (depth, node count and string length are capped; nothing is auto-linked).
- **Events:** newest first, Warning highlighted, "No events found." when empty, cap 200 with a "showing latest 200" note when truncated.
- **Text safety:** every cluster string is plain text — no HTML, no links, length-capped with the full value in a tooltip.
- **Acceptance:** each listed kind shows its section; a Certificate shows printer columns plus spec/status tree; a Warning event is visually distinct; a 300-character label value does not widen the panel.

## 4. States (all slices)

| State | Behaviour |
|---|---|
| List loading | skeleton rows in table shape; count shows "loading…" |
| List empty | message naming the kind and namespace + next step (switch namespace / clear filter) |
| List error | message "what broke, why, next step" + Retry; panel unaffected |
| Panel loading | skeleton sections, header already shows kind + name |
| Panel error | inline alert with Retry; header/toolbar remain |
| No permission (sidebar) | Custom Resources visible, "no permission" label |
| No permission (panel) | "You are not allowed to read this object" + the row stays selected |
| Object deleted while open | panel shows "no longer exists" + Close; last known name kept |
| Invalid target | alert, nothing is loaded |
| Not connected | no sidebar, no panel |

## 5. Out of scope (CS-21)

Helm; metrics/charts and Cluster Overview dashboard; kind-specific sections beyond the list in 21-2c (StatefulSet, DaemonSet, Job, CronJob, PVC/PV, Ingress, RBAC…); counts in the sidebar; favorites/pin; drag-to-reorder sidebar; Secret reveal; editing in the panel; bulk delete; right-click context menus; saving sidebar/panel layout across app restarts (needs CS-07 / Zone A); Delete for cluster-scoped kinds; panel resize by dragging.

## 6. Follow-ups

1. Persist sidebar/group state and panel width (CS-07, Zone A settings change).
2. Delete for cluster-scoped kinds (separate Zone B change).
3. Per-kind sections for the remaining built-in kinds.
4. Sidebar counts, favorites, resizable panel width.
5. Revisit Secret reveal only with an explicit security design.
6. Optional per-container Logs/Shell buttons in the Pod section (shown in the mockup only; needs maintainer decision, see `ui-ux.md` §10).
