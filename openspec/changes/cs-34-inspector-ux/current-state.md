# CS-34 current state of the Inspector (audit of `6c35982`, 2026-11-23)

Read-only audit. Paths are under `ui/src/`. Line numbers are from the worktree and may drift. Cluster text and fixture values are DATA; no secret-looking values are quoted here.
Two inspectors exist: the Pod one (`InspectorView`, target `pod/<name>`) and the generic one (`ObjectInspector` + `object/ObjectBody`, target `obj/<gvr>@<name>`) used for Service, ConfigMap, Secret and every other kind.

## 1. Shell

| Aspect | Today | Ref |
|---|---|---|
| Mount | Activity kind `inspector` in the RIGHT dock zone (`renderZone("right")`), docked or overlay with a `DockRail` | App.tsx:6046-6073, renderZone App.tsx:5550, inspector branch App.tsx:4992-5150 |
| Width | Fixed Tailwind `w-95` = 95 x 0.25rem = 23.75rem, about 380 px (no `--spacing` override in index.css). Approved width was 400 px default / 300 px min (cs-21 ui-ux.md:40). Drift of about 20 px. | App.tsx:6060, :6067 |
| Resize | None. Right-zone resize was deferred as P2 with a "drag handle + dblclick reset" follow-up (cs-21 ui-ux.md:188). `MainSplit` only splits the main group (separator MainSplit.tsx:96-111). | - |
| Pod header | `h2` mono name + Refresh + Copy name + Topology toggle + fetched-at label, all inside the view | InspectorView.tsx:305-371 (Copy name :337-342, Refresh :360) |
| Generic header | Kind label (`text-xs muted`) over `h2` mono name; `role="toolbar" aria-label="Object actions"` holding injected actions + Close X | ObjectInspector.tsx:260-281 |
| Generic actions | Open YAML (`y`), Copy name, `ResourceActions` (Delete etc.) injected by App; ConfigMap and Secret sections add their OWN Refresh | App.tsx:5018-5045, ConfigMapSection.tsx:226, SecretSection.tsx:363 |
| Tabs | Generic panel shows an Overview/Topology tablist only when a topology is supplied; Pod uses a toggle button instead | ObjectInspector.tsx:282-304 |
| Navigation | NO back/forward. `InspectorHistory` is a metrics chart, not navigation. What exists: one preview tab (CS-26-4), dedupe focuses an existing tab, and row-follow retarget after 150 ms when a move key changes the table selection (never opens a closed panel). Owner links resolve via the discovery index (OQ-l). | App.tsx:3566-3600, :3647-3660, :3686-3705 |
| Open | Row click / `Enter` = open without stealing focus; `d` = open and focus `inspector-view`; Service: `resource.portForwardService` opens the Service inspector, nothing is forwarded until Start | App.tsx:3566, :4462; keybindings.ts:67-69 |
| Close | Generic: Esc anywhere in the panel (ObjectInspector.tsx:147-152) or X (:274). Pod: NO Esc handler and no X inside the view (no `Escape`/`onClose` in InspectorView.tsx); it closes only through the right-zone tab close button `Close <title>` (shell/TabStrip.tsx:408). Docked panel never closes on outside click or second row click (cs-21 ui-ux.md:173-174). | - |
| Keys (table focus) | `Enter` open, `d` describe (open+focus), `y` edit YAML, `l` logs, `s` shell, `Shift+F` port-forward, `r` refresh. Inside the inspector only `Esc` (generic). No keys for Refresh, Copy name or section collapse. | keybindings.ts:63-73 |
| Frame a11y | Pod root `role="region"`, `aria-label`, `tabIndex=-1`, `aria-busy`, `overflow-auto` (InspectorView.tsx:621-632). Generic root `tabIndex=-1`, focus ring `focus-visible:ring-1 ring-accent` (ObjectInspector.tsx:255-258). | - |

## 2. Per-kind section tables

