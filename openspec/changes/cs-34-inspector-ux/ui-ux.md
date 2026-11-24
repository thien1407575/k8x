# cs-34-inspector-ux — UI/UX

Sources: `proposal.md`, `current-state.md` (P1..P11), `feature.md`, `docs/vi/research/freelens-ui.md` §3/§4/§7/§8, `docs/vi/design/ui-quality.md` §2.9 + §7, `docs/agent/ui-quality-checklist.md`, `ui-shell.md` §7/§9/§10, approved designs CS-21, CS-24, CS-25, CS-08b, tokens in `ui/src/index.css`. Order follows ui-quality §2.9: token plan (§1), shared frame (§2), wireframes (§3), interactions (§4), consistency review (§5), self-critique (§6), deviations (§7), Inspector settings (§8), resolved questions (§9); the mockup (`mockup.html`) is built after all of this and only illustrates it. Notes layer in the mockup uses markers `S<n>` = section of this file, `P<n>` = current-state problem. Fake data only.

Placement is unchanged: Activity `inspector` in the RIGHT dock zone (CS-21), opened by row click / `Enter` / `d`; no new activity, route, command or keybinding. Default width 400 px (CS-21 value; shipped drift of about 380 px is a fix, P7), min 320 px.

## 1. Token plan (no new tokens)

