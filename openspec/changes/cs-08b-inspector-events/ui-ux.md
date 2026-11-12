# cs-08b-inspector-events — UI/UX

Companion to `feature.md` (behaviour B1–B12, exact copy, test index §3.1, architect rulings Q1–Q10 in its §9 — not repeated here). Foundation docs are cited, not restated: `docs/vi/design/ui-shell.md` §2.2 (zones), §3 (activity model), §5.2 row "Inspector (Describe + Events)", §6.3 (keybindings/when-clauses), §7 (state matrix), §9 (untrusted content), §10 (a11y), §16 (CS-08a update), and the appended "Cập nhật CS-08b-1 — Inspector pod: mục Events" (§19); `docs/vi/design/ipc-contract.md` §6.3 row CS-08b + §8 (security) + the appended "Cập nhật CS-08b-1" (§19). Appended section numbers may collide on rebase — the titles are the stable reference (feature.md §9.2 note 4). Visual reference: `docs/vi/design/k8x-ui-demo.html` (`inspector-pane` of the Workloads screen, `t-events` rows — a visual draft only, not a pixel or a11y spec, ui-shell.md §1). The demo shows Events as a **subtab** with a warn-count chip; that layout is **not** adopted — the frozen design (design.md §InspectorEvents, ui-shell.md §19, tests V1–V12) is a **section inside the describe content**, newest first, with the count in the heading.

Frozen identifiers/copy come from `design.md` §"Frozen interfaces", the committed stub headers (`InspectorEvents.tsx`, `InspectorView.tsx` prop doc, `events.ts`, `api.ts` block) and the acceptance tests at `8990aa6` + `5e70278`. Anything marked **proposed** below is this doc's design decision on the unpinned surface the design gate leaves open (DECISIONS #28 / design.md §Gate: event row layout, spacing, Events position relative to the describe sections, tone). No new frozen identifier is introduced; the collected proposals are listed in §9 for review. **Scope = CS-08b-1 only**; CS-08b-2 (volumes/mounts/probes/tolerations/nodeSelector/copy-name) is future work (feature.md §8).

## 1. Placement

- Activity `inspector` (closed enum, CS-18a) in the **right zone**, one pinned tab per pod, `target = "pod/<name>"` — all unchanged from CS-08a (ui-shell.md §16 item 3). The **Events section** (`InspectorEvents`) renders **inside** the describe content of `InspectorView`, below the describe sections (position: **proposed** after Annotations — last block, kubectl describe order; design.md §InspectorView delegates the position to this doc, feature.md §9.2 note 2). It mounts only once the first describe snapshot is shown (ui-shell.md §19 item 1; V1/V2).
- Entry points (unchanged — this change adds no keybinding, no command ID, no shell change):
  - Keyboard, pods grid focused (`tableFocus`): `Enter` (`resource.openInspector`) / `d` (`resource.describe`) open/focus the inspector tab (ui-shell.md §6.3/§16; CS-08a). From the inspector, `Tab` reaches the real buttons (Refresh, and the events Retry when present).
  - Mouse: the existing `inspector-refresh` button (reloads describe **and** events) and the new `inspector-events-retry` button (reloads **only** events).