States legend: L loading, E error, Em empty, F forbidden, D deleted, T truncated. "n/h" = not handled (no code found).
Generic-panel states: invalid-target alert, loading skeleton, error via the shared `errorText` + Retry (ObjectInspector.tsx:158-232). Forbidden and deleted have no dedicated copy: cs-21 ui-ux.md:126 specified "This <kind> no longer exists", but that string is absent from ObjectInspector and ObjectBody (it only exists in port-forward code), so D is n/h and F falls into generic `errorText`.

### 2.1 Pod (`InspectorView.tsx`, one describe snapshot; sections render in this order)

| # | Section | Component:line | Renders | Interactions | States |
|---|---|---|---|---|---|
| 1 | Header | InspectorView.tsx:305-371 | Pod name, fetched-at/source label | Refresh, Copy name (+status), Topology toggle | L skeleton :182-193, E `ErrorFrame` :196-218 with Retry |
| 2 | Summary grid | :374-403 | Status, QoS, Node, Pod IP, Controlled by, Service account, Phase, Host IP, Priority, Created | Owner link opens inspector | missing values omitted |
| 3 | Usage | InspectorUsage.tsx:95-130, :250-283 (`h3` Usage) | CPU/memory tables per container | Retry | L, E+retry, unavailable, T |
| 4 | History | InspectorHistory.tsx:~523+ | Picker, window radiogroup, metric tablist, chart | picker, radios, tabs | L, E, Em |
| 5 | Containers | :426-520 | One card per container: image, state, restarts, ports, resources | none beyond text | n/a |
| 6 | Pod spec | InspectorPodSpec.tsx:294-295 | Volumes, mounts, probes, scheduling | none | L, E, Em, T |
| 7 | Config refs | InspectorPodConfig.tsx:400-436 (chevron toggle) | ConfigMap/Secret refs and env, lazy on expand; Secret values masked | expand, Refresh, Reveal/Hide/Copy per key | L, E, Em ("references no ConfigMaps or Secrets"), F per key |
| 8 | Conditions | :545-558 | Condition chips | none | Em: hidden |
| 9 | Labels | :559-571 | Label chips | none | Em: hidden |
| 10 | Annotations | :572-585 | Annotation chips | none | Em: hidden |
| 11 | Events | InspectorEvents.tsx:188-230, mounted :586 | Heading `Events (N . W warnings)`, newest first, Warning = icon + word + tone | Retry | L, E, Em ("No events found - Kubernetes keeps events for about 1 hour by default."), T |
| 12 | Topology | :594 | Topology panel | toggle | L, E |
| 13 | Notes | :607-616 | last-applied note, truncated note | none | - |

### 2.2 Service (generic: `ObjectBody.tsx`)

| # | Section | Component:line | Renders | Interactions | States |
|---|---|---|---|---|---|
| 1 | Header | ObjectInspector.tsx:260-281 | Kind label, name, toolbar | Open YAML, Copy name, Delete, Close | L, E+Retry, D n/h |
| 2 | Overview (row snapshot) | ObjectInspector.tsx:237-245 | Printer columns from the list row | none | only when a snapshot exists |
| 3 | Metadata | ObjectBody.tsx:~622-730 | Name, namespace, UID, created, labels, annotations, owners | owner link; text selectable | T "too large" :606; unreadable :596 |
| 4 | Service ports / forward | ObjectBody.tsx:251-518; entry App.tsx:4458-4467 | Type, selector, cluster IP, port rows `name port/proto -> targetPort`; active forwards show `localhost:N` | Header "Port-forward" button, port-row button opens popover (Start/Cancel), Copy, Stop | idle, active, ended, cap reached (8), disabled reasons (UDP, ExternalName, no selector), no ports, error per IpcError.kind |
| 5 | Generic sections | ObjectBody.tsx:731-749 | Kind-specific rows | none | - |
| 6 | JSON | ObjectBody.tsx:775-780 | Raw object JSON block | selectable | - |
| 7 | Events | object/ObjectEvents.tsx:104-170 (h3 :166), mounted ObjectBody.tsx:789 | Events list | Retry | L, E, Em, T |