| Role | Token (dark / light) | Use |
|---|---|---|
| Panel surface | `--color-bg` (#0d1015 / #ffffff) | inspector body |
| Chrome surface | `--color-bg2` (#12161d / #f6f8fa) | header, sticky jump bar |
| Raised surface | `--color-panel` (#161b23 / #f0f3f6) | container cards, value blocks, chips, menus |
| Hover / selected | `--color-panel2` (#1b212b / #e8ecf0) | row hover, active jump chip, pressed button |
| Border | `--color-border` (#252c38 / #d0d7de); strong `--color-border2` (#2e3644 / #afb8c1) | section rules, cards, buttons; border2 for input and menu edges |
| Text primary / secondary / tertiary | `--color-fg` / `--color-muted` / `--color-faint` | values and names / section headings and button text / k/v labels, counts, hints (faint is >= 4.5:1 on all surfaces) |
| Accent | `--color-accent` (#4c8dff / #0a58c2) | focus ring, active jump chip marker, primary button (Port-forward Start only), link hover. Never decorative |
| Status | `--color-ok`, `--color-warn`, `--color-err`, `--color-info` | chips and states, always icon + text (D3); error frame `border-err/40 bg-err/10` |
| Not used | `--color-prod`, `--color-ai`, `--color-group-*` | not part of the inspector |

Type roles (existing scale only; `--text-*` in index.css):

| Role | Size | Weight | Family | Colour |
|---|---|---|---|---|
| Inspector title (resource name) | `text-sm` 13 px | 600 | mono | fg |
| Section heading | `text-xs` 11.6 px | 600, sentence case, no uppercase | UI sans | muted |
| Label (k/v key, hint) | `text-xs` | 400 | UI sans | faint |
| Value | `text-xs` | 400 | UI sans; mono for names, IPs, images, ports, keys, config values | fg |
| Chip / count / byte size | `text-2xs` 10.3 px | 500 | UI sans; numbers tabular | muted or status |
| Prose (empty, error, hints) | `text-xs` | 400 | UI sans | muted, `max-width: 80ch` |

Spacing (Tailwind 4 px step, compact, DECISIONS #9): panel padding 12 px (`p-3`); section gap 12 px; row gap 4-6 px; k/v grid `7rem` label column + `minmax(0,1fr)`; controls at least 24 px high (WCAG 2.5.8); header 2 rows (about 64 px); radius `rounded` (4 px). Borders 1 px. Motion: 150 ms colour/opacity only; chevron rotation is state feedback; scroll-to-section uses smooth scrolling unless `prefers-reduced-motion`.

New tokens: none. The mockup defines two local aliases (`--radius`, `--mono`) that mirror existing Tailwind/`.mono` values.

## 2. Shared inspector frame (all kinds; fixes P1, P2, P3, P5, P9, P10)

```
┌ InspectorFrame (role=region, aria-label "<Kind> <name>") ─────────────────────────┐
│ InspectorHeader (not scrolling)                                                    │
│  row 1  [kind icon] web-7d9f-abcde [copy]                        [refresh][⋮][x]   │
│  row 2  (ns demo) (● Running) 3d      [Logs][Shell][Open YAML]   <- primary actions │
│ SummaryStrip   Ready 1/1 · Restarts 0 · Node ip-10-0-1-5 · 10.0.2.14 · Burstable   │
│ ┌ SectionJumpBar (sticky top:0, nav aria-label "Sections") ───────────────────────┐│
│ │ Containers  Events 2!  Usage  Config  Spec  Conditions  Metadata                ││
│ └─────────────────────────────────────────────────────────────────────────────────┘│
│ InspectorScroll (the single scroll area)                                           │
│  [v] Containers 1                                      <- SectionHeading (button)   │
│      ... section body ...                                                          │
│  [>] Usage                                                                         │
└────────────────────────────────────────────────────────────────────────────────────┘
```

**Header (fixes P2, P3, P5).** Row 1: kind icon (inline SVG, `aria-hidden`), name (mono, one line, ellipsis, full value in `title`), Copy-name icon button (`aria-label="Copy name"`; name comes from the activity target, ui-shell §23 item 4). Right group: Refresh icon button (the only Refresh in the panel; reloads the object and every lazy section; re-masks every Secret value), overflow menu (`aria-haspopup="menu"`), Close X. Row 2: namespace chip, one kind-specific chip, age; then primary actions. The kind label is NOT repeated as text above the name; the icon plus the region label carry it (item 18).
- Kind chip: Pod = state (icon + text, e.g. Running, CrashLoopBackOff); Service = type (ClusterIP); Secret = type (Opaque, kubernetes.io/tls); ConfigMap = none.
- Primary actions (visible, text + icon): Pod `Logs`, `Shell`, `Open YAML`; Service `Port-forward` (CS-25 entry), `Open YAML`; ConfigMap/Secret `Open YAML`. At most three; one verb each (item 17). `Logs`/`Shell` here use the default container; per-container buttons are on the cards.
- Overflow menu: `Delete`, plus `Show topology` on Pod. Destructive item uses err tone with icon + text. Delete opens the existing confirm flow (not redesigned).
- Close: X button plus `Esc` anywhere inside the panel, on every kind including Pod (closes P10 gap); focus returns to the originating row.
- Neutral buttons use border + muted text; hover is `panel2` background, NOT accent (P2). Accent is reserved for focus ring and the one primary action in a popover.

**Summary strip (fixes P4, P5).** One flex-wrap line of 3-5 `label value` pairs right under the header, `text-xs`; no caption repeats a chip. Facts per kind are in §5. Values that are links render as links (§4).

**Section order rule.** (1) what the user came for: the kind's primary content (Containers / Ports / Data); (2) what explains problems: Events (always second-ish, right after the primary content, kubectl-describe order is not followed because Events is the most actionable block on failure, P4); (3) diagnostic detail: Usage, Config & env, Pod spec, Endpoints, Connection, Conditions; (4) Metadata (labels, annotations, owner, UID, created); (5) Raw JSON (masked for Secret). Empty sections still show their heading with the empty line (item 6), except init containers (hidden when none).

**Section heading (one style; fixes P1).** A real `<button aria-expanded aria-controls>` spanning the row: chevron SVG (rotates 90 deg), title (`text-xs` 600 muted, sentence case), count chip, optional right-aligned status text (e.g. `2 warnings` with icon). Bottom border `border`. Body indented by nothing; card content uses `panel`.

**Key/value grid.** `grid-template-columns: 7rem minmax(0,1fr)`, label faint, value fg, `min-width:0`, values wrap with `overflow-wrap:anywhere`; long single values (image digest, UID) truncate with full value in `title` and a Copy button. When the panel is narrower than 360 px the grid stacks (label above value) via a container query. At 520 px and wider the summary strip and container cards use two columns.

**Collapse behaviour (decision).** Each section collapses via its heading. State is per `kind + section id`, shared across objects of the kind, persisted as UI preference when `inspector.rememberCollapsed` is on (default; section 8). Defaults: open = primary content, Events, Metadata; open = Environment (Pod); collapsed = Usage, Pod spec, Conditions (auto-open when any condition is False), Connection, Raw JSON. Reason: Freelens only remembers a toggler for two blocks; users who always hide Spec should not re-collapse on every Pod. Exceptions: a section never collapses state that matters for safety: collapsing Secret Data re-masks every key (CS-24), and a hidden section keeps nothing sensitive in the DOM. Lazy sections fetch on first expand (CS-24 B14 rule kept).

**Section jump bar (decision: Pod layout A).** A sticky bar (`nav aria-label="Sections"`) of buttons, one per present section, horizontally scrollable at narrow widths, directly under the summary strip and sticky to the top of the scroll area (the header stays fixed above the scroll area; the strip scrolls away, the bar stays in reach). Click = expand if collapsed, scroll to the heading, move focus to the heading button. Scroll-spy marks the current chip with `aria-current="location"`, underline and weight (not colour alone). Warning count on the Events chip as `!` plus the number, text readable by AT. Kinds with up to 4 sections show the bar too, for one frame (consistency); it costs one 28 px row.

**States (one set; fixes P6).** Rendered inside the same frame so the header stays; the name in the header always comes from the target, not from cluster text.
```
loading        header skeleton, strip skeleton, 3 section skeletons of real shape, aria-busy, no spinner; shown from the first frame
error          err frame: "Could not load <kind> <name>." + one reason line (IpcError mapped) + next step. [Retry]. Header keeps Refresh, Close
forbidden      "You do not have permission to view this <kind>." + "RBAC denies get <resource> in <ns>. Ask a cluster admin." [Retry]; no data, no jump bar
deleted        status banner (role=status): "<name> was deleted. Last seen 12:04:07." Content stays as last snapshot, dimmed, read-only: Refresh/actions disabled with a reason; Secret data is dropped (nothing retained); [Close]
empty          per section, exact copy: Containers "No containers." (unreachable), Events "No events found - Kubernetes keeps events for about 1 hour by default.", Data "No data keys in this ConfigMap." (Secret: "...in this Secret."), Ports "No ports declared.", Endpoints "No endpoints. Check that the selector matches running pods.", Labels/Annotations "None"
```
Error copy is what broke + why + next step mapped to `IpcError.kind` (item 10). Stale/disconnected: content dims, "stale, updated 2m ago", every revealed value re-masks (CS-24); not redrawn here.

## 3. Wireframes (ASCII; widths about 400 px)

Legend: `[Btn]`, `(chip)`, `[v]` open, `[>]` collapsed, `▓` skeleton. Frame header/strip/jump bar are as in §2 and abbreviated after the first wireframe.

### 3.1 Pod — Layout A: single scroll + sticky jump bar (default; setting `inspector.podLayout`)
```
┌ InspectorFrame ─ Pod ─────────────────────────────────────────┐
│ [P] web-7d9f-abcde [cp]                    [refresh][⋮][x]    │ header row 1
│ (demo) (! CrashLoopBackOff) 3d  [Logs][Shell][Open YAML]      │ row 2
│ Ready 1/2 · Restarts 14 · Node ip-10-0-1-5 · 10.0.2.14 · Burst│ SummaryStrip
│ Containers 2  Events 3!  Usage  Config  Spec  Conditions  Meta│ SectionJumpBar (sticky)
│ ─────────────────────────────────────────────────────────────│
│ [v] Containers 2                                              │
│  ┌ ContainerCard ───────────────────────────────────────────┐│
│  │ web (! Waiting: CrashLoopBackOff)         [Logs] [Shell] ││
│  │ Image      registry.example.com/web:1.4.2 [cp]           ││
│  │ Restarts   14 · last: Error, exit 1, 2m ago              ││
│  │ Ports      http 8080/TCP  metrics 9100/TCP               ││
│  │ Resources  cpu 100m / 500m · mem 128Mi / 256Mi           ││
│  │ Probes     liveness · readiness                          ││
│  └──────────────────────────────────────────────────────────┘│
│  ┌ ContainerCard ─ sidecar ─────────────────────────────────┐│
│  │ proxy (v Running)                         [Logs] [Shell] ││
│  └──────────────────────────────────────────────────────────┘│
│ [v] Events 3 · 2 warnings                                     │
│  (! Warning) BackOff  Back-off restarting failed container 2m │
│ [v] Environment 13 · 4 secret   (see 3.1a)                    │
│ [>] Usage    [>] Pod spec                                     │
│ [>] Conditions 3/4 true                                       │
│ [v] Metadata                                                  │
│  Owner  ReplicaSet web-7d9f ->   Labels (app=web)(tier=fe)    │
└───────────────────────────────────────────────────────────────┘
```
### 3.1a Pod — Environment section (maintainer request 2026-11-23)
Replaces the earlier "Config & env" refs list. Position: third (after Events), **open by default**. Goal: read every variable of every container in place, without opening YAML or the referenced ConfigMap/Secret.
```
│ [v] Environment 13 · 4 secret                                 │
│  Values come from the pod spec, ConfigMaps and the downward   │
│  API. Secret values are hidden: reveal one at a time (30 s,   │
│  audit log); Copy works after Reveal.                         │
│  migrate (init)                              2 variables      │
│  DB_HOST       postgres.demo.svc                      [Copy]  │
│                Value in pod spec                              │
│  DB_PASSWORD   ••••••••                     [Reveal] [Copy]x  │
│                Secret db-creds -> · key password              │
│  web                                         9 variables      │
│  LOG_LEVEL     info                                   [Copy]  │
│                ConfigMap app-config -> · key LOG_LEVEL        │
│  POD_IP        10.0.2.14                              [Copy]  │
│                fieldRef status.podIP                          │
│  FEATURE_X     Not set  (! Key missing) ConfigMap             │
│                feature-flags has no key FEATURE_X (optional)  │
│  envFrom ConfigMap feature-flags -> prefix FLAG_              │
│  FLAG_NEW_UI   on                                     [Copy]  │
│  envFrom Secret registry-auth ->                              │
│                (! No permission) names and values unknown     │
│  Mounted as files                                             │
│  /etc/tls      Secret web-tls -> · container web · read-only  │
└───────────────────────────────────────────────────────────────┘
```
Rules:
- Grouped per container in spec order (init, main, sidecar); each group shows its variable count. Row = name (mono), value, source line (kind + link to the object + key, or `fieldRef`/`resourceFieldRef` path, or "Value in pod spec").
- Values resolved for display: literal, ConfigMap key, downward API (fieldRef / resourceFieldRef, resolved from the Pod object). `envFrom` is expanded into one row per key with the prefix applied, under an `envFrom <Kind> <name>` line.
- **Secret-sourced values** (`secretKeyRef` and keys from `envFrom secretRef`) are masked and follow the CS-24 rules exactly: Reveal one value at a time across the whole inspector, auto-hide after 30 s, each reveal audit-logged, Copy disabled until revealed, re-mask on Refresh, collapse, kind/object switch, close and deletion. The value is fetched only on Reveal (never prefetched, never cached in UI state after hide).
- Missing key: `Not set` + warn chip "Key missing"; if not optional, the chip text is "Key missing — container cannot start" (matches CreateContainerConfigError). RBAC denies `get` on the referenced ConfigMap/Secret: row shows "No permission" chip; for `envFrom` the names are unknown, so a single explanatory row is shown.
- ConfigMap/Secret volume mounts listed under "Mounted as files" (mount path, source link, container, read-only); file contents are not shown here (open the object).
- Layout B: the "Config" tab becomes "Env".
- Data needs (for task-planner): ConfigMap values via the existing generic get (CS-24); Secret value per key via the existing CS-24 reveal command (Zone A path, audited), extended to accept a reference from a Pod; no new dependency.

### 3.2 Pod — Layout B: tabs (user option in Settings › Inspector)
```
│ (header, strip as in A)                                       │
│ [Overview] [Containers 2] [Env]    [Events 3!]   <- tablist   │
│ ─────────────────────────────────────────────────────────────│
│ Overview: Conditions, Metadata (labels, annotations, owner),  │
│           Usage                                               │
│ Containers: cards as in A, then Pod spec (volumes, probes)    │
│ Env: Environment section (3.1a)                               │
│ Events: list (tab label shows warning count with "!")         │
```
Trade-offs: B shows about 5 blocks at once with no long scroll and a stable position for Events, but hides content (Ctrl+F, "where is X"), needs a tabpanel per kind (the other three kinds have 4-6 sections and would use one tab or inconsistent chrome), and the Secret reveal rule "re-mask on tab change" (CS-24) then fires on every tab switch. A keeps one scroll, one frame for all four kinds.

### 3.3 Service
```
│ [S] web [cp]                               [refresh][⋮][x]    │
│ (demo) (ClusterIP) 12d       [Port-forward][Open YAML]        │
│ Cluster IP 10.96.14.7 · Ports 2 · Endpoints 2/3 ready         │
│ Ports  Endpoints 3  Connection  Events  Metadata  Raw JSON    │
│ [v] Ports 2                                                   │
│   name     port       target      action                      │ column header (text-2xs faint)
│   http     80/TCP  -> 8080        [Port-forward]              │
│   metrics  9100/TCP -> metrics    (Forwarding -> localhost:18080) [Copy][Stop]
│   dns      53/UDP  -> 53          UDP is not supported        │
│ [v] Endpoints 3                       Selector (app=web)      │
│   10.0.2.14  (Ready)    web-7d9f-abcde ->   ip-10-0-1-5       │
│   10.0.2.15  (Ready)    web-7d9f-fghij ->   ip-10-0-1-6       │
│   10.0.2.16  (Not ready) web-7d9f-klmno ->  ip-10-0-1-5       │
│ [>] Connection   [v] Events 0   [v] Metadata   [>] Raw JSON   │
```
Endpoints needs data not in the panel today (OQ-34-3); without it the section is the Selector chips plus "Pods matching" absent, and the strip drops `Endpoints`.

### 3.4 ConfigMap
```
│ [C] app-config [cp]                        [refresh][⋮][x]    │
│ (demo) 5d                                [Open YAML]          │
│ Keys 3 · Size 4.3 KiB · Binary 1                              │
│ Data 3  Events  Metadata  Raw JSON                            │
│ [v] Data 3                                                    │
│  LOG_LEVEL                                  4 B        [Copy] │
│  ┌ pre ─────────────────────────────────────────────────────┐ │
│  │ info                                                     │ │
│  └──────────────────────────────────────────────────────────┘ │
│  app.properties                       3.9 KiB          [Copy] │
│  ┌ pre (first 2 KiB) ───────────────────────────────────────┐ │
│  └──────────────────────────────────────────────────────────┘ │
│  [Expand value]                                               │
│  logo.png   binary, 12,288 bytes (not shown)                  │
```
### 3.5 Secret (Opaque)
```
│ [K] db-creds [cp]                          [refresh][⋮][x]    │
│ (demo) (Opaque) 5d                       [Open YAML]          │
│ Keys 3 · Size 61 B                                            │
│ Data 3  Events  Metadata  Raw JSON                            │
│ [v] Data 3                                                    │
│  username   ••••••••   8 B      [Reveal]  [Copy] disabled     │
│  password   ••••••••   17 B     [Reveal]  [Copy] disabled     │
│  Values are hidden. Reveal one key at a time; every reveal is recorded.
│ after Reveal: ┌ fake-password-123 ┐ masks again in 30 s [Hide][Copy]
```
### 3.6 Secret (kubernetes.io/tls)
```
│ [K] web-tls [cp]                           [refresh][⋮][x]    │
│ (demo) (kubernetes.io/tls) 5d            [Open YAML]          │
│ Keys 2 · Size 2.1 KiB                                         │
│ Data 2  Certificate*  Events  Metadata  Raw JSON              │
│ [v] Data 2                                                    │
│  tls.crt  ••••••••  1.2 KiB  [Reveal] [Copy] disabled         │
│  tls.key  ••••••••  0.9 KiB  [Reveal] [Copy] disabled         │
│ [v] Certificate*   (PROPOSAL - OQ-34-4, needs a decision)     │
│  Subject CN=demo.example.com · Issuer ... · Valid ... · SANs  │
```
Derivability: today the panel only receives key names and `byteLen`; values come only through audited per-key `secret.reveal`. Subject, issuer, validity and SANs need the certificate bytes parsed, so they are NOT derivable from existing non-secret metadata. The only no-IPC source is cert-manager annotations (`cert-manager.io/common-name`, `.../alt-names`, `.../issuer-name`, when present), which do not include expiry. The Certificate section is therefore a proposal behind OQ-34-4 and is drawn dashed and labelled in the mockup.

## 4. Interactions

**Keyboard and focus order.** DOM order = tab order: header (Copy name, Refresh, primary actions, overflow, Close) -> jump bar (one tab stop, arrow keys move between chips; `Home`/`End`) -> sections in order (heading button, then controls in the body). Focus ring `ring-1 ring-accent` from tokens, visible on every control. `Enter`/`Space` toggles a heading. `Esc`: closes an open menu or popover first (focus back to its trigger), else closes the panel. Opening from a row never steals focus (CS-21); `d` focuses `inspector-view`. No new global keybinding. Optional `Alt+1..9` section jump inside the panel when `inspector.sectionShortcuts` is on (default off; section 8).

**Copy.** Copy name (header), image, Service port, ConfigMap value, Secret revealed value (only after reveal). Feedback: button label stays, a polite live region announces "Copied <what>", and a short toast "Copied" appears at the panel bottom for 1.5 s (text, not colour). Masked values never reach the clipboard.

**Secret reveal / auto-hide (unchanged from CS-24).** Reveal one key; value as text in a bordered block; `masks again in 30 s` countdown; Hide, 30 s, Refresh, collapse, target or kind switch, unmount all re-mask; no Reveal all; Copy `aria-disabled` with `aria-describedby` hint until revealed; announcements in a persistent live region ("<key> revealed. It will be hidden in 30 s.", "<key> hidden.").

**Pod containers.** Each card header carries `Logs` and `Shell` for that container (new vs today, where Logs/Shell are only row keys `l`/`s`). `Logs` is enabled for every container (init too); `Shell` is disabled with a visible reason for init containers and containers not running ("Container is not running"). Both reuse the existing commands with the container as argument (no new IPC; implementer confirms the commands accept a container, OQ-34-7 covers port forward). Restart count and last termination are text; waiting reason is the state chip text.

**Service ports.** One row per `spec.ports`: columns name | port/protocol | target | action; numbers tabular and mono. Action cell states follow CS-25: idle `Port-forward` button; starting `Starting...`; active `Forwarding -> localhost:N` + Copy + Stop; ended `Ended: <reason>` + Restart + Dismiss; disabled reason as visible text with `aria-describedby` (UDP/SCTP, ExternalName, no selector, cap 8). Click `Port-forward` opens the CS-25 popover (Local port field focused, `Enter` Start, `Esc` Cancel, focus returns to the button). Header `Port-forward` opens the same popover with a port picker (radio group).

**Related-object links.** Rendered as underlined text with a small arrow icon, a real `<button>` (or link role) with `aria-label="Open <kind> <name>"`: owner (Pod -> ReplicaSet), node (Pod -> Node), ConfigMap/Secret refs in Config & env (Pod -> ConfigMap/Secret), endpoint pod and node (Service -> Pod/Node). Click retargets the inspector (same tab, CS-21 retarget rules); no back/forward in this change (OQ-34-8). Names are cluster text, shown as plain text.

**Resize.** A 4 px drag handle on the panel's left edge, `role=separator aria-orientation=vertical`, arrow keys +-16 px, double-click resets to 400; the value is the `inspector.width` setting (section 8). Layout is container-based and holds 320-640 px.

## 5. Consistency review (element x kind)

| Element | Pod | Service | ConfigMap | Secret |
|---|---|---|---|---|
| Header icon + name + Copy name | same | same | same | same |
| Header row 2 chip | state | type | none | type |
| Refresh (one, in header) | yes | yes | yes | yes, re-masks |
| Primary actions | Logs, Shell, Open YAML | Port-forward, Open YAML | Open YAML | Open YAML |
| Overflow | Delete, Show topology | Delete | Delete | Delete |
| Close X + Esc | yes (new) | yes | yes | yes |
| Summary strip | Ready, Restarts, Node, IP, QoS, Age (age in header) | Cluster IP, Ports, Endpoints | Keys, Size, Binary | Keys, Size |
| Jump bar | yes | yes | yes | yes |
| Primary section | Containers | Ports | Data | Data |
| Events section | 2nd | 3rd | 2nd | 2nd (3rd with Certificate) |
| Section heading style | one | one | one | one |
| Metadata (labels, annotations, owner, UID) | yes | yes | yes | yes |
| Raw JSON | no (Open YAML) | collapsed | collapsed | collapsed, masked |
| Per-item actions | container Logs/Shell | port forward | value Copy | Reveal, Hide, Copy |
| Empty / loading / error / forbidden / deleted | one set | one set | one set | one set (data dropped on deleted) |
| Related links | owner, node, config refs | pods, nodes | none | none |

Differences are intentional and content-driven only; frame, headings, states, collapse and copy feedback are shared. Raw JSON for Pod is dropped because `Open YAML` exists and Pod already has the richest structured view (OQ-34-9).

## 6. Self-critique against `ui-quality-checklist.md` items 1-21

1. Long strings: names, image digests, UIDs truncate with `title` + Copy; Secret stays masked in title/copy. **Pass.**
2. Accent only for focus, current jump chip, primary popover action, link hover: **Pass** (links are fg underlined, accent on hover only).
3. Reuses shell affordances; new styles (jump bar chip, section heading button, summary strip) justified as the frame fix. **Pass with 3 new patterns (§7).**
4. No modal; popover/menu via portal in the build, focus target named. **Pass.**
5. Interactive states: default/hover/focus-visible/active/disabled listed in §4 and shown in the mockup; disabled reasons are visible text. **Pass.**
6. Skeleton matches shape; empty copy names a next step (Refresh, check selector, read Events). Empty ConfigMap offers only Refresh (accepted U5). **Pass.**
7. Motion 150 ms state only; reduced motion keeps colour changes. **Pass.**
8. Token scale only; mono only for names/IDs/values; numeric columns tabular and right-aligned (ports, sizes). **Pass.**
9. Cluster text selectable; chrome `user-select:none`; masked stays masked. **Pass.**
10. Buttons name actions; error copy has what/why/next. **Pass.**
11. Inline SVG, `aria-hidden`, text label or `aria-label`; no emoji. **Pass.**
12. Contrast: only tokens already verified in both themes. **Pass (EVD later).**
13. 200% zoom and min width: container queries, `min-width:0`, stacking below 360 px, panel min 320 px. **Pass (verified in mockup slider 320-640).**
14. Scrollbar/selection/caret themed from tokens (global, unchanged). **Pass.**
15. Keyboard-only: every action reachable; live regions for reveal, copy, forward; status = icon + text. **Pass (EVD later).**
16. Token plan precedes wireframes; no new tokens. **Pass.**
17. One verb per action: Copy, Refresh, Reveal, Hide, Delete, Open YAML, Port-forward, Stop. **Pass.** Note: Port-forward vs "Forward" in CS-11 dialog title; use "Port-forward" throughout.
18. No repeated labels: no kind text above the name, no "Status" caption on the state chip, no "Data" label inside a "Data" region (the heading is the label), strip omits Namespace/Name. **Pass.**
19. Numbered markers: none in the UI; the Notes layer numbers are design annotations, not product UI. **Pass.**
20. Prose capped at 80ch (empty, error, hints). **Pass (candidate; code check later).**
21. Build-time self-critique: required of the implementer, screenshots both themes. **Deferred (EVD, DECISIONS #32).**

Mockup re-read against 16-21 (done before finishing): removed a "Name:" caption from Pod strip, removed a numbered label from the Notes legend in the UI chrome, capped all prose blocks at 80ch, kept the verb "Port-forward" in all three entry points.

## 7. Deviations

From Freelens (patterns only): adopt a sticky header and jump-nav (Freelens has neither), persisted collapse by kind+section (Freelens: none), restart count visible (Freelens hides it), per-container Logs/Shell (Freelens has none), per-port forward button (adopted), Secret masked with per-key Reveal AND Hide (Freelens: no Hide), Copy returns only revealed value (Freelens copies decoded while hidden: avoided), ConfigMap binary keys by name (Freelens ignores), links from refs (Freelens none), Esc/X close only (Freelens also closes on outside click: avoided). Not adopted: in-panel editing, Monaco per value, key sorting, URL param deep link (out of scope).

From prior approved designs:
1. CS-21 (panel): Esc and X now also on the Pod inspector; header gains primary actions and an overflow menu; default width restored to 400 px; resize handle proposed (was deferred P2).
2. CS-21 Metadata order: Events moves above Metadata and Pod Conditions/Labels/Annotations merge into Metadata and Conditions.
3. CS-08b: Pod Events position moves from last to second (content, copy and truncation unchanged).
4. CS-24: section-level Refresh removed (header Refresh does it and re-masks); the "Data" `h3` is the section heading; collapse persisted per kind (Secret still re-masks on collapse). Reveal/Copy/auto-hide rules unchanged.
5. CS-25: the port description is no longer the click target; an explicit `Port-forward` button per row replaces it (discoverability, aligned columns, P8). Popover, ended/disabled states, cap, header entry unchanged. Active row text becomes "Forwarding -> localhost:N".
6. CS-17 Usage/History: merged into one collapsed "Usage" section (content unchanged).

New patterns introduced (item 3): sticky jump bar, summary strip, collapsible heading button. All use existing tokens.

- **Pod Environment (3.1a)**: replaces the collapsed "Config & env" refs list with resolved values per container, open by default (maintainer request 2026-11-23). Secret values reuse the CS-24 reveal rules unchanged.

## 8. Inspector settings (maintainer 2026-11-23)

The maintainer asked that the layout choice and the other open preferences become user options in **Settings › Inspector**, with defaults = the recommendations below. The mockup shows a preview of that Settings group (left pane) and an overflow-menu entry "Inspector settings...". The former page-level layout and width controls of the mockup are removed.

| Key (`k8x-config` `SettingKey`) | Type | Default | Effect | Was |
|---|---|---|---|---|
| `inspector.podLayout` | enum `sections` \| `tabs` | `sections` (Layout A) | Pod uses 3.1 (single scroll + jump bar) or 3.2 (tabs). Switching re-masks any revealed value. | OQ-34-1 |
| `inspector.rememberCollapsed` | bool | `true` | Collapse state per kind + section is kept across objects and restarts (UI-state storage). Off: every object opens with the section defaults. A Reset button restores defaults. Secret Data / Environment still re-mask on collapse. | OQ-34-2 |
| `inspector.width` | int 320-640 | `400` | Panel width; dragging the edge writes it, double-click resets to 400. | OQ-34-5 |
| `inspector.serviceEndpoints` | bool | `true` | Service shows the read-only Endpoints section (EndpointSlices by label `kubernetes.io/service-name`). Off: Selector chips only, no extra fetch. If the generic read command cannot list EndpointSlices, the section ships later and the setting is hidden until then. | OQ-34-3 |
| `inspector.sectionShortcuts` | bool | `false` | `Alt+1..9` jumps to the nth section chip (Layout A) or tab (Layout B), only while focus is inside the inspector; the chips then carry `aria-keyshortcuts`. Off: Tab/arrows only. No global keybinding either way. | OQ-34-6 |
| `inspector.podRawJson` | bool | `false` | Pod gets a collapsed Raw JSON section like the other kinds. Off: Open YAML is the raw view. | OQ-34-9 |
| `inspector.keepDeletedSnapshot` | bool | `true` | Deleted-while-watching keeps the last Pod/Service/ConfigMap snapshot dimmed and inert. Off: the deleted banner plus "Last snapshot not kept". Secret values are never kept, whatever the value. | OQ-34-10 |

Implementation note: the keys extend the closed `SettingKey` enum in `crates/k8x-config/src/settings.rs` (Zone A schema change, Fable security review, same pattern as CS-H10 `terminal.windowsShell`), plus an "Inspector" group in the SettingsPanel (Zone C). Planned as its own slice after the frame slice.

**Not settings (decided 2026-11-23 per recommendation):**
- **OQ-34-11** Secret values in Pod Environment and Secret Data are always masked + Reveal per value (30 s, audited). This is a CS-24 security rule ("no global mask-off"), so it cannot be a user option.
- **OQ-34-4** TLS certificate summary: not in this change; a separate Zone A change (cert parse) later.
- **OQ-34-7** Logs/Shell per container: yes (reuse commands with a container argument). Pod container-port forward: deferred.
- **OQ-34-8** Back/forward between linked objects: deferred to a navigation change.

## 9. Resolved questions (history)

All OQ-34-n were answered on 2026-11-23: 1, 2, 3, 5, 6, 9 and 10 became the settings above (default = recommendation); 4, 7, 8 and 11 were decided per recommendation. Original recommendations:

- **OQ-34-1** Pod layout: A = single scroll with sticky section jump bar; B = tabs (Overview / Containers / Config / Events). **Recommendation: A**: one frame for all four kinds, no hidden content, no re-mask on tab change; revisit B only if Pod grows past about 10 sections.
- **OQ-34-2** Persist section collapse state per kind+section as a UI preference? **Recommendation: yes**, stored in existing UI-state storage, reset action in settings later; Secret Data still re-masks on collapse.
- **OQ-34-3** Service Endpoints section (ready/not-ready, node, pod link) needs EndpointSlice data not shown today; allow a read-only fetch? **Recommendation: yes, if the generic read command can list EndpointSlices by label `kubernetes.io/service-name`; otherwise defer and ship Selector only.**
- **OQ-34-4** TLS Secret certificate summary needs a backend cert parse of `tls.crt` (touches Secret value handling, Zone A, audit). **Recommendation: not in this change**; ship Type chip + masked keys; plan a separate Zone A change, optionally using cert-manager annotations meanwhile.
- **OQ-34-5** Panel width: default 400, min 320, max 640 or 50% of window, drag handle, double-click reset, persisted? **Recommendation: yes**, as its own slice after the frame; the frame already holds 320-640.
- **OQ-34-6** Keyboard shortcuts for section jump (e.g. `Alt+1..7`) and for Refresh in the panel? **Recommendation: no new global keys now**; Tab/arrows suffice.
- **OQ-34-7** Add Pod container-port forward buttons on the Pod ports row (CS-11 already exists), and confirm Logs/Shell accept a container argument. **Recommendation: Logs/Shell per container yes (reuse commands); Pod port forward defer.**
- **OQ-34-8** Back/forward after following related links? **Recommendation: defer** to a navigation change; the preview-tab model stays.
- **OQ-34-9** Drop Raw JSON from Pod and keep it collapsed for the other three? **Recommendation: yes**, Open YAML is the raw view.
- **OQ-34-10** Deleted-while-watching keeps the last snapshot dimmed (not Secret). **Recommendation: yes** for Pod/Service/ConfigMap so the user can read what vanished.
- **OQ-34-11** Pod Environment Secret values: masked + Reveal per value (CS-24 rules) or shown unmasked? **Recommendation: masked + Reveal** (consistent with CS-24 and the "Secrets never displayed by default" rule; one click per value).
