# cs-21-nav-inspector — UI/UX

Companion to `feature.md`. Mockup: `mockup/index.html` (open in a browser; use the "state" selector bottom-right for loading/empty/error/deleted; `Ctrl+B` sidebar, `Ctrl+J` bottom dock, theme button top-right). Frozen interfaces: `design.md`. Pattern research: `docs/vi/research/freelens-ui.md` ("research §n" below). Foundations reused: `docs/vi/design/ui-shell.md` (§2.2 zones, §7 states, §8 theme, §9 untrusted, §10 a11y), `ui-quality.md`, DECISIONS #34 (no context in commands), #36 (SVG icons, no brand assets), #40 (typed delete confirm).

## 1. Shell layout

The page grid gains a **left column** (sidebar) next to the existing main/right zones. Bottom zone stays as built in CS-18a (aligned, not rebuilt).

```
+-----------------------------------------------------------------------------------------+
| TITLEBAR 40px  k8x  prod-eu-west > checkout > Pods         [Context][Namespace] v1.33.2 ● |
+-----------+-----------------------------------------------------+-----------------------+
| SIDEBAR   | MAIN zone                                           | RIGHT zone (panel)    |
| 232px     | [Pods · checkout] (tab strip, CS-18a)               | 400px (min 300)       |
| (rail 36) | Pods  6 items          Namespace [checkout v] [Filter]| Pod  web-7d9c… [y][c][d][x]|
| v Cluster | Name        Ready Status        Restarts Node  Age  | ---------------------- |
|   Nodes   | web-7d9c…   1/1   Running       0        a1    3d   | METADATA               |
|   Namesp. | worker-5f…  0/1   CrashLoop     14       a2    3d  <- selected, panel open  |
|   Events  | cache-0     1/1   Running       1        a1    12d  | POD                    |
| v Workl.  | …                                                   | EVENTS                 |
|   Pods *  |                                                     |                       |
| …         |                                                     |                       |
+-----------+-----------------------------------------------------+-----------------------+
| BOTTOM zone (Terminal / Logs tabs, CS-10/18a) — unchanged, toggled by Ctrl+J               |
+-----------------------------------------------------------------------------------------+
| STATUSBAR 24px  ● prod-eu-west connected · k8x 0.1 · mock data                           |
+-----------------------------------------------------------------------------------------+
```

Collapsed sidebar (`Ctrl+B`) and closed panel:

```
+----+--------------------------------------------------------------------------+
| ▯  | Pods  6 items                                  Namespace [..]  [Filter]  |
|rail| table uses the full width                                                |
+----+--------------------------------------------------------------------------+
```

- DOM order = tab order (CS-18a): titlebar → sidebar → main → right → bottom. Sidebar column exists only when `pinned !== null` (design.md App wiring 2).
- **Widths:** sidebar 232 px (rail 36 px); panel 400 px default, 300 px minimum, owned by the right zone (ui-shell §2.2: fixed until resize, P2). Main takes the rest (`min-width:0`). Below ~1100 px window width the sidebar starts collapsed and the panel is 320 px.

## 2. Sidebar tree

Component `Sidebar.tsx`, model `tree.ts` / `navState.ts` (design.md 21-1).

