# cs-08a-row-keys-describe — UI/UX

Companion to `feature.md` (behaviour B1–B15, exact copy, test index §3.1, architect rulings Q1–Q9 in its §9 — not repeated here). Foundation docs are cited, not restated: `docs/vi/design/ui-shell.md` §2.1/§2.2 (layout/zones), §3 (activity model), §5.2 row Inspector + §5.3 (table rules), §6.3 (keybindings/when-clauses), §7 (state matrix), §9 (untrusted content), §10 (a11y); the appended update sections are cited **by title** (CS-06b-1 appends a parallel section — numbers may collide): ui-shell.md "Cập nhật CS-08a — chọn row + phím chữ + Inspector pod", ipc-contract.md "Cập nhật CS-08a". IPC: `docs/vi/design/ipc-contract.md` §6.3 row CS-08a + §8 (security). Visual reference: `docs/vi/design/k8x-ui-demo.html` (`inspector-pane` of the Workloads screen — a visual draft only, not a pixel or a11y spec, ui-shell.md §1; its Overview/YAML/Events/Logs subtabs and Exec/Logs/Port-forward/Edit YAML/Delete/Patch action buttons are **not** CS-08a scope — feature.md §8).

Frozen identifiers/copy come from `design.md` §"Frozen interfaces", the committed stub headers (`InspectorView.tsx`, `PodsTable.tsx` prop doc, `inspect.ts`) and the acceptance tests at `b0e28fc`. Anything marked **proposed** below is this doc's design decision on the unpinned surface the design gate leaves open (DECISIONS #28 / design.md §Gate: inspector layout, spacing, OOM icon, hint position). No new frozen identifier is introduced; the collected proposals are listed in §9 for review.

## 1. Placement

- Activity `inspector` (closed enum, CS-18a `activity.ts`) in the **right zone** (ui-shell.md §2.2, §5.2 row Inspector; "Cập nhật CS-08a" item 3; ruling Q3). Tab title `Inspector · pod/<name>` (frozen `activityTitle`; A2), with the CS-18a `tab-context` label when the pinned cluster differs from the window's. The activity pins `clusterId` = the live cluster at open time (`liveActivity?.clusterId ?? pinned?.id`, design.md §"App wiring" 2) and `namespace` = the pod's namespace; `target = "pod/<name>"` is part of the dedupe key ⇒ **one tab per pod**, re-opening focuses the existing tab (ui-shell.md §3). The inspector is a **data kind**: a window context switch marks the tab stale (S8); it never follows the table selection (ruling Q7) and never changes the live pods tab (`liveId` untouched, no resubscribe — A2).
- Entry points (all on the live pods view, main zone):
  - Keyboard, grid focused (`tableFocus` = `pods-scroll`, ui-shell.md §6.2/§6.3): `Enter` (`resource.openInspector`) opens/focuses the tab and **keeps focus on the grid**; `d` (`resource.describe`) opens/focuses the **same** tab and moves focus into `inspector-view` (ruling Q3; A2/A3). `l` (`resource.logs`) calls the same `openLogs(pod)` as the row's Logs button → `logs` tab in the bottom zone (CS-15, unchanged — ui-shell.md §14.1; A4).
  - Mouse: click a row → select + focus grid (P5), then the keys above; the row's **Logs** button (CS-15) is unchanged. There is no inspector button on the row and no row context menu in this change (the demo's `⋯` menu is out of scope — feature.md §8).
  - Command IDs are ui-shell.md §6.3 (`resource.openInspector` / `resource.describe` / `resource.logs`, when `tableFocus` + row selected). Registration in the command registry / `keybindings.json` / `?` cheat-sheet is CS-16 (ui-shell.md "Cập nhật CS-08a" item 2) — this change wires the keys directly in `PodsTable`/`App`.
- The tab is movable between zones via the frozen CS-18a tab context menu (Move to); `renderTabBody` renders `InspectorView` in any zone, **after** the stale check (design.md §"App wiring" 3). Close uses CS-18a close directly — no confirm (data kind, no session; feature.md §4).
- IPC used (ipc-contract.md §6.3 + "Cập nhật CS-08a"): **only** `resource_describe_pod(clusterId, namespace, pod) → PodDescribe` — request/response, no task/event/state, no watch (ruling Q8). No other command/event is introduced; logs keep using the frozen CS-15 commands.

## 2. Mockup

ASCII wireframes for every state (feature.md §5). Region labels are the code components: `TabStrip` (CS-18a, unchanged), `PodsTable` (`pods-scroll` grid / rows / `row-action-hint`), `InspectorView` (root `inspector-view` + sections), the CS-18a `stale-tab` panel rendered by `App.tsx`. Table cells use `MOCK_PODS`, the inspector body uses `MOCK_POD_DESCRIBE` (separate fixtures — `ui/src/lib/mock-data.ts`; the row IP `10.244.3.21` and the describe `podIp` `10.42.3.17` differ by design of the fixtures). `<FFFD>` denotes the visible U+FFFD replacement character. `←` annotations name the frozen testid of the line; lines marked *(proposed)* have no pinned identifier.