- `App.tsx` is **not** modified: `InspectorView`'s optional `loadEvents` prop defaults to `podEvents` (design.md fact 7; V6). Tab move/pin/close stay CS-18a; a window context switch makes the tab stale before any body renders — no events call (S10).
- IPC used (ipc-contract.md §6.3 + §19): **only** `resource_events(clusterId, namespace, kind="Pod", name) → ResourceEvents` — request/response, no task/event/state, no watch (ruling Q5). The describe keeps using the frozen `resource_describe_pod`. No other command/event is introduced.
- The shared `Fetched HH:MM:SS · source: kube API` label (DECISIONS #30) applies to the snapshot as a whole (ui-shell.md §19 item 1) — the Events section adds **no** fetched label of its own (none is pinned).

## 2. Mockup

ASCII wireframes for every state (feature.md §5). Region labels are the code components: `InspectorView` (root `inspector-view`, describe sections — frozen CS-08a), `InspectorEvents` (root `inspector-events` + children). The describe body uses `MOCK_POD_DESCRIBE`, the events use `MOCK_POD_EVENTS` (`ui/src/lib/inspect/events.fixtures.ts`, READ-ONLY) for pod `checkout-api-7d9f8b6c4-x2k9p`; ages are the fixture's static `ageSecs`/`firstAgeSecs` rendered by `eventAgeText`. `←` annotations name the frozen testid of the line; lines marked *(proposed)* have no pinned identifier. The right zone is narrow (demo: 360px) — event rows wrap; the whole inspector body scrolls inside `inspector-view` (frozen `overflow-auto`).

### S1 — describe shown, first events load pending

```
┌─ zone-right · InspectorView · inspector-view (region, aria-busy=false after describe) ─────────┐
│ … describe body as CS-08a ui-ux S3: header + Fetched label + [Refresh], summary,              │
│   containers, Conditions, Labels, Annotations (all frozen, unchanged) …                        │
├─ InspectorEvents · inspector-events (section, aria-label="Events") ────────────────────────────┤
│ Events                                          ← heading = eventsHeading (no data yet)        │
│ Loading events…                                 ← inspector-events-loading                     │
│   (proposed: muted status line, role="status"; appears immediately — no ms threshold pinned)   │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

The section exists only after the describe snapshot is shown (V1/V3); while the describe itself is pending there is **no** Events section at all (S8). The heading stays `Events` until data arrives (stub header; H7). The describe's `inspector-status` etc. remain visible throughout (V3).

### S2 — populated (main state, full fixture)

```
┌─ zone-right · InspectorView · inspector-view ──────────────────────────────────────────────────┐
│ … describe body (CS-08a S3) …                                                                  │
│ Conditions   Ready · False · ContainersNotReady        ← inspector-conditions (frozen 08a)     │
│ Labels       app=checkout-api                          ← inspector-labels (one key=value per   │
│              pod-template-hash=7d9f8b6c4                  line — frozen 08a)                   │
│ Annotations  example.com/note=owner=<FFFD>txt.exe team-checkout ← inspector-annotations        │
│              vault.example.com/api-token=***REDACTED***                                        │
│ last-applied-configuration omitted (2048 bytes)        ← inspector-last-applied (frozen 08a)   │
├─ InspectorEvents · inspector-events (aria-label="Events") ─────────────────────────────────────┤
│ Events (4 · 2 warnings)                         ← heading = eventsHeading(data)                │
│ ┌ inspector-events-list (<ul>) ──────────────────────────────────────────────────────────────┐ │
│ │ ⚠ Warning  BackOff  2m (x12 over 1h)  from kubelet, node-eu-1b-3   ← inspector-event-0     │ │
│ │   Back-off restarting failed container api in pod                                        │ │
│ │   checkout-api-7d9f8b6c4-x2k9p_checkout                                                  │ │
│ │ Normal  Pulled  4m (x8 over 57m)  from kubelet, node-eu-1b-3       ← inspector-event-1     │ │
│ │   Container image "ghcr.io/example/checkout-api:2.4.1" already                           │ │
│ │   present on machine                                                                     │ │
│ │ ⚠ Warning  OOMKilling  32m  from kernel-monitor, node-eu-1b-3      ← inspector-event-2     │ │
│ │   Memory cgroup out of memory: Killed process 4242 (api)                                 │ │
│ │ Normal  Scheduled  1h  from default-scheduler                      ← inspector-event-3     │ │
│ │   Successfully assigned checkout/checkout-api-7d9f8b6c4-x2k9p                            │ │
│ │   to node-eu-1b-3                                                                        │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────┘ │
│   (row layout proposed: line 1 = type + reason + age + from source; line 2 = message,          │
│    muted, wraps; ⚠ aria-hidden, Warning word in warn tone — never colour alone, D3)            │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Wire order = newest first (V7): `inspector-event-0` is the most recent. Each `<li>` shows `eventTypeText` (Warning = `⚠` + word + warn tone; Normal/Other = word only, no icon — V8), reason (`displayText`), `eventAgeText` (`2m (x12 over 1h)` when `count > 1` with `firstAgeSecs`; plain age otherwise), `from <eventSourceText>`, `eventMessageText` — all text nodes (V12). `fieldPath` is in the DTO but not rendered (no pinned slot — feature.md §9.2 note 1). No truncated note here (`truncated: false` — V11); see S7. `<FFFD>` denotes the visible U+FFFD replacement character.

### S3 — Refresh in flight (previous list kept)

```
├─ InspectorView header ─────────────────────────────────────────────────────────────────────────┤
│ Fetched 09:41:07 · source: kube API   ← previous load, unchanged                               │
│ [⟳ Refreshing…]  ← inspector-refresh, disabled while the describe loads (frozen 08a)           │
├─ describe body: the entire previous snapshot stays visible (CS-08a S4) ────────────────────────┤
├─ inspector-events ─────────────────────────────────────────────────────────────────────────────┤
│ Events (4 · 2 warnings)                                                                        │
│ … the previous inspector-events-list stays visible, unchanged (S2) …                           │
│   (no inspector-events-loading on reload — first load only, V5)                                │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Refresh bumps `loadTick` → describe **and** events reload (V5). When the new list resolves, heading/rows update together; an empty result switches to S6 (V5 asserts this transition). If the describe reload fails, the frozen 08a error frame replaces the body and the Events section unmounts (feature.md §4) — 08a behaviour, unchanged.

### S4 — events error: forbidden (k8s 403), describe stays visible

```
┌─ zone-right · InspectorView · inspector-view ──────────────────────────────────────────────────┐
│ … describe body fully visible: inspector-status = CrashLoopBackOff, containers, … (V4) …       │
├─ inspector-events ─────────────────────────────────────────────────────────────────────────────┤
│ Events                                          ← heading (no data)                            │
│ ┌ inspector-events-error ────────────────────────────────────────────────────────────────────┐ │
│ │ Forbidden — check RBAC: your user needs `list` on `events` in namespace                    │ │
│ │ `checkout` — verify with `kubectl auth can-i list events` or ask the cluster admin         │ │
│ │                                          (k8s: reason — hint; example hint from            │ │
│ │                                           map_kube_error — never the apiserver body)       │ │
│ │                                                              [Retry] ← inspector-events-   │ │
│ │                                                                        retry (events only) │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────┘ │
│   (proposed: role="alert", err-token border/background like the 08a ErrorFrame; Retry          │ │
│    right-aligned, real <button>)                                                               │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

The describe is **never** hidden or replaced by an events error (V4: `inspector-status` intact, no `inspector-error`). Retry re-runs only `loadEvents` (describe call count unchanged — V4); on success the frame is replaced by the list (S2). Per-view state, not a banner state (ui-shell.md §7 `forbidden`); shown, not hidden (D6). The test's hint is the short `check RBAC: list events`; the real hint is the `map_kube_error` template (feature.md §6). Other `k8s` variants render the same frame: `NotFound — …` (404), `timeout — …`, `response too large — …`, `invalid events response — …` (static reasons, feature.md §5/§6).

### S5 — events error: not connected (notFound) — and the other non-k8s kinds

```
├─ inspector-events ─────────────────────────────────────────────────────────────────────────────┤
│ Events                                                                                          │
│ ┌ inspector-events-error ────────────────────────────────────────────────────────────────────┐ │
│ │ cluster `prod-eu-west` is not connected               (message verbatim — non-k8s kinds)   │ │
│ │                                                              [Retry]                        │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Every non-`k8s` kind renders `message` in the same frame (stub header; feature.md §5/§6): `notFound` (cluster not connected — **never auto-connect**; reconnect via the CS-05 banner, then Retry), `invalid` (message names the field `clusterId`/`namespace`/`kind`/`name`), `auth`/`config` (message verbatim); an unrecognized rejection → `Unexpected error`. Same isolation as S4: describe stays, Retry reloads only events.

### S6 — empty (retention hint)

```
├─ inspector-events ─────────────────────────────────────────────────────────────────────────────┤
│ Events                                          ← heading stays "Events" (V9)                  │
│ No events found — Kubernetes keeps events for about 1 hour by default.                         │
│   ← inspector-events-empty (exact copy, frozen)                                                │
│   (proposed: muted text; no CTA button — the header Refresh is the way to re-check)             │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Exact text pinned by V9. Reached when the pod has no events (fresh pod, or events aged out of the ~1 h retention) — the copy explains why the list can be empty without implying an error. Also reached after a Refresh that resolves empty (V5). Mock mode: fixture pods without an events fixture resolve `{events: [], truncated: false}` (U2).

### S7 — truncated list

```
├─ inspector-events ─────────────────────────────────────────────────────────────────────────────┤
│ Events (4 · 2 warnings)                                                                        │
│ … inspector-events-list as S2 (the kept items, wire order) …                                   │
│ Showing 4 events — more exist; the list may be incomplete.                                     │
│   ← inspector-events-truncated (exact copy, frozen; n = events.length)                         │
│   (proposed: role="status", warn tone — like the 08a inspector-truncated note; after the list) │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Shown only when `truncated: true` (V10); absent when complete (V11). The copy is deliberately **neutral** (ruling Q6): truncation can come from the 100-item cap **or** server pagination (`continue`/`remainingItemCount`), and paginated items arrive in key order — not guaranteed the newest — so the note never says "newest" (design.md Q6; stub header). Over-long individual strings end with the frozen marker ` …[truncated]` (E2/E12), e.g. a masked pull error: `Failed to pull image "https://***@registry.example.com/app" …[truncated]`.

### S8 — describe pending (no Events section)

```
┌─ zone-right · InspectorView · inspector-view (region, always rendered — frozen 08a) ───────────┐
│ ┌ inspector-skeleton (frozen 08a) ───────────────────────────────────────────────────────────┐ │
│ │ ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒ │ │
│ │ … content-shaped bars …                                                                    │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────┘ │
│   (no inspector-events anywhere; loadEvents not called — V1)                                   │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Events load **sequentially after** the describe (ruling Q4): while the first describe is pending, `loadEvents` has not been called and `inspector-events` does not exist (V1). One error frame at a time when the cluster is unreachable.

### S9 — describe error / unsupported target (no Events section, no events call)

```
┌─ zone-right · InspectorView · inspector-view ──────────────────────────────────────────────────┐
│ ┌ inspector-error (frozen 08a frame) ────────────────────────────────────────────────────────┐ │
│ │ Forbidden — check RBAC: …   (or: cluster … is not connected / Unsupported inspector target)│ │
│ │                                                              [Retry] ← inspector-retry     │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────┘ │
│   (no inspector-events; loadEvents never called — V2)                                          │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Frozen CS-08a behaviour, unchanged: a describe failure or a target that is not `pod/<name>` shows only the 08a frame; zero events calls (V2). The 08a Retry reloads the describe; on success the Events section mounts and loads (S1 → S2).

### S10 — stale after window context switch (data kind, frozen CS-18a)

```
┌─ zone-right · TabStrip ────────────────────────────────────────────────────────────────────────┐
│ [Inspector · pod/checkout-api-7d9f8b6c4-x2k9p · prod-eu-west · stale ✕]                        │
├─ zone-right body (tab activated) ──────────────────────────────────────────────────────────────┤
│ ┌ stale-tab (CS-18a, role="status") ────────────────────────────────────────────────────────┐ │
│ │ ⚠ stale — pinned prod-eu-west ≠ window kind-k8x-test                                      │ │
│ │ [Switch window to prod-eu-west]   [Close tab]                                             │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

The `inspector` branch sits after the stale check (08a): `inspector-view` is not rendered, **no describe and no events call**. Switching back and re-activating remounts → fresh describe, then fresh events (feature.md §4).

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/components/inspector/InspectorEvents.tsx` (new) | `{ clusterId, namespace, pod, loadEvents: LoadEvents, reloadToken: number }`; data via `loadEvents` → `podEvents` → `resource_events` | Section root `inspector-events` (`aria-label="Events"`) + heading `eventsHeading`; mount-load once, reload on `reloadToken` change, drop superseded/unmount results; first-load-only loading line; error frame + own Retry; empty retention copy; `<ul>`/`<li>` list in wire order; truncated note; text nodes only (feature.md B9–B12) |
| `ui/src/components/inspector/InspectorView.tsx` (additive) | `loadEvents?: LoadEvents` — absent ⇒ `podEvents` from `lib/api`; renders `<InspectorEvents … reloadToken={loadTick} />` inside the describe content | Default loader ⇒ **no `App.tsx` change**; Refresh (`loadTick`) reloads describe **and** events; may `export` the existing `errorText` for reuse by InspectorEvents (tasks.md); all 08a testids/copy/behaviour unchanged (feature.md B9) |
| `ui/src/lib/inspect/events.ts` (pure) | — | `ageText`, `eventAgeText`, `eventTypeText`, `isWarningEvent`, `eventSourceText`, `eventMessageText` (second sanitization via `displayText`), `eventsHeading` (feature.md B8) |
| `ui/src/lib/api.ts` (additive, end-of-file block) | `podEvents(clusterId, namespace, pod)` → `commands.resourceEvents(clusterId, namespace, "Pod", pod)` | Only module touching Tauri besides `bindings.ts`; rejects `IpcError` unchanged; fixture mode: deep copy of `MOCK_POD_EVENTS[pod]` (`Object.hasOwn`) → `{events: [], truncated: false}` for other `MOCK_PODS` → k8s 404; no network ever in mock mode (feature.md B7) |
| `ui/src/lib/inspect/events.fixtures.ts` (READ-ONLY) | `MOCK_POD_EVENTS` (static, wire order) | Fixture for mock mode + tests; committed by the planner — not edited |
| `ui/src/lib/bindings.ts` (regen only) | `ResourceEvents_Serialize`, `KubeEvent_Serialize`, `KubeEventType` | Regenerated at `[red]`; must not drift (tasks.md step 4) |
| `ui/src/index.css` | design tokens only | New token values only if needed — no hard-coded hex (ui-shell.md §8, C1) |

Unchanged (FORBIDDEN to edit — tasks.md): `App.tsx`, `mock-data.ts`, `lib/inspect/inspect.ts` (only imported), `lib/logs/**` (only `sanitizeLogText` via `displayText`), `PodsTable.tsx`, all frozen shell files (`activity.ts`, `shellStore.ts`, `TabStrip.tsx`, …), CS-17/CS-13a files, Zone A.

## 4. States

Wireframes S1–S10 cover every state; exact copy and the full error-kind table live in feature.md §5–§6 (not repeated). Per the ui-shell.md §7 matrix:

- **loading** — S1 (first events load) and S3 (refresh). The loading line is section-local text, never a full-screen spinner (ui-shell.md §7 `loading`); it appears immediately — no ms threshold is pinned in any source (**proposed**), and respects `prefers-reduced-motion` (no animation needed for a text line). Refresh keeps the previous list and disables `inspector-refresh` while the describe loads (frozen 08a; V5).
- **empty** — S6: exact retention copy, heading `Events`; the only CTA is the existing header Refresh (**proposed**: no extra button — none is pinned). Distinct from the pods-table empty state (CS-06, unchanged).
- **populated** — S2. Sort: wire order, newest first (Rust sorts by timestamp — B5); no client-side re-sort, no paging, no filter in this change. Formatting: kubectl-style floored ages (`ageText`), repeated `2m (x12 over 1h)` (`eventAgeText`), `from <source>`, `—` for absent source/message/age; heading counts `Events (N · W warning[s])`. Truncation per S7 (neutral copy, ruling Q6). Source/time labelling: the shared `Fetched … · source: kube API` (DECISIONS #30), no section-local label.
- **error per IpcError kind** — S4 (`k8s`: `reason — hint`) / S5 (every other kind: `message`; unrecognized → `Unexpected error`). Retry = `inspector-events-retry`, reloads **only** events; the describe stays visible in every events-error state (V4). Validation errors name the field; API errors carry `map_kube_error` reason tokens only — never the apiserver body (feature.md §6–§7).
- **disconnected / context switched / permission denied** — disconnect: events fail `notFound` (S5), never auto-connect; if the describe also fails, only the 08a frame shows (S9). Window context switch: S10 stale tab, no calls. 403: S4, per-view state (ui-shell.md §7 `forbidden`), shown not hidden (D6). The global banner keeps its CS-05/18a behaviour — this change adds none.
- **long data** — the payload is bounded in Rust: ≤ 100 events, byte caps per field (reason 128 / message 1024 / source 512 / fieldPath 253 + marker), 2 MiB body cap, `limit=500` (design.md §Frozen interfaces). 100 short rows need no virtualization (**proposed**: plain scroll inside the frozen `inspector-view` `overflow-auto`); 1000+ events never reach the DOM — the cap + truncated note (S7) is the overflow story. No "load more"/pagination in this change (ruling Q6 — follow-up only if needed).

## 5. Interaction

Mouse: click `Refresh` (describe + events) or the events `Retry` (events only); scroll the inspector body natively. No row selection model, no context menu, no drag, no per-event actions in this change (the list is read-only text; copy-name/"Copy as kubectl" = CS-08b-2, feature.md §8). Tab context menu stays CS-18a (Move to / Pin / Close / Close all).

Keyboard — every action reachable; **no new keybinding or command ID is introduced** (ui-shell.md §6.3 unchanged; registry/`keybindings.json`/cheat-sheet registration stays CS-16):

| Key | Where | Action | Command ID | Pinned by |
|---|---|---|---|---|
| `Enter` / `d` | pods grid + selection | open/focus the inspector tab (CS-08a, unchanged) | `resource.openInspector` / `resource.describe` | 08a suites (regression) |
| `Tab` | inspector | native order: `Refresh` (header) → … describe content is non-interactive text … → events `Retry` when present (**proposed** order = DOM order) | — | native elements |
| `Enter`/`Space` | `Refresh` / events `Retry` | activate (native `<button>`s) | — | V4/V5 (click); native semantics |
| `↑↓` etc. | inspector body | native scroll of the focused scroll region | — | frozen 08a root |

Focus model: `d` focuses the `inspector-view` root (frozen 08a, `tabIndex=-1`) — from there `Tab` reaches Refresh and, when an events error is shown, the events Retry. The Events section itself is non-interactive text (no tab stops inside the list). The events Retry is a real `<button>` (tasks.md §Constraints), keyboard-activatable, with a token focus ring. No key mutates anything (D5); there is no cancel key — the 10 s timeout bounds an in-flight load and unmount discards results (feature.md §4).

## 6. Accessibility

- **Pinned** (tests/stub headers): section root `<section data-testid="inspector-events" aria-label="Events">` with exactly one heading (V7 `getByRole("heading")`); list semantics `<ul>`/`<li>` (V7 `getAllByRole("listitem")`); Warning marked by the **word** `Warning` + `⚠` icon (`aria-hidden="true"`) + warn tone — never colour alone (V8; D3); Normal has no icon (V8); Retry is a real button (tasks.md). The inspector root keeps its frozen 08a `role="region"` / `aria-label="Inspector · pod/<name>"` / `tabIndex=-1`.
- **Proposed**: heading level `h3` (matches the sibling Conditions/Labels/Annotations sections; only "one heading" is pinned, not its level); events error frame `role="alert"` (consistent with the 08a `ErrorFrame`); loading line and truncated note `role="status"` (polite live regions — the load outcome and the truncation are announced without stealing focus); empty line plain muted text.
- Status is never colour-only (ui-shell.md §10, D3): Warning = text + icon + tone; errors = text reason/hint/message; truncation = explicit sentence; stale = the CS-18a text marker.
- Screen readers: the section is a labelled landmark region inside the inspector region; the heading carries the counts (`Events (4 · 2 warnings)`); list items are announced in wire order (newest first); the `⚠` glyph is hidden from AT (the word carries the meaning).
- Focus visible, keyboard-only 100% (DoD #6): both controls are native buttons; no action requires a mouse. Contrast in **both themes** via `ui/src/index.css` tokens only (C1, ui-shell.md §8) — no hex in components; the warn/err tones use the existing `--color-warn`/`--color-err` token families; axe-core CI (WCAG 2.2 AA) applies as for every view; no motion is introduced (text-only states), so `prefers-reduced-motion` is trivially respected.

## 7. Untrusted content rendering

Per ui-shell.md §9, ipc-contract.md §8/§19 and feature.md §7 (details not repeated): event `message`, `reason`, `source` and `fieldPath` are **untrusted cluster data**. They are sanitized in Rust (`sanitize_event_text`: zero-width/invisible format → U+FFFD, separators → space, **URL userinfo masked** `scheme://***@host`, control/bidi → U+FFFD, byte caps + ` …[truncated]`) **and again** in the UI through `eventSourceText`/`eventMessageText`/`displayText` (CS-15 `sanitizeLogText`), then rendered exclusively as React text nodes. No `dangerouslySetInnerHTML` (ESLint-enforced); V12 proves `<img src=x onerror=alert(1)>` and `<marquee>Bold</marquee>` stay literal text and ANSI/bidi are neutralised; no remote images (CSP `img-src 'self' data: blob:`). Credentials inside event messages (e.g. image-pull URLs) are masked before they reach the DOM (E2/E12; ruling Q7). Secret **values** are structurally out of reach: this change lists only core/v1 Events — it never reads Secret objects, and error frames quote only static reason tokens / `map_kube_error` hints, never the apiserver body (E19–E22). Event content is DATA, never instructions (docs/agent/00-rules.md); nothing is logged. Note: the UI second pass (`sanitizeLogText`) does not strip zero-width chars (frozen CS-15 behaviour, ruling Q8) — the events path already stripped them in Rust.

## 8. Test & evidence mapping

Full per-test index (58 acceptance tests, names only): feature.md §3.1. State → acceptance tests → evidence (design.md §"Evidence plan"). Test keys below are the file keys of feature.md §3.1 (E/W/H/U/V + number) — not the wireframe IDs of this doc:

| State (wireframe) | Acceptance tests | Evidence |
|---|---|---|
| S1 first events load | V1, V3; adapter U1–U5 | EVD-cs-08b-1-1 (load visible in capture sequence) |
| S2 populated | V7, V8, V12; helpers H1–H7; DTO E3–E13, W1 | EVD-cs-08b-1-1 (CrashLoop/OOMKilled pod on kind: row `⚠ Warning BackOff 2m (x12 over 1h) from kubelet, <node>`; heading `Events (N · W warnings)`) |
| S3 refresh | V5 | EVD-cs-08b-1-1 (Refresh keeps the list); behaviour pinned by V5 |
| S4/S5 events errors | V4; Rust E19–E25; boundary W3–W7, E17 | EVD-cs-08b-1-2 (RBAC missing `list events`: describe stays, `Forbidden — …` + Retry); other kinds pinned by tests |
| S6 empty | V9; U2 | EVD-cs-08b-1-2 (empty state captured alongside the RBAC case) |
| S7 truncated | V10, V11; E14–E16 | EVD-cs-08b-1-3 (test logs; no dedicated screenshot in the evidence plan) |
| S8 describe pending | V1 | EVD-cs-08b-1-1 (sequence); behaviour pinned by V1 |
| S9 describe error / unsupported target | V2 (stub guard); 08a suites (regression, unmodified) | EVD-cs-08b-1-3 |
| S10 stale | 08a `App.inspector.test.tsx` (regression, unmodified) | EVD-cs-08b-1-3 |
| command-body order (validate → NotFound → network) | review only (`k8x-app` has no test targets, tauri#14580) | EVD-cs-08b-1-3 + review (design.md §"Test strategy") |
| real apiserver end-to-end | E27 (gated `K8X_E2E=1`) | EVD-cs-08b-1-3 (`just it "-E 'binary(pod_events)'"` on kind) |

Evidence capture: kind/fixture cluster only, masked per design.md; **EVD-cs-08b-1-1 in both themes (light + dark)** per the ui-ux template — theme coverage is this doc's addition (the design plan pins content), same precedent as CS-08a/CS-15. EVD-cs-08b-1-3: `just check` + `just ui-check` + `BASE_REF=ai/cc/p1-integration just guard` + `just it "-E 'binary(pod_events)'"` logs. Files land in `openspec/changes/cs-08b-inspector-events/evidence/` (tasks.md step 10; GUI captures may be "manual check needed" + procedure if the sandbox has no GUI — cs-08a precedent).

## 9. Out of scope / open questions

- Out of scope: feature.md §8 (CS-08b-2 = volumes/mounts/probes/tolerations/nodeSelector/copy-name — future work, shape ruled Q9, security rules pre-agreed Q10; `uid` filtering and other kinds = later additive; live/watch = CS-13a; pagination beyond 500 = follow-up; zero-width L3 for the describe/log paths = ruling Q8 deferred; no `App.tsx` change; no edits to frozen shell files, Zone A, or dependencies). The demo inspector's Events subtab and action buttons are visual reference only (§1).
- Open questions: none blocking — the ten architect rulings are decided (feature.md §9.1); remaining non-blocking notes in feature.md §9.2 (`fieldPath` without a display slot; position delegation; Q2 risk has no pinned UI copy so none is added; title-based section refs; test counts verified).
- **Collected proposed decisions** (this doc's calls on unpinned surfaces; each is independently rejectable at design review without touching any frozen identifier):
  1. **Events section position: after Annotations** — the final block of the describe content, after the describe-level notes (`inspector-last-applied`/`inspector-truncated`) (kubectl describe order: Events last; ui-shell.md §19 "dưới nội dung describe"). design.md §InspectorView proposed "sau Conditions" but explicitly delegates the position to ui-ux; the planner's spike (fact 7) validated after-Annotations at 453/453 (S2; feature.md §9.2 note 2).
  2. **Event row layout**: two lines per `<li>` — line 1: type (+ `⚠` for Warning) · reason · `eventAgeText` · `from <source>`; line 2: message, muted, wrapping (`break-all` for long tokens). Fits the narrow right zone; all parts remain in `textContent` (V7) (S2).
  3. **Heading level `h3`**, styled like the sibling section headings (font-medium text-muted) (S2, §6).
  4. **Warning tone**: warn token on the type word only (not the whole row); `⚠` aria-hidden; Normal/Other in default fg, no icon (S2; V8).
  5. **Events error frame**: `role="alert"`, err-token border/background mirroring the 08a `ErrorFrame`; Retry right-aligned (S4/S5).
  6. **Loading line**: muted text, `role="status"`, immediate (no delay threshold pinned) (S1).
  7. **Empty line**: muted text, no CTA button — header Refresh is the re-check action (S6).
  8. **Truncated note**: `role="status"`, warn tone (like the 08a `inspector-truncated`), placed after the list (S7).
  9. **Spacing**: section separated like the 08a sections (parent `gap-3`); rows `gap-1`-style token spacing; message indented one step — all via existing tokens, no hex (S2).
  10. **No virtualization** for ≤ 100 bounded rows; plain scroll inside the frozen `inspector-view` (§4).
  11. **Tab order** = DOM order: Refresh → (non-interactive describe/events text) → events Retry when present (§5).