### 2.3 ConfigMap (generic + `ConfigMapSection.tsx`)

| # | Section | Component:line | Renders | Interactions | States |
|---|---|---|---|---|---|
| 1-3 | Header, overview, Metadata | as 2.2 | - | - | - |
| 4 | Data | ConfigMapSection.tsx:211-226 (mount ObjectBody.tsx:754-774; `h3` Data :216) | Key rows, values wrapped in `pre`, 2 KiB expand, truncated badge | section Refresh, per-value Copy, Expand value | L skeleton :124, E alert + Retry :134-141, Em "No data keys in this ConfigMap.", T :153, F/D via IpcError code 403/404 |
| 5 | JSON, Events | ObjectBody.tsx:775-789 | as 2.2 | - | - |

### 2.4 Secret (generic + `SecretSection.tsx`)

| # | Section | Component:line | Renders | Interactions | States |
|---|---|---|---|---|---|
| 1-3 | Header, overview, Metadata | as 2.2 | - | - | - |
| 4 | Data | SecretSection.tsx:341-363 (`h3` Data :349), `useSecretReveal` | Type chip; key rows with a fixed-width mask and byte size; value only after reveal | Reveal/Hide, Copy (aria-disabled until reveal), section Refresh, collapse | L :277, E :287-294, Em, T :306; per row: binary, too large, 403, not found, invalid, throttled, revealing |
| 5 | JSON (masked note) | ObjectInspector.tsx:220 `object-inspector-masked`; ObjectBody.tsx:775-780 | Raw JSON with data masked | selectable | - |
| 6 | Events | as 2.2 | - | - | - |

## 3. Binding decisions already approved

1. **Secret masking and reveal** (cs-24 ui-ux.md:47-56, :196; ui-shell.md section 9.4): values masked by default on every surface; fixed-width mask that does not leak length; size from `byteLen`; one key at a time, NO "Reveal all" (B12); reveal is the audited command `secret.reveal` (`agentAllowed:false`, no keybinding, UI button only); no global mask-off setting; the value never appears in tooltip, `title`, `aria-label`, `data-*`, route, history, logs or console; a hidden row keeps no value in the DOM.
2. **Auto-hide and re-mask** (cs-24 ui-ux.md:58-69, :179; `lib/configData/useSecretReveal.ts:23` `REVEAL_TTL_MS = 30_000`): re-mask on Hide, 30 s timer, unmount, object/target switch, Refresh, stale/disconnect, section collapse and tab change; stale reveal responses are dropped by a per-key generation; throttle 30/min/window; the hint "masks again in 30 s" is proposed copy (U8).
3. **Clipboard** (cs-24 ui-ux.md:56, :180, :223, :227; `lib/clipboard.ts` uses `navigator.clipboard.writeText`, no capability): Secret Copy is `aria-disabled` with an `aria-describedby` hint "Reveal the value first to copy it" until an audited reveal; masked values never reach the clipboard; clipboard auto-clear is OUT of scope; ConfigMap per-value Copy is approved (B30); Copy name takes the name from the activity target, not from cluster text (ui-shell.md section 23 item 4, line 511).
4. **ConfigMap and Secret are read-only** (cs-21 ui-ux.md:176-178; cs-24 feature section 8): no in-place edit; YAML is the edit path (`y`, Open YAML). NOTE: CS-24 superseded the CS-21 design "key chips + hint 'Read-only. Open YAML to see values'": values are now shown in the panel (2 KiB expand, per-value Copy). Do not bring chips-only back. Empty states offer only Refresh (accepted deviation U5, checklist item 6).
5. **Events** (cs-08b ui-ux.md:48-67, :211, :268): wire order, newest first, no client re-sort, no paging or filter; heading `Events (N . W warnings)`; Warning = icon + word + tone, never colour alone (D3); neutral truncation sentence; empty copy as in 2.1 row 11. Pod places Events after Annotations (kubectl describe order, last block).
6. **Panel behaviour** (cs-21 ui-ux.md:173-175, :188): docked right zone; closes only by Esc or X, never by outside click or a second row click; arrow keys retarget after 150 ms and never open a closed panel; one preview tab; Esc refocuses the row; toolbar `aria-label="Object actions"`; width 400 px default / 300 px min, resize deferred.
7. **Port-forward entry** (cs-25 ui-ux.md:6-8, :55-62, :90-107): Service section only; entries are (a) the port-row description button, (b) the header "Port-forward" button, (c) registry command `resource.portForwardService` (`agentAllowed:false`, `mutating:true`, no default keybinding); popover with Local port field, Enter = Start, Esc = Cancel, focus returns to the origin; no "Open" in v1; cap 8 per window disables every row with a reason; active forwards also appear in `PortForwardList`.
8. **Untrusted content** (ui-shell.md section 9.1-9.3): cluster text as React text only, via `displayText`/`sanitizeStripped`; no `dangerouslySetInnerHTML`; no remote images; icons are inline SVG with `aria-hidden` and a text label (checklist 11).