| Level | Content |
|---|---|
| Header | label "Resources" (`text-2xs`, uppercase, `faint`) + toggle button (`nav-toggle`) |
| Group | chevron + label (`fg`, 600). Order: **Cluster** (Nodes, Namespaces, Events) · **Workloads** (Pods, Deployments, DaemonSets, StatefulSets, ReplicaSets, Jobs, CronJobs) · **Config** (ConfigMaps, Secrets, ResourceQuotas, LimitRanges, HorizontalPodAutoscalers, PodDisruptionBudgets, PriorityClasses, RuntimeClasses, Leases, Mutating/ValidatingWebhookConfigurations) · **Network** (Services, Endpoints, EndpointSlices, Ingresses, IngressClasses, NetworkPolicies) · **Storage** (PVCs, PVs, StorageClasses) · **Access Control** (ServiceAccounts, ClusterRoles, Roles, ClusterRoleBindings, RoleBindings) · **Custom Resources** (Definitions + nested group per non-built-in API group, e.g. `cert-manager.io` > Certificates, Issuers, ClusterIssuers) |
| Item | indented label (`muted`), plural title (static, not the cluster's Kind string) |

- **Only served kinds** appear (listable discovery entry); empty groups are dropped. Counts: none.
- **Row:** 26 px high, `text-sm`; hover `panel`; **active** = `panel2` background + 2 px `accent` bar on the left + `fg` text + `aria-current="page"`. Accent is used only for the active marker and focus (ui-quality §2.1). Non-active items stay neutral.
- **Group toggle:** chevron rotates 90° (150 ms, state feedback only). Expanded/collapsed lives in `NavState` (memory only).
- **Active reveal:** changing the active tab calls `revealItem` (parent group opens); manual collapse of other groups is preserved.
- **Rail:** collapsed → only the toggle button (36 px column); no tree in the DOM (a11y: nothing hidden-but-focusable). Toggle label flips "Hide sidebar"/"Show sidebar", `aria-expanded` mirrors, title shows `Ctrl+B`.
- **No permission (Q-rbac):** a group whose API group cannot be listed (RBAC 403) renders with `faint` text, a right-aligned `warn` label "no permission", and one non-interactive child row "Not listable - ask a cluster admin" (tooltip: RBAC denied listing this API group). Custom Resources itself stays visible even if Definitions is denied.
- **Long labels:** single line, ellipsis, full text in tooltip. Group labels are cluster text (API group names): plain text only.
- **Keyboard (WAI-ARIA tree, `navKey`):** `↑↓` previous/next visible row · `Home`/`End` · `→` on a closed group expands, on an open group moves to first child · `←` on an open group collapses, otherwise moves to parent · `Enter`/`Space` item = open, group = toggle. Roving tabindex: exactly one `treeitem` has `tabIndex=0`. `Ctrl+B` anywhere toggles (registry `workbench.toggleSideBar`, 28th ID, `agentAllowed: true`).
- **Click item** → `registry.dispatch({...navRequest(item, currentNamespace), source:"menu"})`. Focus stays on the item (no focus theft when the tab opens).

## 3. Titlebar (visual hierarchy only)

No DOM, test id or behaviour change (Q-titlebar). Left: logo + breadcrumb (`muted`, last segment `fg` 600, `›`-style separators in `faint`). Right: context picker and namespace picker as two equal pills with a tiny uppercase label (`text-2xs`, `faint`) and mono value; env chip (PROD) stays on the context pill; server version in `faint` mono; connection state chip. Group spacing 8 px between pills, 12 px between logical groups; bottom border `border`. The mockup shows the target look.

## 4. List header and table

- **Header row** (above the table, inside the main zone): `h1` kind title (`text-lg`, 600) · count (`text-xs`, `faint`: `6 items`, or `3 / 6 items` while filtering) · spacer · namespace selector (only for namespaced kinds; cluster-scoped kinds omit it and the breadcrumb omits the namespace) · filter box with placeholder "Filter <Kind>…". Reuses `FilterBar`/count; only layout changes (design.md 21-1 item 6).
- **Table:** unchanged component (`ResourceTable`/`PodsTable`), row height as today, sticky header, `tabular-nums`, numeric columns right-aligned, error rows tinted (`tr.err`). New: selected row = `accent` at ~16 % + roving `tabIndex`; click selects **and** opens the panel.
- **Row interactions:** click = select + open/retarget · `↑↓` = move selection (panel retargets after 150 ms when open) · `Enter` = open · `Esc` (focus anywhere in panel) = close and refocus row · letter keys unchanged (`y`, `d`, …; other letters keep `notAvailableHint` in `ResourceTable`). Resize handles and buttons inside a row do not trigger open (design.md 21-2a).

## 5. Details panel

Component `ObjectInspector.tsx` (generic kinds) and the existing `InspectorView` (Pods). Right-zone activity `inspector`, `target = obj/<gvrKey>@<name>` (pods keep `pod/<name>`), remounted on target change (`key` = activity id).

### 5.1 Header and toolbar

```
+--------------------------------------------------------------+
| DEPLOYMENT  web                       [YAML] [Copy] [Delete] [x] |
+--------------------------------------------------------------+
```

- `object-inspector-kind` (`text-xs` uppercase `faint`, = `kindLabel`) + `object-inspector-name` (mono 600, ellipsis, tooltip = full name).
- Toolbar `role="toolbar" aria-label="Object actions"`: **Open YAML** (activity `yaml`, main zone, = `y`) · **Copy name** · **Delete…** (namespaced kinds only; `ResourceActions`, typed `delete` confirm, DECISIONS #40; disabled with reason when not allowed) · **Close** (`object-inspector-close`). Delete is destructive-toned (`err`) on hover/focus only. All are 26 px icon buttons with `aria-label` and tooltip. No Edit in panel (research §7c "Avoid": edit without explicit mode). Cluster-scoped: Delete absent (Q-delete-cs).
- Overflow: toolbar never exceeds 4 icons; nothing else is added in CS-21.

### 5.2 Body structure

Sections: title (`text-xs`, uppercase, `faint`, bottom border) then rows. Row = two columns `116px | 1fr` (`kv`), label `muted`, value `fg`; value wraps with `overflow-wrap:anywhere`; chips mono `text-xs` on `panel` with `border`, ellipsis, tooltip = full text. Values from cluster are capped (`OVERVIEW_VALUE_MAX=512` in 21-2a; chip 128, tree string 512 in 21-2c). Sections after Metadata are separated by 14 px.

**Metadata (all kinds, first)** — exact row order:
1. Created (`3d ago (2026-11-13 09:14 UTC)`)
2. Deleted (only when `deletionTimestamp` set; `warn`)
3. Name (mono)
4. Namespace (omitted for cluster-scoped)
5. Labels (chips, first 3 + "+N more")
6. Annotations (chips, first 2 + "+N more"; `last-applied` excluded here)
7. Finalizers (chips or "—")
8. Controlled By (`Kind name`, a button styled as link → `view.showResource {gvr, select}`; plain text if owner kind is not served)
9. Collapsed "Show UID, resourceVersion, managed fields" (`details`): UID, resourceVersion, managed fields (one line each), last-applied configuration.

**Pod:** Status (chip tone by phase; D3 never colour-only) · Node · Pod IPs · Service Account · QoS Class · Restarts · Containers (one card each: name, state chip with restart count, Image mono, Ports, Requests, Limits; init containers first, labelled) · Conditions (chips, False = disabled style) · Volumes. Reuses `InspectorView` + `InspectorPodSpec`; section order of the existing view is kept where it already matches. *Events* section uses the existing `InspectorEvents`.

**Deployment:** Replicas (`2 desired, 2 updated, 2 ready, 0 unavailable`) · Strategy · Selector · Conditions · ReplicaSets · Pods (links).

**Service:** Type · Cluster IP(s) · Ports (one row per port) · Selector · Session affinity · Endpoints. (LB ingress shown only for LoadBalancer, after Ports.)

**ConfigMap:** Keys (chips). Values are not shown in the panel (read-only; YAML tab shows them). Hint text "Read-only. Open YAML to see values."

**Secret:** Type · notice block (lock icon, "Secret values are hidden. Only key names are shown.") · Keys (chips). No values, no lengths, no reveal, no copy-value.

**Node:** Conditions (chips; Ready=False in `err`) · Taints · Addresses · OS · Kubelet · Runtime · Capacity · Allocatable.

**Generic / CRD (e.g. Certificate):** *Summary (printer columns)* one row per column · Conditions (from `status.conditions`, chip tooltip = type, reason, message, time) · `spec` tree · `status` tree. Tree = `details`/`summary` nodes with chevron, first level open, nested closed; leaves are `key | value` mono; arrays `[n]`, objects `{n}`. Caps: depth 6, 200 nodes per tree (then "… N more"), string 512 chars, `managedFields` excluded. Never auto-link; values rendered via text nodes.

**Events (all kinds, last):** newest first; each event: message (Warning prefixed "Warning:" and `warn` colour — text + colour), meta line `Type · Reason · xN · age`. Empty: "No events found." Truncated: "Showing latest 200 events."

### 5.3 States

| State | Panel frame |
|---|---|
| Loading | header real (kind + name known from row), body = skeleton rows in section shape (same shimmer as table) |
| Error | `role="alert"` message (what + why + next step from `IpcError.kind`) + `object-inspector-retry` |
| No permission | alert "You are not allowed to read <kind> <name> (forbidden)", no Retry loop |
| Object deleted | centred "This <kind> no longer exists" + Close; toolbar keeps only Close |
| Invalid target | `object-inspector-invalid` alert, nothing loaded |
| Manifest masked | `object-inspector-masked` text |

## 6. Tokens, type scale, theming

- **Only existing tokens** from `ui/src/index.css`: surfaces `bg/bg2/panel/panel2`, `border/border2`, text `fg/muted/faint`, state `accent/ok/warn/err/info`; no hex outside `@theme`. Chrome (sidebar, titlebar, panel header, dock) on `bg2`; content (table, panel body) on `bg`.
- **Type scale (existing steps only):** `text-2xs` 10.3 px (group labels, picker labels), `text-xs` 11.6 px (section titles, chips, meta), `text-sm` 13 px (body, rows), `text-lg` 16.5 px (list title). Mono for names, IPs, images, YAML, chips.
- **Radii** 4 px (chips, icon buttons), 6 px (inputs, pills, cards). No shadows.
- **Motion:** chevron rotate and colour changes 150 ms; skeleton shimmer; `prefers-reduced-motion` removes motion only (existing global rule).
- **Light/dark:** both themes via tokens; contrast per `index.css.test.ts` (text tokens ≥ 4.5:1 on all surfaces). `warn` text in light is `#7d5200` (already AA). The mockup defines the same values and honours `prefers-color-scheme` plus a manual toggle.
- **Icons:** inline SVG, 14 px, 1.6 stroke, `currentColor`, `aria-hidden` (DECISIONS #36); new glyphs needed: chevron, sidebar toggle, doc/YAML, copy, trash, x, lock, logs, terminal.

## 7. Accessibility

- Sidebar: `<nav aria-label="Resources">` → `role="tree" aria-label="Resource types"` → `treeitem` with `aria-expanded` (groups), `aria-level`, `aria-current="page"` (active). Roving tabindex. Focus ring = global `:focus-visible` accent outline (offset −2 px inside rows).
- Table: selected row `aria-selected`; one row tabbable; focus returns to the row on panel close.
- Panel: `<section aria-label="Inspector">`, toolbar `role="toolbar"` with labelled buttons, `Esc` closes, errors `role="alert"`. Opening via mouse does not move focus away from the row; opening via `Enter` moves focus to the panel heading (so SR users hear it); closing restores the row.
- Focus order: titlebar → sidebar → main (filter, table) → right panel → bottom dock.
- Status is never colour-only (text + chip/prefix). Touch target ≥ 24×24 (WCAG 2.5.8).
- Cluster text: `textContent` only, no HTML, no links, bidi/control characters stripped (`sanitizeLogText`), full value in tooltip and copy.

## 8. Reused vs new

| Element | Reused | New / changed | Interface (design.md) |
|---|---|---|---|
| Sidebar tree | `Icon` SVG, tokens | `Sidebar.tsx` | `SidebarProps {tree,state,activeId,onState,onOpen}`; `buildNavTree`, `navRequest`, `activeNavId`, `NavState`, `navKey` (21-1) |
| Sidebar toggle command | registry | `workbench.toggleSideBar` `Ctrl+B` | registry ID 28 (planner `[red]` at 21-1 kickoff) |
| Titlebar | `Breadcrumb`, `ContextPicker`, `NamespacePicker` | CSS hierarchy only | none |
| List header | `FilterBar`, count | layout only | none |
| Row open | `PodsTable`, `ResourceTable` | `openOnClick?`, `onRowAction?`, `onSelectionChange?` | design.md 21-2a "Tương tác hàng" |
| Panel shell | right zone, activity model | `ObjectInspector.tsx` | `ObjectInspectorProps`, `lib/inspect/object.ts` (`objectInspectorTarget`, `parseObjectTarget`, `objectRefOf`, `overviewRows`) |
| Toolbar actions | `ResourceActions`, yaml activity | YAML/Copy buttons | `actions` prop, `resource.openInspector`/`resource.editYaml` with `gvr?` |
| Pod section | `InspectorView`, `InspectorPodSpec`, `InspectorEvents` | none | — |
| Metadata + kind sections + CRD tree + Events | `sanitizeLogText` | components in 21-2c | `resource_object_view` / `resource_object_events` (21-2b) |
| Bottom dock | existing bottom zone | none | — |

## 9. Deliberate deviations from FreeLens (research doc)

| Topic | FreeLens | k8x CS-21 | Why |
|---|---|---|---|
| Hotbar / cluster avatar column, sidebar cluster header | present (§1.2) | none; cluster/namespace in titlebar pickers | DECISIONS #34 window-pinned context; one cluster per window |
| Nodes, Namespaces, Events as top-level sidebar items | top-level | grouped under **Cluster** | frozen `tree.ts`; fewer top-level rows, matches proposal group list |
| Favorites/pin, drag-to-reorder, persisted expand state | yes (§1.2) | none; in-memory state | research §7a "Avoid" (#2983); persistence needs Zone A (Q-persist) |
| Sidebar keyboard | none (§1.2, §6) | full WAI-ARIA tree | research §7a "Adapt" |
| Hide sidebar | not possible (#1401) | rail collapse + `Ctrl+B` | research §6 |
| Empty CR group on RBAC denial (#2677) | empty | visible "no permission" state | research §7a (CRD) |
| Panel placement | overlay-ish drawer, closes on outside click | **docked** right zone; closes only by Esc/X | maintainer ruling; research §7c "Adapt" (accidental close) |
| Click on same row | toggles panel closed | keeps open | docked panel; Esc/X are the close actions |
| ↑↓ selection | n/a | retargets open panel, 150 ms debounce | maintainer ruling; avoids request per row |
| Panel edit | ConfigMap/Secret always editable (#3016) | read-only, no edit mode in CS-21 | research §7c/§7d "Avoid" |
| Secret | base64 shown, per-key reveal | **no values, no reveal** | maintainer ruling, security |
| ConfigMap | Monaco editor per key | key chips only; YAML tab for values | no editor dependency; read-only |
| CR details | printer columns only, no spec/status | printer columns + Conditions + collapsible spec/status tree | research §4.3, §7d "Adapt" |
| Pod container | no Logs/Shell in card (§4.3) | optional per-container Logs/Shell (mockup only, §10) | research §7d "Adapt" |
| Toolbar | Edit, Delete, extras | YAML, Copy, Delete (namespaced) | research §7c "Adapt": few icons |
| Count in list header | not confirmed | "n items" / "n / total" | research §7b "Adapt" |
| Column resize, multi-select, bulk delete | present/requested | unchanged from existing tables (no change in CS-21) | out of scope |

## 10. Open points for maintainer review (not blockers)

1. **Per-container Logs/Shell buttons** in the Pod card appear in the mockup because research §7d suggests them. The frozen 21-2c scope reuses `InspectorView`; adding them would be a small extra dispatch of existing logs/terminal commands. Default if no decision: **not in CS-21**.
2. **Panel width:** fixed 400 px (min 300) because right-zone resize is P2. A drag handle with double-click reset (research §3) is listed as a follow-up.
3. **Focus on open via Enter** moves focus into the panel heading; via click it stays on the row. Confirm this split.
4. **Sidebar item labels** use static plural titles (not the cluster's Kind string) per `tree.ts`.