### S1 — selected row + open inspector (main populated state)

```
┌─ window main · banner: prod-eu-west ·PROD· v1.33.2 · connected (CS-05/18a, unchanged) ──────┐
├─ zone-main · TabStrip ──────────────────────────────────────┬─ zone-right · TabStrip ────────┤
│ [▦ Pods · checkout ✕]  ← live, stays live                   │ [Inspector · pod/checkout-   │
├─ pods-view · FilterBar (CS-06, unchanged) ──────────────────│  api-7d9f8b6c4-x2k9p ✕] ←active│
│ Filter [____________________]                               ├─ InspectorView ────────────────┤
├─ pods-scroll · tabIndex=0 ──────────────────────────────────│ Fetched 09:41:07 · source:     │
│ aria-activedescendant = id of the selected row              │ kube API            [Refresh]  │
│ Status            Name                     Ready Restarts │ Status   CrashLoopBackOff      │
│ ⬤CrashLoopBackOff checkout-api-7d9f8b6c4-x2k9p 0/1  7  ◄sel │ QoS      Burstable             │
│ ⬤Running          checkout-api-6b8d7f5c9-q8f2j 1/1  0      │ Node     node-eu-1b-3          │
│ ⬤Running          checkout-worker-5f7c9d-ml3x8 1/1  0      │ … full body: S3 …              │
│ ⬤Pending          checkout-canary-88f9d-2p4k7  0/1  0      │                                │
│ … (Node · IP · Age · [Logs] columns frozen, CS-05/06/15)    │                                │
├─ row-action-hint — only while a hint is active (S9) ────────┤                                │
└─────────────────────────────────────────────────────────────┴────────────────────────────────┘
```

The selected `<tr>` (`pod-row-checkout-api-7d9f8b6c4-x2k9p`, `aria-selected="true"`, stable non-empty `id`) gets a token-based tint (**proposed**: `bg-accent/10`-style token tint, no hex — C1) on top of the frozen status chip/err-row styling; selection is never colour-only (aria state + grid focus ring, §6). Bottom zone: empty until `l` opens a CS-15 logs tab. Focus stays on `pods-scroll` after `Enter` (A2); the inspector root is focusable only programmatically (`tabIndex=-1`).

### S2 — inspector loading (first load pending)