## 4. Observed UX problems (checklist = `docs/agent/ui-quality-checklist.md`)

| # | Problem | Evidence | Checklist |
|---|---|---|---|
| P1 | Two section-heading styles. Pod sections use `h3` `font-medium text-muted`; ObjectBody, ObjectEvents, ConfigMap and Secret use `text-xs font-medium uppercase tracking-wide text-faint`. Same role, different tone, case and size. | InspectorEvents.tsx:226, InspectorUsage.tsx:279, InspectorPodSpec.tsx:295, InspectorView.tsx:547/561/574 vs ObjectEvents.tsx:166, ObjectBody.tsx:180/220/406/623/733/776, ConfigMapSection.tsx:216, SecretSection.tsx:349 | 3, 8 |
| P2 | Two header patterns and two action sets. Pod: inline buttons `border px-2 py-0.5 hover:text-accent`; generic: kind label + toolbar with `hover:text-fg` and a Close X. Pod has no Open YAML, Delete or Close in the view; Esc works only in the generic panel. Neutral buttons hover to accent, against "accent only for primary/selection/state". | InspectorView.tsx:330-363 vs ObjectInspector.tsx:260-281, :147-152 | 2, 3, 15 |
| P3 | Redundant Refresh and Copy. The generic header has no Refresh while ConfigMap and Secret each carry a section Refresh; Pod Refresh reloads the describe while Usage and Config refs have their own retry/refresh. Copy name exists in two placements. | ConfigMapSection.tsx:226, SecretSection.tsx:363, InspectorPodConfig.tsx:400-436, InspectorView.tsx:360 | 3, 18 |
| P4 | Hierarchy and density on Pod. About 13 sections in one scroll at about 380 px, in kubectl-describe order; Events (the most actionable block when a pod fails) is almost last; Status and Phase sit side by side; Conditions, Labels and Annotations are separate blocks; container cards sit between History and Spec; no sticky header, no section jump or collapse (only Config refs collapses). | InspectorView.tsx:374-403, :406-616 | 18, 13 |
| P5 | Redundant labels. The generic header shows a kind label above the name and Metadata repeats name/namespace; Pod summary repeats Status and Phase; ConfigMap/Secret `h3` "Data" sits inside a region already named "ConfigMap data"/"Secret data". | ObjectInspector.tsx:263-269, ObjectBody.tsx:~623, InspectorView.tsx:374-403, ConfigMapSection.tsx:212-216 | 18 |
| P6 | Missing and inconsistent states. No deleted state in the generic panel (spec says "This <kind> no longer exists", not implemented); forbidden is generic `errorText` except Secret rows; empty states offer only Refresh (accepted U5); Pod, generic and ConfigMap/Secret errors use three frame variants. | ObjectInspector.tsx:158-232; cs-21 ui-ux.md:126; InspectorView.tsx:196-218 | 6, 10 |
| P7 | Width drift and no resize. Shipped about 380 px vs approved 400 px; at that width the Service port row (description + chip + Copy + Stop) and the Pod key/value grid (`7rem + 1fr`) are tight; no way to widen. | App.tsx:6060, InspectorView.tsx:186 | 13 |
| P8 | Weak scanning of Service ports. Each port row is one wide button; the active state is a trailing chip; port, protocol and target are not column-aligned. | ObjectBody.tsx:251-518 | 8, 18 |
| P9 | Inconsistent spacing and containers. Pod body `p-3 gap-3 text-xs` with bordered container cards; generic header `px-3 py-2` and body `p-3`; Metadata has no card. | InspectorView.tsx:303, ObjectInspector.tsx:259-262 | 3 |
| P10 | A11y gaps. Pod panel has no Esc/close; no shortcut to jump between sections; not every Pod section was verified as a named landmark. Strengths: live regions for Secret and port-forward, `aria-describedby` on disabled Copy, `aria-busy` on skeletons, focus ring from tokens. | InspectorView.tsx:621-632, cs-24 ui-ux.md:185-186 | 15 |
| P11 | Prose blocks (empty and error text) have no `ch` max-width. | InspectorEvents.tsx empty copy, ObjectBody.tsx:596/606 | 20 |