```
┌─ zone-right · InspectorView · inspector-view (region, always rendered) ─────────────────────┐
│ ┌ inspector-skeleton ─────────────────────────────────────────────────────────────────────┐ │
│ │ ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒ │ │
│ │ ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒ │ │
│ │ ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒ │ │
│ │ ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒ │ │
│ │  (proposed: summary + one container block of shimmer rows, shape of content)             │ │
│ └──────────────────────────────────────────────────────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

`inspector-view` exists from mount in every state (frozen), so `d` can focus it mid-load (B5; EVD-cs-08a-2). Skeleton only while the **first** load is pending (I2); never for refresh (S4) or errors. **Proposed**: appears immediately (no ms threshold is pinned in any source), shape-of-content rows, respects `prefers-reduced-motion` (ui-shell.md §10). No Retry/Refresh content yet.

### S3 — inspector populated (full fixture body)

```
┌─ zone-right · InspectorView · inspector-view ─────────────────────────────────────────────────┐
│ role="region" · aria-label="Inspector · pod/checkout-api-7d9f8b6c4-x2k9p" · tabIndex=-1       │
├─ header (proposed layout) ─────────────────────────────────────────────────────────────────────┤
│ pod/checkout-api-7d9f8b6c4-x2k9p                                                              │
│ inspector-fetched: Fetched 09:41:07 · source: kube API                       [Refresh]        │
├─ summary (labels proposed; values frozen testids) ─────────────────────────────────────────────┤
│ Status           CrashLoopBackOff                       ← inspector-status                    │
│ QoS              Burstable                              ← inspector-qos                       │
│ Node             node-eu-1b-3                           ← inspector-node                      │
│ Pod IP           10.42.3.17                             ← inspector-pod-ip                    │
│ Controlled by    ReplicaSet/checkout-api-7d9f8b6c4      ← inspector-controlled-by             │
│ Service account  checkout-api                           ← inspector-service-account           │
│ Phase            Running                                ← proposed (DTO field, no testid)     │
│ Host IP          10.0.3.11                              ← proposed                            │
│ Priority         —                                      ← proposed (null → —)                 │
│ Created          2026-11-12T08:00:00Z                   ← proposed (RFC3339 verbatim)         │
├─ inspector-container-api ──────────────────────────────────────────────────────────────────────┤
│ api                                        [⚠ OOMKilled]  ← inspector-oom-api (icon proposed) │
│ Image    ghcr.io/example/checkout-api:2.4.1                                                   │
│ State    Waiting (CrashLoopBackOff)    Ready false    Restarts 7   (Ready line proposed)      │
│ Last: Terminated (OOMKilled, exit 137)                                                        │
│ Resources        CPU        Memory                                                            │
│   Requests       250m       256Mi      ← inspector-req-api-cpu / inspector-req-api-memory     │
│   Limits         —          512Mi      ← inspector-lim-api-cpu / inspector-lim-api-memory     │
│ Ports    http 8080/TCP                 ← proposed (DTO field, no testid)                      │
│ Env — inspector-env-api (<ul>, one <li> per var; separator proposed)                          │
│   LOG_LEVEL: debug                                                                            │
│   DB_PASSWORD: ***REDACTED***                                                                 │
│   DB_USER: secret db-creds/username                                                           │
│   FEATURES: configmap flags/features                                                          │
│   POD_IP: field status.podIP                                                                  │
│   MEM_LIMIT: resource limits.memory                                                           │
│ Env from: all keys of secret api-secrets   (line label proposed; phrase frozen)               │
├─ inspector-container-migrate ──────────────────────────────────────────────────────────────────┤
│ migrate (init)                                                                                │
│ Image    ghcr.io/example/migrate:1.2                                                          │
│ State    Terminated (Completed, exit 0)    Ready false    Restarts 0                          │
│ Resources        CPU        Memory                                                            │
│   Requests       —          —                                                                 │
│   Limits         —          —                                                                 │
│ (no Ports / Env / Env from lines — empty lists hidden, proposed; no OOM badge — I9)           │
├─ inspector-conditions (type · status · reason) ────────────────────────────────────────────────┤
│ Ready · False · ContainersNotReady                                                            │
│ PodScheduled · True · —                    (— for null reason, proposed)                      │
├─ inspector-labels (key=value, one per line — proposed layout) ─────────────────────────────────┤
│ app=checkout-api                                                                              │
│ pod-template-hash=7d9f8b6c4                                                                   │
├─ inspector-annotations ────────────────────────────────────────────────────────────────────────┤
│ example.com/note=owner=<FFFD>txt.exe team-checkout   (U+202E neutralised — I13)               │
│ vault.example.com/api-token=***REDACTED***                                                    │
├─ inspector-last-applied ───────────────────────────────────────────────────────────────────────┤
│ last-applied-configuration omitted (2048 bytes)                                               │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Containers render in DTO order (main → init → ephemeral, B7); `(init)`/`(ephemeral)` suffixes frozen. The `inspector-truncated` note is absent here (`truncated: false` — I12); see S11. The whole body scrolls inside the right zone (**proposed**: plain `overflow-auto` — the payload is bounded by the Rust caps, no virtualization needed; §4 long data). Requests/limits are raw Quantity strings, `—` when unset, never `0` (I10; UXR-30 #5). The `Fetched` label is the local time of the last successful load, 24 h (regex-pinned, I6; DECISIONS #30).

### S4 — refresh loading (previous snapshot kept)

```
├─ header ───────────────────────────────────────────────────────────────────────────────────────┤
│ inspector-fetched: Fetched 09:41:07 · source: kube API   ← previous load, unchanged           │
│ [Refresh]  ← inspector-refresh, disabled while loading                                        │
├─ summary + containers + metadata: the entire previous snapshot stays visible (S3) ────────────┤
```

No skeleton on refresh (I6). When the load resolves, the snapshot and the `Fetched` time update together; on rejection the error frame (S5/S6) replaces the body and Retry re-runs the load. Describe is a snapshot — nothing re-fetches automatically (ruling Q8).

### S5 — error: forbidden (k8s 403)

```
┌─ inspector-view ───────────────────────────────────────────────────────────────────────────────┐
│ ┌ inspector-error ──────────────────────────────────────────────────────────────────────────┐ │
│ │ Forbidden — check RBAC: get pods                      (reason + hint, from IpcError)      │ │
│ │                                                                [Retry] ← inspector-retry│ │
│ └────────────────────────────────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

`k8s` errors render `reason` + `hint` (I3); the example mirrors the test's `{kind:"k8s", code:403, reason:"Forbidden", hint:"check RBAC: get pods"}`. The real hint comes from `map_kube_error` (verb/resource/ns; D18) — never the apiserver body. Per-view state, not a banner state (ui-shell.md §4.2/§7 `forbidden`); the error is shown, not hidden (D6). Retry loads again with the same activity args (I3).

### S6 — error: not connected (notFound) — and the other non-k8s kinds

```
┌─ inspector-view ───────────────────────────────────────────────────────────────────────────────┐
│ ┌ inspector-error ──────────────────────────────────────────────────────────────────────────┐ │
│ │ cluster `prod-eu-west` is not connected               (message verbatim — I4)             │ │
│ │                                                                [Retry]                    │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Every non-`k8s` kind renders `message` in the same frame (I4; feature.md §5/§6): `notFound` (cluster not connected — **never auto-connect**; the user reconnects via the CS-05 banner, then Retry), `invalid` (message names the field `clusterId`/`namespace`/`pod`), `auth`/`config` (message verbatim), unknown kinds → default branch (ipc-contract.md §3 rule 5). The `k8s` variants of S5: pod gone → reason `NotFound` + hint (D19); hung apiserver → reason `timeout` + hint (D21); undecodable 200 body → reason `invalid pod response` + static hint (D20). No skeleton in any error state.

### S7 — error: unsupported target

```
┌─ inspector-view ───────────────────────────────────────────────────────────────────────────────┐
│ ┌ inspector-error ──────────────────────────────────────────────────────────────────────────┐ │
│ │ Unsupported inspector target                                                              │ │
│ │                                                                [Retry]                    │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Target not `pod/<name>` → this frame, **zero** backend calls (I5). Unreachable through the 08a entry points (only `inspectorTarget(pod.name)` is ever opened); it is the guard for hand-edited/restored activities. Whether Retry is offered here is unpinned — **proposed**: same error frame with Retry (Retry re-evaluates the target and stays on this frame; harmless, keeps one error layout).

### S8 — stale after window context switch (data kind)

```
┌─ zone-right · TabStrip ────────────────────────────────────────────────────────────────────────┐
│ window context: kind-k8x-test                                                                 │
│ [Inspector · pod/checkout-api-7d9f8b6c4-x2k9p · prod-eu-west · stale ✕]                       │
│                                    tab-context ─┘   └─ tab-stale (text "stale")              │
├─ zone-right body (tab activated) ──────────────────────────────────────────────────────────────┤
│ ┌ stale-tab (CS-18a, role="status") ────────────────────────────────────────────────────────┐ │
│ │ ⚠ stale — pinned prod-eu-west ≠ window kind-k8x-test                                      │ │
│ │ [Switch window to prod-eu-west]   [Close tab]                                             │ │
│ │  switch-window-context ─┘          └─ close-stale-tab                                     │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Frozen CS-18a behaviour, reached because the `inspector` branch sits **after** the stale check (A8; design.md §"App wiring" 3): `inspector-view` is not rendered and **no re-describe happens** (describe count stays 1 — A8). Logs tabs are unaffected (session kind, never stale — CS-15). Switching the window back and re-activating the tab remounts `InspectorView` → a fresh snapshot (new mount = new load).

### S9 — not-available hint (pods view)

```
├─ pods-scroll (grid focused, row selected) ─────────────────────────────────────────────────────┤
│ … rows unchanged; nothing opens, no request …                                                │
├─ row-action-hint · role="status" (proposed position: below the scroll region, in PodsTable) ──
│ Shell (s) is not available yet                                                               │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

Exact texts (K8/P9/A5): `Shell (s) is not available yet` · `YAML (y) is not available yet` · `Port forward (Shift+F) is not available yet`. Cleared by the next handled key (move or action — P9) or after `ROW_HINT_MS = 4000` ms (timer expiry: manual EVD-cs-08a-2). Without a selected row: no hint, action keys inert (P8). **Proposed**: hint sits inside `PodsTable` directly below `pods-scroll` so it is visible while the grid keeps focus, styled as a muted status line (token colours); only testid/role/text/lifetime are pinned.

### S10 — empty pods table

```
┌─ zone-main · pods-view ────────────────────────────────────────────────────────────────────────┐
│ Filter [____________________]                                                                 │
│ ┌ pods-empty (CS-06, frozen) ───────────────────────────────────────────────────────────────┐ │
│ │                                     No pods                                               │ │
│ │                        0 pods in namespace checkout.                                      │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

`pods-empty` replaces the table (frozen CS-05/06 copy): there is no `pods-scroll`, nothing focusable/selectable, action keys do nothing. `/` still focuses the filter (target `pods-view`, B15). An already-open inspector tab is unaffected (pinned to its pod — ruling Q7); if that pod is gone, its Refresh/Retry surfaces the 404 (S5 variant).

### S11 — truncated payload

```
├─ inspector-view (body as S3, with cut content) ────────────────────────────────────────────────┤
│ … e.g. an over-long annotation value ends:  …[truncated]   (TRUNCATION_MARKER, frozen)        │
│ … lists cut at the Rust caps (labels/annotations 64, conditions 16, containers 64,            │
│   env 128 / envFrom 32 / ports 32 / resources 16 per container)                               │
├─ inspector-truncated (only when truncated=true; text proposed) ────────────────────────────────┤
│ Payload truncated — some entries were cut to fit the describe bounds.                        │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

I14/D15: any list cap hit sets `truncated`; the note is shown only then, and `inspector-last-applied` is hidden when `lastAppliedBytes` is null. String cuts carry the frozen marker ` …[truncated]` (D2). The note text is **proposed** (only the testid is pinned).

### S12 — grid focused, no selection (exact description)

`pods-scroll` has `tabIndex=0` and focus ring, **no** `aria-activedescendant`, no row with `aria-selected="true"` (P2). Move keys select the first row (`End` → last; selection test S3); action keys (`Enter`/`d`/`l`/`s`/`y`/`Shift+F`) do nothing — no hint, no request (P8). Visually identical to S1 minus the selection tint and the inspector tab. This is the state right after focusing the grid, before the first move key.

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/components/PodsTable.tsx` (additive) | `rowActions?: PodRowActions`; rows from the CS-06 watch (`liveStore`, unchanged) | With prop: `pods-scroll` focusable grid (`tabIndex=0`, `aria-activedescendant`), keyed single selection (`lib/table/selection`), move/action keys (target = grid only), `row-action-hint`, row `id` + `aria-selected`, click-to-select, `scrollToIndex` (jsdom-safe). Without prop: byte-for-byte the CS-05/06/15 table (P1; feature.md B1–B4) |
| `ui/src/lib/table/rowKeys.ts` (pure) | — | `rowActionForKey`/`rowMoveForKey`, `ROW_ACTIONS`/`ROW_ACTION_LABELS`/`ROW_ACTION_KEYS`, `notAvailableHint` (feature.md B3) |
| `ui/src/lib/table/selection.ts` (pure) | — | `rowKey` (`ns/name`), `moveSelection` (clamp, no wrap), `reconcileSelection` (follow by key; gone row → keep cursor index, ruling Q9; feature.md B2) |
| `ui/src/lib/inspect/inspect.ts` (pure) | — | `inspectorTarget`/`podOfInspectorTarget`; display helpers `displayText`/`quantityOf`/`stateText`/`envSourceText`/`qosText` — second sanitization via CS-15 `sanitizeLogText` (feature.md B12) |
| `ui/src/lib/api.ts` (additive) | `describePod(clusterId, namespace, pod)` → `commands.resourceDescribePod` (`resource_describe_pod`) | Only module touching Tauri besides `bindings.ts` (DECISIONS #14); rejects `IpcError` unchanged; fixture mode: deep copy of `MOCK_POD_DESCRIBE[pod]` (`Object.hasOwn`) → minimal describe from `MOCK_PODS` → k8s 404; no network ever in mock mode (feature.md B11) |
| `ui/src/components/inspector/InspectorView.tsx` (+ new child files under `components/inspector/` if needed) | `{ activity, loadDescribe }` (+ optional focus prop, design.md); snapshot via `loadDescribe` = `describePod` | Root region always rendered; mount-load once; skeleton/error/refresh lifecycle; summary, containers, conditions, labels, annotations, notes — all frozen testids (feature.md B13–B14) |
| `ui/src/App.tsx` (5 wiring points only) | `openInspector(pod)` → `shellStore.open` (CS-18a, unchanged) | Memo-stable `rowActions = { inspect, describe, logs: openLogs }` (no shell/yaml/portForward ⇒ hints); `renderTabBody` inspector branch after stale check with `key={activity.id}`; `onViewKeyDown` target widened to `pods-view` **or** `pods-scroll`; focus `inspector-view` after render for `d` (feature.md B5, B15) |
| `ui/src/index.css` | design tokens only | New token values only if needed — no hard-coded hex (ui-shell.md §8, C1) |

Unchanged (frozen, FORBIDDEN to edit — tasks.md): `activity.ts`, `shellStore.ts`, `TabStrip.tsx`, `LogsView.tsx`, `FilterBar.tsx`, `liveStore.ts`, `lib/logs/**` (only `sanitizeLogText` imported), all CS-05/06/15/18a/18b commands/events.

## 4. States

Wireframes S1–S12 cover every state; exact copy and the full error-kind table live in feature.md §5–§6 (not repeated). Per the ui-shell.md §7 matrix:

- **loading** — S2 (first load) and S4 (refresh). Skeleton inside the always-rendered region, shape-of-content, never a full-screen spinner (ui-shell.md §7 `loading`); immediate, no delay threshold pinned (**proposed**). Refresh keeps the old snapshot + old `Fetched` label and disables `inspector-refresh` (I6).
- **empty** — S10: the pods table's frozen `pods-empty` (`No pods` / `0 pods in namespace <ns>.`); the only CTA is the existing filter/ns controls (CS-06). The inspector has no empty state of its own: a live pod always yields a describe; a minimal pod renders `—` in every optional slot (D6; I8) and empty container lists hide their sections (**proposed**).
- **populated** — S1/S3. Summary order and container order as S3 (containers: main → init → ephemeral, spec order within each kind — B7). Numbers: raw Quantity strings verbatim (`250m`, `256Mi`, `512Mi`), `—` when unset, never `0` (UXR-30 #5); timestamps verbatim RFC3339 (`2026-11-12T08:00:00Z`); `Fetched` time local 24 h `HH:MM:SS`. No sorting/paging in the inspector — it is one bounded snapshot; truncation per S11 (byte caps + list caps + `truncated` flag, B9). Source label `source: kube API` always present with the fetch time (DECISIONS #30).
- **error per IpcError kind** — S5 (`k8s`: reason + hint) / S6 (every other kind: message; unknown kinds → default branch, ipc-contract.md §3 rule 5) / S7 (unsupported target, zero calls). Retry = `inspector-retry`, re-runs the same load (I3/I4). Validation errors name the field; API errors carry `map_kube_error` reason tokens only — never the apiserver body (feature.md §6–§7).
- **disconnected / context switched / permission denied** — disconnect: describe fails `notFound` (S6), never auto-connect; the global banner keeps its CS-05/18a behaviour (this change adds none). Window context switch: S8 stale tab, no re-describe (A8). 403: S5, per-view state (ui-shell.md §7 `forbidden`), shown not hidden (D6).
- **long data** — the pods table stays virtualized (CS-06, `@tanstack/react-virtual`); move keys scroll the selected row into view (`scrollToIndex`, page = visible rows — B1; real-webview check EVD-cs-08a-2, jsdom has no layout). The inspector payload is bounded in Rust (containers ≤ 64, env ≤ 128/container, labels/annotations ≤ 64, conditions ≤ 16, byte caps — design.md §Frozen interfaces), so the body is plain scrollable text (**proposed**: no virtualization needed at these caps); 1000+ pods never reach the inspector — it describes exactly one pod.

## 5. Interaction

Mouse: click a row (not its Logs button) → select + focus grid (P5); click the row's **Logs** button → CS-15 logs, unchanged; click `Refresh`/`Retry` in the inspector; scroll both regions natively. No row context menu, no drag, no multi-select in this change (the demo `⋯` menu = CS-08b/12). Tab context menu stays CS-18a (Move to / Pin / Close / Close all).

Keyboard — every action reachable; command IDs per ui-shell.md §6.3, when-clause `tableFocus` (= `pods-scroll` focused) + row selected unless noted. Keys are handled **only** when the event target is the grid itself; keys on child controls (e.g. the Logs button) never trigger row actions (P12):

| Key | Where | Action | Command ID | Pinned by (test keys, feature.md §3.1) |
|---|---|---|---|---|
| `↑` / `↓` | grid | move selection one row, clamp at edges, no wrap; `preventDefault` + scroll into view | — (view-local) | P3/P4, S4 |
| `PgUp` / `PgDn` | grid | page by visible rows (`max(1, pageSize)`) | — | S5, K5 |
| `Home` / `End` | grid | first / last row (Shift ignored) | — | P3, S3/S5 |
| click row | grid | select + focus grid | — | P5 |
| `Enter` | grid + selection | open/focus inspector tab (right); **focus stays on grid** | `resource.openInspector` | A2, P7 |
| `d` | grid + selection | same tab (dedupe); focus moves into `inspector-view` after render — even mid-load | `resource.describe` | A3, P7 |
| `l` | grid + selection | same `openLogs(pod)` as the Logs button → bottom zone | `resource.logs` | A4, P7 |
| `s` / `y` / `Shift+F` | grid + selection | hint only (S9), 4 s / next handled key; nothing opens, no request | `resource.shell` / `resource.yaml` / `resource.portForward` (handlers arrive CS-10/09/11) | P9, A5, K8 |
| `/` | grid (bubbles, **not** prevented) | focus `filter-input` | `table.filter` | P11, A7 |
| `r` | grid (bubbles, **not** prevented) | refresh live view (resubscribe) | `workbench.refresh` | P11, A7 |
| Ctrl/Meta/Alt + any key, `g`, `Delete`, `Backspace`, `Shift+Enter`, uppercase letters, plain `f`, unknown letters | grid | nothing (no mutation ever — D5; destructive only via CS-12 dialog) | — | P10, A6, K2–K4 |
| action keys, no selection | grid | nothing, no hint | — | P8 |
| `Tab` | inspector | native order: root (programmatic only, `tabIndex=-1`) → `Refresh` → `Retry` when present (**proposed** order; content is non-interactive text) | — | native elements |
| `Enter`/`Space` | `Refresh` / `Retry` | activate (native buttons) | — | I3/I6 |

Focus model: `Enter` keeps DOM focus on `pods-scroll` so ↑↓ browsing continues (ruling Q3); `d` focuses the inspector root (A3) — from there `Tab` reaches the real buttons, and the grid is one zone-switch away (CS-18a focus commands, unchanged). Selection model: exactly one row, keyed `namespace/name`; live updates follow the key; a disappeared row keeps the cursor index, clamped (ruling Q9; selection tests S6–S8, P6). Opening the same pod again focuses the existing tab — the inspector never follows the selection (ruling Q7). Registry/`keybindings.json`/cheat-sheet registration: CS-16 (ui-shell.md "Cập nhật CS-08a" item 2).

## 6. Accessibility

- **Pinned** (tests/stub headers): table semantics stay `<table>`/`cell` — **never** `role="grid"` (frozen by `PodsTable.logs.test.tsx` `getAllByRole("cell")`; design.md §"Sự thật đã kiểm" 6). `pods-scroll` `tabIndex=0` + `aria-activedescendant` = selected row's stable non-empty `id` (absent when nothing selected); selected `<tr>` `aria-selected="true"`, others never `"true"` (P2/P3). `aria-activedescendant` (not roving tabindex) because virtualized rows unmount — roving tabindex would lose focus (design.md fact 6). Inspector root: `role="region"`, `aria-label="Inspector · pod/<name>"`, `tabIndex=-1`, rendered in every state (I1). Hint: `role="status"` (polite live region, P9). Row Logs button keeps `aria-label="Logs for <pod>"` (CS-15).
- **Proposed**: row `id` scheme `pod-row-<namespace>-<name>` (only stability + non-emptiness are pinned; ns/name are DNS-restricted charsets, so the joined id is valid and unique per key even in all-namespaces views); visible focus ring on `pods-scroll` and on the selected row via design tokens; summary rendered as label/value pairs (labels are plain text, values carry the frozen testids).
- Status is never colour-only (ui-shell.md §10, D3): table status chips keep icon + text (CS-05); the OOM badge is **text `OOMKilled` + icon** (icon glyph **proposed**: `⚠`, `aria-hidden`, err token) — never colour alone (I9; design.md §Gate); stale is the text marker `stale` + the `stale-tab` panel text; errors are text reason/hint/message.
- Screen readers: selection is announced through `aria-activedescendant` + `aria-selected`; the hint announces via `role="status"`; the inspector is a labelled region reachable by landmark navigation; `aria-rowcount`/`aria-rowindex` stay as CS-06.
- Focus visible, keyboard-only 100% (DoD #6): every control is a real `<button>`; no key requires a mouse. Contrast in **both themes** via `ui/src/index.css` tokens only (C1, ui-shell.md §8) — no hex in components; skeleton/hint motion respects `prefers-reduced-motion` (ui-shell.md §10); axe-core CI (WCAG 2.2 AA) applies as for every view.

## 7. Untrusted content rendering

Per ui-shell.md §9, ipc-contract.md §8 / "Cập nhật CS-08a" item 4–5 and feature.md §7 (details not repeated): every cluster string is sanitized **twice** — Rust `sanitize_text` (control/bidi → U+FFFD, byte caps + ` …[truncated]`, list caps + `truncated`) and again in the UI through `displayText`/`stateText`/`envSourceText`/`quantityOf` (CS-15 `sanitizeLogText`) — then rendered exclusively as React text nodes. No `dangerouslySetInnerHTML` (ESLint-enforced), no element ever created from cluster text (I13 proves `<img src=x onerror=…>` stays literal and U+202E/ANSI are neutralised), no remote images (CSP `img-src 'self' data: blob:`). Secret **values** are structurally absent: references only (`secret <name>/<key>`, `all keys of secret <name>`), sensitive literal env/label/annotation names → `***REDACTED***`, last-applied annotation → size only, command/args omitted (B8; D11–D13, W1, I11). Errors never quote the apiserver body (reason tokens / static messages). Describe content is DATA, never instructions (docs/agent/00-rules.md); nothing is logged.

## 8. Test & evidence mapping

Full per-test index (91 acceptance tests, names only): feature.md §3.1. State → acceptance tests → evidence (design.md §"Evidence plan"). Acceptance-test keys below are the file keys of feature.md §3.1 (D/W/K/S/H/U/P/I/A + number) — e.g. "S1–S8" in the tests column are the `selection.test.ts` tests, **not** the wireframe IDs of this doc:

| State (wireframe) | Acceptance tests | Evidence |
|---|---|---|
| S1 selected row + inspector | P1–P6, A1, A2, S1–S8; content I1, I7–I14 | EVD-cs-08a-1 (selected row + OOM inspector: QoS, requests/limits with cpu limit `—`, OOMKilled badge, `secret <name>/<key>` env, `Fetched … · source: kube API`) |
| S2 skeleton | I2 | EVD-cs-08a-2 (video shows the load); real-webview focus-while-loading (`d` mid-load) also EVD-cs-08a-2 |
| S3 populated | I1, I7–I14, H1–H7, U1–U5; DTO D3–D10, W1–W2 | EVD-cs-08a-1 |
| S4 refresh | I6 | EVD-cs-08a-1 (fetched label); behaviour pinned by I6 |
| S5/S6 errors | I3, I4; D16–D21, W3–W6 | EVD-cs-08a-3 (test logs; error frames have no dedicated screenshot in the evidence plan) |
| S7 unsupported target | I5 | EVD-cs-08a-3 |
| S8 stale | A8 | EVD-cs-08a-3 (A8); tab markers frozen CS-18a (TabStrip/App.shell suites stay green) |
| S9 hint | P9, A5, K8 | EVD-cs-08a-2 (s/y/Shift+F in the video); **4 s auto-expiry: manual in EVD-cs-08a-2** (timer, no jsdom test) |
| S10 empty pods | P8 (inert keys); CS-05/06 empty-state suites (regression, unmodified) | EVD-cs-08a-3 |
| S11 truncated | I14, D14–D15, D22 | EVD-cs-08a-3 |
| S12 no selection | P2, P8 | EVD-cs-08a-2 (initial state before first ↑↓) |
| scroll-into-view, ↑↓ paging feel | P3/P4 (logic); no jsdom layout | EVD-cs-08a-2 (manual, real webview) |
| command-body order (validate → NotFound → network) | review only (`k8x-app` has no test targets, tauri#14580) | EVD-cs-08a-1/2/3 + review (design.md §"Test strategy") |

Evidence capture: kind/fixture cluster only, masked per design.md; **EVD-cs-08a-1 in both themes (light + dark)** per the ui-ux template — theme coverage is this doc's addition (the design plan pins content), same precedent as CS-15. EVD-cs-08a-2 video sequence: ↑↓ → Enter (focus stays) → `d` (focus moves) → `l` (logs bottom) → `s`/`y`/`Shift+F` (hints + expiry) → `/` (filter). EVD-cs-08a-3: `just check` + `just ui-check` + `BASE_REF=ai/cc/p1-integration just guard` + `just it "-E 'binary(describe)'"` logs. Files land in `openspec/changes/cs-08a-row-keys-describe/evidence/` (tasks.md step 11).

## 9. Out of scope / open questions

- Out of scope: feature.md §8 (Events + volumes/probes/tolerations + copy-as-kubectl = CS-08b; shell/YAML/port-forward handlers = CS-10/09/11 — hints only here; generic describe = CS-13a; live/watch inspector = ruling Q8; selection-following inspector = ruling Q7; metrics usage/%req/%lim = CS-17; registry/cheat-sheet = CS-16; layout persist = CS-07; no edits to frozen shell files, Zone A, or dependencies). The demo inspector's subtabs and action buttons are visual reference only (§1).
- Open questions: none blocking — the nine architect rulings are decided (feature.md §9.1); remaining non-blocking notes in feature.md §9.2 (`message` fields not displayed by the frozen helpers; DTO fields without pinned slots; title-based section refs; test counts verified).
- **Collected proposed decisions** (this doc's calls on unpinned surfaces; each is independently rejectable at design review without touching any frozen identifier):
  1. Skeleton immediate, shape-of-content shimmer rows, reduced-motion aware (S2).
  2. Summary as label/value pairs; labels `Status/QoS/Node/Pod IP/Controlled by/Service account`; extra rows `Phase`, `Host IP`, `Priority`, `Created` for the DTO fields with no pinned testid (S3; feature.md §9.2.2).
  3. Per-container `Ready <true|false>` line and `Ports` line (`<name> <port>/<protocol>`, name/protocol omitted when null) — DTO fields with no pinned testid (S3; feature.md §9.2.2).
  4. Env `<li>` separator `NAME: <envSourceText>`; envFrom on its own line labelled `Env from:` before the frozen phrase; empty Ports/Env/Env-from sections hidden (S3).
  5. Conditions `type · status · reason` with `—` for a null reason; labels/annotations one `key=value` per line (S3).
  6. `inspector-truncated` text: `Payload truncated — some entries were cut to fit the describe bounds.` (S11).
  7. Hint placement: inside `PodsTable`, directly below `pods-scroll`, muted status line (S9).
  8. Row `id` scheme `pod-row-<namespace>-<name>`; selected-row tint via tokens (S1, §6).
  9. OOM icon glyph `⚠` (aria-hidden) beside the frozen text, err token (S3).
  10. Inspector header layout: pod target heading + `inspector-fetched` + `Refresh` on one row; Tab order root → Refresh → Retry; unsupported-target frame keeps Retry (S3/S7, §5).
  11. Inspector body plain `overflow-auto` (bounded payload, no virtualization) (§4).