## 5. Design tokens used (ui/src/index.css; dark `@theme` at :9-26, light overrides at :179-194)

| Token | Dark | Light | Inspector use |
|---|---|---|---|
| `--color-bg` | #0d1015 | #ffffff | app background |
| `--color-bg2` | #12161d | #f6f8fa | secondary surface |
| `--color-panel` | #161b23 | #f0f3f6 | `bg-panel` retry buttons, cards |
| `--color-panel2` | #1b212b | #e8ecf0 | active/selected |
| `--color-border` | #252c38 | #d0d7de | header rules, buttons, cards |
| `--color-border2` | #2e3644 | #afb8c1 | stronger border |
| `--color-fg` | #d9dee7 | #1f2328 | body text, names |
| `--color-muted` | #8b93a3 | #4f5862 | labels, button text, Pod `h3` |
| `--color-faint` | #808898 | #5a636d | generic section headings (>= 4.5:1 on all surfaces) |
| `--color-accent` | #4c8dff | #0a58c2 | focus ring, selected tab, hover on Pod buttons |
| `--color-ok` / `warn` / `err` / `info` | #3fb950 / #d29922 / #f85149 / #58a6ff | #17702f / #7d5200 / #b4232b / #0a5bb8 | status chips, Warning events, truncation (`text-warn`), error frames (`border-err/40 bg-err/10`) |
| `--color-prod`, `--color-ai`, `--color-group-*` | defined | defined | not used by the inspector sections |

Type scale (index.css:47-56): `text-2xs` 0.6425rem (10.3 px), `text-xs` 0.7225rem (11.6 px), `text-sm` 0.8125rem (13 px, body), `text-base` 0.9141rem (14.6 px), `text-lg` 1.0283rem (16.5 px); line-heights 1.4 / 1.4 / 1.45 / 1.5 / 1.5. The inspector uses only `text-xs` (bodies, headings, buttons) and `text-sm` (names, container titles).
Fonts: UI sans stack `-apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif` (body rule in index.css); the `mono` utility class for names, IDs, values and JSON (15 uses in InspectorView, 12 in ObjectBody).
Spacing: no custom `--spacing`; Tailwind default 0.25rem step. Common: `p-3`, `gap-2/3`, `px-2 py-0.5` (buttons), `px-3 py-2` (header), `w-95` (panel), `grid-cols-[7rem_minmax(0,1fr)]` (Pod key/value).
Shape and state: `rounded` + `border border-border` buttons; focus ring `ring-1 ring-accent`; error frames `border-err/40 bg-err/10`; contrast policy WCAG 2.2 AA in both themes (index.css.test.ts).
