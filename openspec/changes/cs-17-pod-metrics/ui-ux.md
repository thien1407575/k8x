# cs-17-pod-metrics — UI/UX

> **Gate scope: A only** (design.md Q8, architect ruling). This document covers the pure display contract of `ui/src/lib/metrics/usage.ts`, the adapters `api.podUsage`/`podUsageList` (`ui/src/lib/api.ts`), the mock fixtures, and `RefreshGate` pacing — the copy already pinned by `ui/src/lib/metrics/usage.test.ts` and `ui/src/lib/api.metrics.test.ts`. **Step A renders no new pixels**: no component changes are allowed (tasks.md §Allowed files A). Step B (inspector Usage section, optional CPU/MEM columns, App wiring) is described only as §9.1 "planned, not in gate A" and gets its own addendum + design re-review after CS-08a merges.
>
> Shell references (cite, do not redefine — ui-shell.md §13): layout §2, activity model §3, table rules §5.3, keybindings §6.3, state matrix §7 (`metrics-unavailable` row), untrusted rendering §9, a11y §10; CS-17 specifics: ui-shell.md §17, ipc-contract.md §5.2/§6.3/§17. Visual reference: `docs/vi/design/k8x-ui-demo.html` (draft direction only — ui-shell.md §1: doc + DECISIONS win over demo). Frozen copy/behaviour source: `openspec/changes/cs-17-pod-metrics/design.md` §TypeScript + the two vitest files; feature behaviour: `feature.md` B29–B40.

## 1. Placement

- **No new activity, view, panel, or keybinding in Gate A.** The change's eventual surfaces are the pods table columns and the inspector (ui-shell.md §5.2 row "Pod resource usage (metrics-server)", P1, CS-17; §17) — both Step B.
- What Gate A ships is the **display contract** those surfaces will consume:
  - `ui/src/lib/metrics/usage.ts` — pure helpers (no React, no Tauri): formatting, reason/sample labels, `usageCell`, `usageKey`/`indexUsage`, `RefreshGate`.
  - `ui/src/lib/api.ts` — `podUsage` / `podUsageList` adapters over IPC `resource_pod_usage` / `resource_pod_usage_list` (ipc-contract.md §17); the only module that touches Tauri (DECISIONS #14).
  - `ui/src/lib/metrics/fixtures.ts` — READ-ONLY mock payloads (kept out of `mock-data.ts`, which CS-08a edits in parallel — fixtures.ts header).
- How the user gets there **today**: nowhere visible — mock mode (`pnpm dev`, `VITE_K8X_MOCK`/`!isTauri()`) serves the adapters, but no component consumes them yet. Mock context `kind-k8x-test` has usage; switching to `prod-eu-west` exercises the unavailable path (Q9 ruling; `api.metrics.test.ts`).

## 2. Mockup

Gate A's "states" are the exact `{ text, title }` fragments and label strings the helpers produce. ASCII wireframes below are **lib output**, not layout; every state is shown. Layout mockups (inspector section, table columns) are deferred to the Step B addendum (§9.1). Examples use the pinned test data (`usage.test.ts`: summary `checkout/checkout-api-6b8d7f5c9-q8f2j`, usage 130m / 144Mi, sample available, windowSecs 30, ageSecs 5).

### 2.1 Main state — populated usage cell (`usageCell`, available)

```
CPU cell                              MEM cell
┌────────┐                            ┌────────┐
│ 130m   │                            │ 144Mi  │
└────────┘                            └────────┘
title: "130m · metrics-server ·       title: "144Mi working set ·
        30s window · 5s ago"                  metrics-server · 30s window · 5s ago"
```

Memory always says **working set** in the tooltip (UXR-30; pinned `usageCell › formats usage with source + age in the tooltip; memory says working set`).

### 2.2 Not loaded (`state === null`)

```
┌────┐
│ —  │
└────┘
title: "metrics not loaded"
```

### 2.3 List unavailable (cluster-level; wins over any item state)

```
┌────┐
│ —  │
└────┘
title: "metrics-server not available — install it"
        └──────── reasonLabel ────────┘  └ hint ┘
```

(Example hint `install it` is the test fixture; real hints are static Rust strings — §4.3.) Every cell of the list shows this same reason (B37 ordering: list state first).

### 2.4 No item for this pod (list available, pod absent from `items`)

```
┌────┐
│ —  │
└────┘
title: "no sample for this pod"
```

### 2.5 Item sample unavailable (e.g. stale — Q6: numbers hidden)

```
┌────┐
│ —  │
└────┘
title: "sample too old — check metrics-server"
```

Same shape for every item reason (`noSample`, `podTooNew`, …): `—` + `<reasonLabel> — <hint>`. Mock example: fixture pod `checkout-api-7d9f8b6c4-x2k9p` has `sample unavailable {noSample}` with its requests/limits kept (fixtures.ts) — the cell is `—`, the spec numbers remain available to the inspector (Step B).

### 2.6 Sample label (`sampleLabel`) — all states

```
available, window known:    "metrics-server · 30s window · 12s ago"
after 50.9 s on screen:     "metrics-server · 30s window · 1m ago"   (age = ageSecs + floor(elapsedMs/1000))
very old (7200 s):          "metrics-server · 30s window · 2h ago"
window unknown (null):      "metrics-server · 12s ago"
unavailable:                "metrics-server · unavailable"
```

Age buckets: `<s>s` below 60, `<m>m` below 3600, else `<h>h` (usage.ts header; pinned `sampleLabel`, 2 its).

### 2.7 Percent figures (`formatPercent`) — all states

```
usage known, request 250:   "50%"        over 100:  "310%"      real zero: "0%"
usage unknown (pct null):   "—"
no request declared:        "no request"        no limit declared: "no limit"
```

`reference === null` wins over `pct === null` (pinned). `% of request` and `% of limit` are always two separate figures (UXR-30; computed in Rust — design.md).

### 2.8 Reason copy (`reasonLabel`) — all states (frozen, design.md §TypeScript)

```
metricsApiUnavailable → "metrics-server not available"
forbidden             → "no permission for metrics.k8s.io"
podTooNew             → "pod too new — first sample pending"
stale                 → "sample too old"
podNotRunning         → "pod not running"
noSample              → "no sample for this pod"
timeout               → "metrics request timed out"
tooLarge              → "metrics response too large"
invalidResponse       → "invalid metrics response"
error                 → "metrics request failed"
<any new reason>      → "metrics unavailable"      (additive enum fallback)
```

All labels distinct, >5 chars, **no digits** (pinned `reasonLabel`, 3 its).

### 2.9 Number formatting — examples (pinned `formatCpuMillis` / `formatMemoryBytes`)

```
CPU:  0→"0m"  250→"250m"  999→"999m"  12.2→"13m"  1000→"1"  1500→"1.5"  2050→"2.05"  12000→"12"
MEM:  0→"0Ki"  512→"1Ki"  1536→"2Ki"  1Mi→"1Mi"  1.5Mi→"1.5Mi"  128Mi→"128Mi"  1Gi→"1Gi"  1.25Gi→"1.25Gi"  8Gi→"8Gi"
null / negative / NaN → "—"   (never invent a number)
```

## 3. Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/lib/metrics/usage.ts` (pure lib) | wire types from `ui/src/lib/bindings.ts` (`PodUsageList_Serialize`, `PodUsageSummary_Serialize`, `MetricsSample_Serialize`, `MetricsListState`, `UnavailableReason`) | `formatCpuMillis`/`formatMemoryBytes`/`formatPercent`, `reasonLabel`, `sampleLabel`, `usageKey`/`indexUsage`, `usageCell`, `RefreshGate`; constants `USAGE_SOURCE_LABEL`/`NO_VALUE`/`USAGE_REFRESH_FLOOR_MS`/`MANUAL_REFRESH_MIN_MS` |
| `ui/src/lib/api.ts` — `podUsage`, `podUsageList` (adapters) | Tauri: `commands.resourcePodUsage` / `commands.resourcePodUsageList` (no events); mock: `./metrics/fixtures` | call + rethrow typed `IpcError` unchanged; mock-mode payloads per frozen doc comments (feature.md B39/B40) |
| `ui/src/lib/metrics/fixtures.ts` (READ-ONLY) | — | `MOCK_POD_USAGE`, `MOCK_METRICS_UNAVAILABLE_CLUSTERS = ["prod-eu-west"]`, `MOCK_METRICS_HINT`, `EMPTY_FIGURES` |
| `ui/src/lib/bindings.ts` (regen only, no drift) | tauri-specta | wire types; tasks.md step 5 |
| `crates/k8x-kube/src/metrics.rs` (Rust, Zone B) | kube `Client::request_stream` (capped GET) | fetch/classify/join; produces `PodUsage`/`PodUsageList` |
| `crates/k8x-app/src/metrics.rs` (Rust, Zone B) | `AppState` connection lookup | validate + 2 request/response commands; no task/event/state |

No React component is added or modified in Gate A (tasks.md §Allowed files A; §FORBIDDEN lists the CS-08a/CS-06b-1 files).

## 4. States (each needs wireframe or exact description)

State matrix authority: ui-shell.md §7 — row `metrics-unavailable`: **"—" + lý do + cách khắc phục, không bao giờ `0`**; numbers that are shown carry source + sample time (§5.3). Gate A instantiates that row as the lib contract below.

### 4.1 loading

- Gate A has no fetch orchestration; "not loaded" is `state === null` passed to `usageCell` → §2.2 (`—` / `metrics not loaded`).
- Skeleton shape/timing for the actual views is the shell rule (ui-shell.md §7 `loading`: skeleton, no full-screen spinner) and is specified in the Step B addendum. No spinner/skeleton code in Gate A.

### 4.2 empty

- List `available` with `items: []` (or a pod missing from `items`): §2.4 — `—` / `no sample for this pod`. No call-to-action text is defined at lib level; the shell empty-state rules (ui-shell.md §7 `empty:no-object`) apply to the table in Step B.
- Mock `podUsageList({namespace: "payments"})` → `items: []` (pinned `filters by namespace unless all namespaces`).

### 4.3 populated / unavailable (per reason)

- Populated: §2.1, §2.6, §2.9 — text-only numbers; tooltip = usage · source · window · age (memory: "working set"). request/limit are **not** in the table tooltip (Q3 ruling — follow-up); the inspector gets them from `PodUsage` in Step B.
- Unavailable: §2.3/§2.5/§2.8 — `—` + frozen reason label + hint. Hint contract (feature.md B6): static, actionable, ≥10 chars; `forbidden` names `metrics.k8s.io` + `RBAC`; `metricsApiUnavailable` names `metrics-server`; never server text. Frozen mock hint: `metrics.k8s.io is not served — install metrics-server (kind: add --kubelet-insecure-tls) and retry` (fixtures.ts).
- Stale (>300 s): numbers hidden, `sample too old` (Q6 ruling; §2.5). Future sample: age 0, still shown (feature.md B11).
- Requests/limits from the spec keep showing even when usage is unavailable (feature.md B9; spec.md) — rendering belongs to Step B, the payload contract is Gate A.
- Sort/truncation display: `truncated` flags exist on the wire (>2000 items / >64 rows); how they render is Step B (column mechanics = CS-06b-1, ui-shell.md §15).

### 4.4 error per IpcError kind

Metrics problems are **never** `IpcError` (ipc-contract.md §17.3) — they are §4.3. Real `IpcError`s come only from the command boundary; rendering follows ui-shell.md §7 (cite, not redefined):

- `invalid` → message names the field (`clusterId`/`namespace`/`pod`/`allNamespaces`/`labelSelector`), echo ≤64 chars escaped (feature.md B28). No new copy invented in Gate A.
- `notFound` → `cluster <id> is not connected`; no auto-connect (design.md §k8x-app).
- `k8s` → code + reason + hint from the pod GET (`map_kube_error`; timeout reason `timeout`) — ui-shell.md §7 `error:k8s`/`forbidden` rows.
- Retry action: a new call paced by `RefreshGate` (§5); no error-specific retry button is defined in Gate A.

### 4.5 disconnected / context switched / permission denied

- Disconnect, namespace/cluster switch, unmount, window close → `RefreshGate.dispose()`; every later `tryStart` (auto or manual) returns `false` (Q2 ruling; pinned `refuses everything after dispose`). No Rust teardown needed — request/response only, nothing runs after the window closes (ipc-contract.md §17.1).
- Shell-level stale/disconnected rendering (keep old data, dim + `stale since…`) is ui-shell.md §4.2/§7 — Step B applies it; Gate A only guarantees no further requests.
- Permission denied on metrics (403) is **not** a banner/auth state: it is §4.3 `forbidden` with the RBAC hint (ui-shell.md §4.2: 403 is per-view; feature.md B17).

### 4.6 long data (1000+ rows)

- Wire caps: ≤2000 list items, ≤64 container rows/pod, `truncated: true` beyond (feature.md B13/B24/B29). `indexUsage` builds a `Map` keyed `namespace/name` for O(1) cell lookup (pinned `usageKey / indexUsage`).
- Virtualization/"load more" is the table's existing mechanism (ui-shell.md §5.3, CS-06/CS-06b-1) — not redefined here, not built in Gate A.

## 5. Interaction

Gate A interaction is the **programmatic refresh contract** (no mouse/keyboard surface is added):

| API | Semantics (pinned `RefreshGate`, 5 its) |
|---|---|
| `new RefreshGate(floorMs?, now?)` | default floor `USAGE_REFRESH_FLOOR_MS` (15 000 ms); a smaller floor is clamped **up** to 15 s; injectable clock for tests |
| `tryStart(manual = false)` | `true` = send one request now, then call `finish()`. `false` while `inFlight` (even manual), while under the floor (auto: 15 s from previous **start**; manual: `MANUAL_REFRESH_MIN_MS` = 1 s), or after `dispose()` |
| `finish()` | clears `inFlight`; cooldown keeps running from the start time |
| `dispose()` | permanent refusal (unmount/disconnect/window close) |
| `get inFlight` | whether a request is currently outstanding |

```
              tryStart() = true                    finish()
   READY ────────────────────────────▶ IN FLIGHT ─────────────▶ COOLDOWN
     ▲                                     │                        │
     │   tryStart(any) = false while       │                        │ auto: ≥ 15 s from last start
     │   in flight / under floor           │                        │ manual: ≥ 1 s from last start
     └─────────────────────────────────────┴────────────────────────┘
   dispose() from any state ──▶ DISPOSED  (tryStart always false, permanent)
```

- Keyboard: **no new bindings**. When Step B wires the views, manual refresh uses the existing `workbench.refresh` (`r`, when `tableFocus` — ui-shell.md §6.3) through `tryStart(true)`; automatic refresh runs only while the view is visible (ui-shell.md §17.4). Nothing to register in Gate A.
- Focus order / selection / context menu: unchanged shell behaviour (ui-shell.md §3/§6); no Gate A surface.

## 6. Accessibility

- All Gate A output is **plain text**: `—` plus a written reason and hint — status is never colour-only (ui-shell.md §10, D3). Reason labels contain no digits and are distinct (pinned), so they are unambiguous when read aloud.
- Tooltips are the `title` string of `usageCell` (text, not markup); how they are exposed to assistive tech (native title vs. described-by) is a Step B rendering decision under ui-shell.md §10 (Base UI primitives, focus ring tokens, axe-core, WCAG 2.2 AA).
- No motion, no colour tokens, no theme work in Gate A (light/dark rendering is Step B; ui-shell.md §8).
- Copy is English UI strings (repo convention for `openspec/changes/*` and UI copy); no control characters can reach labels: names are DNS-1123-filtered in Rust, hints are static (feature.md §7).

## 7. Untrusted content rendering

- Cluster-sourced strings (pod/namespace/container names) are filtered to DNS-1123 in Rust before they cross IPC; invalid items/rows are dropped (feature.md B13/B14). Rendering is **text-only**; `dangerouslySetInnerHTML` is forbidden (ui-shell.md §9.1, ESLint-enforced; tasks.md §FORBIDDEN).
- Hints/labels are static — server error text never reaches the UI (MARKER tests: `forbidden_metrics_are_unavailable_not_an_error_and_never_echo_the_body`, `list_failures_are_an_unavailable_state_not_an_error`). Validation echoes are ≤64 chars and `escape_default`-escaped (no ANSI/control injection).
- Timestamps are RFC 3339-validated in Rust; a sample for another pod is rejected (`invalidResponse`) — no cross-pod data leakage into a row.
- No Secret values anywhere in this feature; mock fixtures are synthetic (fixtures.ts header; ipc-contract.md §8.7).

## 8. Test & evidence mapping

UI acceptance tests (vitest, committed [red]; names = `describe › it`):

| State / behaviour | Test |
|---|---|
| constants frozen (§2, §5) | `usage.test.ts › constants › are frozen` |
| CPU/MEM/percent formatting (§2.7, §2.9) | `usage.test.ts › formatCpuMillis` (3), `› formatMemoryBytes` (4), `› formatPercent` (2) |
| reason copy + fallback (§2.8) | `usage.test.ts › reasonLabel` (3) |
| sample label, all states (§2.6) | `usage.test.ts › sampleLabel` (2) |
| row keying / index (§4.6) | `usage.test.ts › usageKey / indexUsage` (1) |
| cell: populated + all missing-data states (§2.1–§2.5) | `usage.test.ts › usageCell` (2) |
| refresh pacing + dispose (§5) | `usage.test.ts › RefreshGate` (5) |
| adapter mock: deep copy / unavailable fallback / typed 404 (§4.3, §4.4) | `api.metrics.test.ts › api.podUsage — fixture mode` (3) |
| adapter mock: ns filter / all-ns / `prod-eu-west` unavailable (§4.2, §4.3, Q9) | `api.metrics.test.ts › api.podUsageList — fixture mode` (3) |

Evidence (design.md §Evidence plan; docs/agent/04-evidence.md):

- **EVD-cs-17-1** (Gate A): real logs — `just check`, `just ui-check`, `BASE_REF=ai/cc/p1-integration just guard`, `just it "-E 'binary(pod_metrics)'"` on kind without metrics-server (`metricsApiUnavailable`), optionally with metrics-server installed (`available`). Gate A ships **no rendered surface**, so per-state screenshots are not applicable yet; the lib copy above is pinned by the vitest rows instead.
- **EVD-cs-17-2 / EVD-cs-17-3** (Step B, deferred): screenshots of the inspector Usage section and the pods table columns — per state, light + dark — captured when the Step B addendum is implemented (tasks.md steps 12–14). Mask: kind/fixture clusters only.

## 9. Out of scope / open questions

Out of scope for Gate A (feature.md §8): any component/CSS change, inspector/table rendering, column show-hide mechanics, sort comparators, Prometheus (P2), request/limit in table tooltips (Q3 follow-up), new keybindings, settings, events/tasks.

**No open questions.** UX-relevant architect rulings (Claude, 2026-11-12 — decided, recorded for traceability): Q2 pacing 15 s/1 s/1-in-flight/dispose (§5); Q3 tooltip = usage · source · window · age, request/limit = follow-up (§4.3); Q6 stale > 300 s hides numbers (§2.5); Q7 no metrics-server → hide both columns + one-time notice (detail in Step B, §9.1); Q9 mock default kept (`kind-k8x-test` has usage, `prod-eu-west` does not — §1); metrics errors never `IpcError` (§4.4). Full ruling list: feature.md §9.

### 9.1 Step B — planned, not in gate A

After CS-08a merges and this branch rebases (tasks.md steps 11–14), the designer writes a **ui-ux.md addendum** and Claude re-reviews `design-review.md` against the new SHA before any Step B code. Scope, already outlined by design.md §"Bước B" and ui-shell.md §17 (not re-specified here): a "Usage" section in the inspector (per-container usage | request | limit | % req | % lim + pod total, source/sample-time line, sidecar label, shared refresh), optional `CPU (metrics-server)` / `MEM (metrics-server)` table columns using the CS-06b-1 column mechanism (default visible when the list is `available`; Q7: hidden + one-time notice when the cluster has no metrics-server), and App wiring of `podUsageList` + `RefreshGate`. Component identifiers, props, testids, layout mockups and per-state screenshots (EVD-cs-17-2/3) are **frozen in that addendum**, not here — this document invents none.

---

# ADDENDUM — Step B (Gate B): inspector Usage section + pods usage columns + App wiring

> **Gate B scope** (design.md Q8 + §"Bước B" freeze `f2eb0c4`; tasks.md step 12b). This addendum extends the Gate A document above — the Gate A sections are unchanged and remain the contract for `usage.ts`, the adapters and the fixtures. It instantiates §9.1 ("planned, not in gate A") and ui-shell.md §17. **No Step B code until Claude's `design-review.md` Gate B `VERDICT: APPROVED` matches the new SHA** (DECISIONS #28). Zone **C** only (`ui/**` + docs); base integration `9d03055` (CS-17 A, CS-08a, CS-08b-1, CS-06b-1, CS-13a-1, CS-H1 + CS-H1c). **No new IPC command, no Rust change, no dependency, no Zone A.**
>
> Frozen sources (used verbatim): design.md §"Bước B" + the stub headers (`ui/src/lib/metrics/listScope.ts`, `ui/src/lib/metrics/usePodUsageList.ts`, `ui/src/components/PodsTable.tsx` usage section, `ui/src/components/PodsUsageTable.tsx`, `ui/src/components/inspector/InspectorUsage.tsx`, `ui/src/components/inspector/InspectorView.tsx` `loadUsage` prop + render slot) + the 81 acceptance tests committed in `ee803fe` ([red]; timing fix `b5ec78b`, count unchanged): `listScope.test.ts` (7), `usePodUsageList.test.tsx` (18), `PodsTable.usage.test.tsx` (13), `PodsUsageTable.test.tsx` (16), `InspectorView.usage.test.tsx` (21), `App.usage.test.tsx` (6). Behaviour items: feature.md B42–B94.
>
> Architect rulings applied (Claude — decided): **Q7** columns hidden + one notice until the scope has **ever** been available; **Q10** notice Dismiss per scope, returns for a new scope; **Q11** keep polling every 15 s while unavailable; **Q12** inspector loads usage **after** describe (sequential, like events); **S1–S4** superseded items accepted (§B.9); **Q3** request/limit in table tooltips stays a follow-up. Evidence: GUI EVD **deferred** (DECISIONS #32) — automated logs only (§B.8). Every number carries **source + sample time**; missing data is `—` + reason, **never `0`** (DECISIONS #30).
>
> Mockup data = the committed fixtures (`ui/src/lib/metrics/fixtures.ts`; `MOCK_PODS` in `ui/src/lib/mock-data.ts`), namespace `checkout`: `checkout-api-6b8d7f5c9-q8f2j` (sample available, window 30 s, age 12 s; total 140m / 176Mi), `checkout-api-7d9f8b6c4-x2k9p` (sample unavailable `noSample`), `checkout-worker-5f7c9d-ml3x8` (no fixture entry → no sample). `<hint>` = a static Rust hint (contract: feature.md B6) — no new copy is invented here. Mock context `kind-k8x-test` shows usage; `prod-eu-west` models the cluster without metrics-server (Q9, Gate A §1).

## B.1 Placement

- **Inspector Usage section** — inside the existing `inspector` activity (no new activity, view, panel or keybinding). `InspectorView` renders `<InspectorUsage clusterId namespace pod loadUsage reloadToken={loadTick}>` **right after the summary grid and before the first container card** (slot already placed at `[red]`, InspectorView.tsx). Entry: `Enter` on a selected pod row (`resource.openInspector`, ui-shell.md §6.3) or row click. The section mounts only once the describe snapshot is shown (Q12); `loadUsage` defaults to `podUsage` — App passes nothing (same pattern as `loadEvents`).
- **Pods table columns** — the live pods view (`workloads` activity): App `renderPodsView` replaces `<PodsTable …/>` with `<PodsUsageTable … usageArgs={liveActivity ? usageListArgsOf(buildArgs(liveActivity, appliedAst, false)) : null} usageRefreshToken={usageRefreshToken} />` (design.md §Bước B App wiring — exactly 3 App changes). Columns `CPU (metrics-server)` / `MEM (metrics-server)` sit **right after `Restarts`, before `Node`**; `Namespace` stays after `Name`, `Actions` stays last (ui-shell.md §5.3/§17.2). The wrapper mounts only while the live pods tab is the active tab of its zone ⇒ the poller runs only while the table is visible.
- Shell references (cite, do not redefine — ui-shell.md §13): layout §2, activity model §3, table rules §5.3, keybindings §6.3, state matrix §7 (`metrics-unavailable` row), column mechanics §15 (user show/hide = §15.6 / CS-06b-2 — **not** this change), untrusted rendering §9, a11y §10, CS-17 specifics §17; ipc-contract.md §17 (the two Step A request/response commands — no new IPC).

## B.2 Mockups (ASCII — every state; regions labelled with component / testid)

### Pods table (`PodsUsageTable` → `PodsTable`)

Frozen header strip without `usage`: `Status · Name · Ready · Restarts · Node · IP · Age` (+ `Namespace` after `Name` when `showNamespace`; + `Actions` last when `onOpenLogs`). With `usage`, the two columns insert after `Restarts`:

```
Status │ Name │ [Namespace] │ Ready │ Restarts │ CPU (metrics-server) │ MEM (metrics-server) │ Node │ IP │ Age │ [Actions]
```

**B.2.1 loading — first result pending** (`state null`, `everAvailable false`; B59)

```
PodsUsageTable
┌──────────────────────────────────────────────────────────────────────────────────┐
│ PodsTable — frozen columns only: no usage cells, no notice                       │
│ Status │ Name                         │ Ready │ Restarts │ Node        │ IP │ Age│
│ ●      │ checkout-api-6b8d7f5c9-q8f2j │ 2/2   │ 0        │ kind-worker │ …  │ 5m │
└──────────────────────────────────────────────────────────────────────────────────┘
load(usageArgs) already called once; nothing usage-related renders until the first result.
```

**B.2.2 available** (`everAvailable` latched → `PodsTable.usage` given; B54/B55/B60)

```
PodsUsageTable — no notice
│ … │ Restarts │ CPU (metrics-server)   │ MEM (metrics-server)     │ Node │ … │
                 th title: "Current CPU    th title: "Current memory
                 usage · source:           working set · source:
                 metrics-server"           metrics-server"

row q8f2j  pod-cpu-checkout-api-6b8d7f5c9-q8f2j:
             text  "140m"
             title "140m · metrics-server · 30s window · 12s ago"
           pod-mem-checkout-api-6b8d7f5c9-q8f2j:
             text  "176Mi"
             title "176Mi working set · metrics-server · 30s window · 12s ago"
           5 s later (elapsedMs = max(0, Date.now() − receivedAt), recomputed each
           render — App re-renders every 1 s): "… · 30s window · 17s ago"
row x2k9p  text "—"  title "no sample for this pod — metrics-server has no sample
                          for this pod yet — containers may be restarting; retry in ~1 min"
row ml3x8  text "—"  title "no sample for this pod"        (no item in the list)
```

**B.2.3 unavailable — never available in this scope (no metrics-server; Q7)** (B63)

```
PodsUsageTable
┌ pods-usage-notice (role="status") ───────────────────────────────────────────────┐
│ metrics-server not available — metrics.k8s.io is not served — install          │
│ metrics-server (kind: add --kubelet-insecure-tls) and retry       [Dismiss]    │
└─────────────────────────────────────────────────────────────────────────────────┘
│ Status │ Name │ Ready │ Restarts │ Node │ IP │ Age │   ← CPU/MEM columns HIDDEN
```

`[Dismiss]` = button `pods-usage-notice-dismiss`, label `Dismiss`, inside the notice. Text = `<reasonLabel(reason)> — <hint>` (here the frozen `MOCK_METRICS_HINT`). **Never two columns of `—`.**

**B.2.4 notice dismissed (Q10)** (B64)

```
(same table as B.2.3 without the notice box — columns still hidden)
Dismiss hides the notice for the CURRENT scope (usageScopeKey), also across later
polls (auto refresh keeps running, Q11). A new scope (cluster / namespace /
allNamespaces / labelSelector change) shows the notice again when still applicable.
```

**B.2.5 once shown, later unavailable — columns stay (no flicker)** (B61)

```
│ … │ Restarts │ CPU (metrics-server) │ MEM (metrics-server) │ Node │ … │
row q8f2j  text "—"  title "metrics-server not available — <hint>"
(no notice above the table — everAvailable is latched for this scope; every cell
shows the list reason; per-item reasons win when the list state is available)
```

**B.2.6 stale sample / per-pod missing figures** (item-level states inside an `available` list; B55/B57)

```
stale item (>300 s, Q6)   text "—"  title "sample too old — <hint>"   (numbers hidden)
item noSample             text "—"  title "no sample for this pod — <hint>"
pod absent from items     text "—"  title "no sample for this pod"
real zero vs missing      cpuMillis 0 → "0m";  memoryBytes null → "—"  (never 0)
```

**B.2.7 truncated list** (columns shown + `truncated`; B68)

```
┌ pods-usage-truncated (role="status") ────────────────────────────────────────────┐
│ Usage shown for 2 pods only — the metrics list was truncated.                   │
└─────────────────────────────────────────────────────────────────────────────────┘
│ … │ Restarts │ CPU (metrics-server) │ MEM (metrics-server) │ Node │ … │
(<itemCount> = view.itemCount; no note for a complete list; note renders ABOVE the table)
```

**B.2.8 error — list call rejected** (B50/B66)

```
┌ pods-usage-notice (role="status") ───────────────────────────────────────────────┐
│ metrics request failed — press r to retry — check the cluster connection       │
│                                                                    [Dismiss]   │
└─────────────────────────────────────────────────────────────────────────────────┘
│ Status │ Name │ Ready │ Restarts │ Node │ IP │ Age │   ← columns hidden (never available)
```

Static copy only: `reasonLabel("error")` + ` — ` + `USAGE_LIST_ERROR_HINT`. The `IpcError` text itself **never** renders (marker test). Retry = `r` / Refresh (manual floor 1 s) or the next auto poll.

### Inspector (`InspectorView` → `InspectorUsage`)

**B.2.9 loading — first usage load pending** (describe snapshot already shown; B72)

```
InspectorView
  [summary grid — CS-08a, unchanged … inspector-service-account …]
┌ inspector-usage (section aria-label="Usage") ────────────────────────────────────┐
│ Usage (h3)                                                                      │
│ inspector-usage-loading (role="status"): Loading usage…                         │
└─────────────────────────────────────────────────────────────────────────────────┘
  [first container card — CS-08a, unchanged]
```

**B.2.10 available — full section** (fixture q8f2j values; B79–B83)

```
┌ inspector-usage (section aria-label="Usage") ─────────────────────────────────────────┐
│ Usage (h3)                                                                           │
│ inspector-usage-source: "metrics-server · 30s window · 12s ago"                      │
│   (plain text; age re-rendered every USAGE_AGE_TICK_MS = 1000 while shown:           │
│    5 s later → "metrics-server · 30s window · 17s ago")                              │
│                                                                                      │
│ inspector-usage-cpu — <table> with <caption>CPU</caption>                            │
│ ┌─────────────────┬───────┬─────────┬───────┬───────┬──────────┐                     │
│ │ Container       │ Usage │ Request │ Limit │ % req │ % lim    │                     │
│ ├─────────────────┼───────┼─────────┼───────┼───────┼──────────┤                     │
│ │ api             │ 125m  │ 250m    │ 500m  │ 50%   │ 25%      │ …-cpu-api           │
│ │ envoy (sidecar) │ 15m   │ 100m    │ —     │ 15%   │ no limit │ …-cpu-envoy         │
│ │ Pod total       │ 140m  │ 350m    │ —     │ 40%   │ no limit │ …-cpu-total         │
│ └─────────────────┴───────┴─────────┴───────┴───────┴──────────┘                     │
│                                                                                      │
│ inspector-usage-memory — <table> with <caption>Memory (working set)</caption>        │
│ ┌─────────────────┬───────┬─────────┬───────┬───────┬───────┐                        │
│ │ Container       │ Usage │ Request │ Limit │ % req │ % lim │                        │
│ ├─────────────────┼───────┼─────────┼───────┼───────┼───────┤                        │
│ │ api             │ 128Mi │ 256Mi   │ 512Mi │ 50%   │ 25%   │ …-memory-api           │
│ │ envoy (sidecar) │ 48Mi  │ 64Mi    │ 128Mi │ 75%   │ 38%   │ …-memory-envoy         │
│ │ Pod total       │ 176Mi │ 320Mi   │ 640Mi │ 55%   │ 28%   │ …-memory-total         │
│ └─────────────────┴───────┴─────────┴───────┴───────┴───────┘                        │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

Row testids: `inspector-usage-cpu-<name>` / `inspector-usage-memory-<name>` in **wire order**, total row last (`…-cpu-total` / `…-memory-total`). Cells, in order: label (`<name>`, `<name> (sidecar)` for role `sidecar`, `Pod total`) · usage · request · limit (`formatCpuMillis`/`formatMemoryBytes`, `null` → `—`) · `formatPercent(pctOfRequest, requests, "request")` · `formatPercent(pctOfLimit, limits, "limit")`. The CS-08a raw requests/limits block (`source: kube API`) stays unchanged below (B88).

**B.2.11 sample unavailable — `noSample` (fixture x2k9p; spec kept, never 0)** (B84)

```
│ Usage (h3)                                                                           │
│ inspector-usage-source: "metrics-server · unavailable"                               │
│ inspector-usage-unavailable (role="status"):                                         │
│   no sample for this pod — metrics-server has no sample for this pod yet —           │
│   containers may be restarting; retry in ~1 min                                      │
│                                                                                      │
│ CPU table:     api        │ — │ 250m │ 500m │ — │ —                                 │
│                Pod total  │ — │ 250m │ 500m │ — │ —                                 │
│ Memory table:  api        │ — │ 256Mi │ 256Mi │ — │ —                               │
│                Pod total  │ — │ 256Mi │ 256Mi │ — │ —                               │
```

**B.2.12 stale sample (>300 s — Q6: numbers hidden)** (same shape as B.2.11)

```
│ inspector-usage-source: "metrics-server · unavailable"                               │
│ inspector-usage-unavailable (role="status"): sample too old — <hint>                 │
│ tables: usage and % columns all "—"; requests/limits from the spec still shown       │
```

**B.2.13 partial / missing container figures** (B85; `EMPTY_FIGURES` container `app`)

```
│ CPU table:     app        │ — │ — │ — │ no request │ no limit │  …-cpu-app          │
│ Memory table:  Pod total  │ — │ — │ — │ no request │ no limit │  …-memory-total     │
```

`reference === null` wins over `pct === null` (Gate A §2.7). A single missing figure nulls only that cell (feature.md B12): e.g. usage known but no CPU limit → Limit `—` + `% lim` `no limit` (envoy row, B.2.10); memory usage null while CPU usage shows → only the memory cell `—`. Missing is **never** `0`; a real `0` stays `0m`/`0%`.

**B.2.14 truncated container list** (B86)

```
│ inspector-usage-truncated (role="status"):                                           │
│ Showing 2 containers — the pod has more; the total covers these 2 only.              │
(<n> = containers.length; no note when complete)
```

**B.2.15 usage error + Retry** (`loadUsage` rejects; describe stays visible; B73)

```
│ Usage (h3)                                                                           │
│ inspector-usage-error (role="alert"): ⚠ Forbidden — check RBAC: get pods             │
│ [inspector-usage-retry: Retry]                                                       │
```

`⚠ <errorText(err)>` — `errorText` (InspectorView.tsx): `k8s` → `reason — hint`; other kinds → `message` verbatim (k8x's own static messages); unrecognised → `Unexpected error`. Retry reloads **usage only**; no `inspector-error` frame, describe summary + container cards remain.

**B.2.16 reload in flight (shared Refresh)** (B74/B75)

```
(the B.2.10 tables stay visible with the previous figures — NO loading line)
Refresh → describe + events + usage reload; while a usage load is pending further
Refreshes coalesce into exactly ONE follow-up; the new result replaces the old
(an unavailable result swaps in the B.2.11 line).
```

## B.3 Components

| Component (file) | Props / data source (IPC command or event) | Responsibility |
|---|---|---|
| `ui/src/lib/metrics/listScope.ts` (new, pure) | `WatchPodsArgs` → `PodUsageListArgs` | `usageListArgsOf` (same scope as the live subscription; `fieldSelector`/`allowLarge` dropped), `usageScopeKey` (stable 4-field identity, separator-safe) — B42/B43 |
| `ui/src/lib/metrics/usePodUsageList.ts` (new, hook) | `podUsageList` adapter (default `load`); `RefreshGate` from Gate A | one gate per scope; immediate load; 1 s tick → auto 15 s floor (visible only); token → manual 1 s floor (drop while in flight); view `{state, index, receivedAt, truncated, itemCount, everAvailable}`; rejection → static `unavailable/error`; dispose + drop late results — B44–B52. Exports frozen: `LoadUsageList`, `USAGE_TICK_MS` = 1000, `USAGE_LIST_ERROR_HINT`, `PodUsageListView`, `IDLE_USAGE_VIEW` |
| `ui/src/components/PodsTable.tsx` (usage prop only) | `usage?: PodsUsageColumns` `{state, index, elapsedMs}` | 2 columns after `Restarts` + header `title`s; cells `pod-cpu-<name>`/`pod-mem-<name>` = `usageCell(...)` text node + `title` attribute; without `usage` the table is byte-identical — B53–B58. Frozen exports: `USAGE_CPU_HEADER`, `USAGE_MEM_HEADER`, `USAGE_CPU_HEADER_TITLE`, `USAGE_MEM_HEADER_TITLE` |
| `ui/src/components/PodsUsageTable.tsx` (new) | `Omit<ComponentProps<typeof PodsTable>, "usage"> & {usageArgs, usageRefreshToken, loadUsageList?}` | hook + Q7 column rule (`everAvailable`), notice + per-scope Dismiss, truncated note (both ABOVE the table), pass-through of every other prop — B59–B69 |
| `ui/src/components/inspector/InspectorUsage.tsx` (new) | `LoadUsage` (default `podUsage` via InspectorView), `reloadToken` | Usage section: loading/error/Retry, source line + 1 s age tick, unavailable line, CPU + Memory tables, truncated note; in-flight cap + one coalesced follow-up, StrictMode-safe, no auto-refresh — B70–B89. Frozen exports: `LoadUsage`, `USAGE_AGE_TICK_MS` = 1000, `InspectorUsageProps` |
| `ui/src/components/inspector/InspectorView.tsx` (slot already at `[red]`) | `loadUsage?: LoadUsage` (default `podUsage`) | renders `<InspectorUsage reloadToken={loadTick}>` after the summary grid, before the first container card; Refresh bumps `loadTick` for describe + events + usage — B70/B74 |
| `ui/src/App.tsx` (exactly 3 changes) | `usageListArgsOf(buildArgs(liveActivity, appliedAst, false))` | import; `usageRefreshToken` state + bump in `refresh` (shared by `r` and `refresh-pods`); `PodsTable` → `PodsUsageTable` in `renderPodsView`; inspector uses the default loader — B90–B94 |

No new IPC command or event: both surfaces consume the Step A adapters `podUsageList` / `podUsage` (ipc-contract.md §17; DECISIONS #14 — only `lib/api.ts` touches Tauri).

## B.4 States (each wireframed above)

State matrix authority: ui-shell.md §7 — row `metrics-unavailable`: `—` + reason + fix, **never `0`**; shown numbers carry source + sample time (§5.3). Gate A §2/§4 remain the copy contract; this section maps it onto the two surfaces.

- **loading** — *table*: no usage skeleton — the columns are simply absent until the first result (`state null` → B.2.1); the pods table's own loading/empty states are unchanged (CS-05/06, ui-shell.md §7). *inspector*: `inspector-usage-loading` `Loading usage…` (`role="status"`) shown immediately while the **first** load is pending and removed on settle (B.2.9); on reload the previous figures stay (B.2.16). The describe skeleton rules are unchanged (ui-shell.md §7 `loading`). No ms thresholds are invented.
- **empty** — 0 pods → the CS-05 empty state, unchanged. List `available` with `items: []` (or a pod absent from `items`) → cell `—` / `no sample for this pod` (B.2.2, B55). The inspector always has its describe pod; no separate empty state.
- **populated** — B.2.2 / B.2.10. Formatting per Gate A §2.9 (CPU `<1000` → ceil millicores, else cores ≤2 decimals; memory Ki/Mi/Gi; `%` may exceed 100). Age = `ageSecs + floor(elapsedMs/1000)`; table `elapsedMs = max(0, Date.now() − receivedAt)` recomputed each render (App re-renders every 1 s); inspector source line ticks every `USAGE_AGE_TICK_MS` = 1000 while an available sample is shown (B87). Memory is always labelled **working set** (tooltip + caption).
- **unavailable (per reason)** — frozen labels: Gate A §2.8. *Table*: never-available scope → columns hidden + one notice (B.2.3, Q7); ever-available scope → columns stay, cells `—` + `<reasonLabel> — <hint>` tooltip (B.2.5/B.2.6); stale item → `sample too old — <hint>`, numbers hidden (Q6). *Inspector*: `inspector-usage-unavailable` line + `metrics-server · unavailable` source; requests/limits keep rendering; usage/% `—` (B.2.11/B.2.12).
- **error per IpcError kind** — metrics problems are never `IpcError` (ipc-contract.md §17.3). *List rejection* (any kind: `invalid`/`notFound`/`k8s`) → one static notice `metrics request failed — press r to retry — check the cluster connection` (B.2.8); the error text never renders. *Inspector rejection* → `inspector-usage-error` `⚠ <errorText(err)>` + Retry (B.2.15): `k8s` → `reason — hint` (static `map_kube_error` tokens), other kinds → `message` verbatim (k8x-generated, e.g. `cluster <id> is not connected`), fallback `Unexpected error`. Only validate / not-connected / pod-GET errors can reach this frame.
- **disconnected / context switched / permission denied** — scope change (cluster/namespace/allNamespaces/labelSelector) → dispose old gate, reset view, immediate load, drop late results (B51); tab inactive / disconnect → `usageArgs null` → idle (B52/B69); unmount → dispose, pending results dropped without console errors (B52). Shell-level stale/dim rendering is unchanged (ui-shell.md §4.2/§7). Metrics 403 is **not** an auth banner: list → `forbidden` notice/cells with the RBAC hint; inspector → `forbidden` unavailable line (Gate A B17).
- **long data (1000+ rows)** — wire caps ≤2000 list items / ≤64 container rows (Gate A B13/B24/B29); table → `pods-usage-truncated` note with `itemCount` (B.2.7); inspector → `inspector-usage-truncated` note (B.2.14). Virtualization / "load more" stay the table's existing mechanism (ui-shell.md §5.3, CS-06) — unchanged; `indexUsage` gives O(1) cell lookup.

## B.5 Interaction

- **Automatic refresh (table)**: 1 s tick → `gate.tryStart(false)`; a new load at most every 15 s from the previous **start**; only while the wrapper is mounted (live pods tab active) **and** `document.visibilityState !== "hidden"`; continues while unavailable (Q11) so installing metrics-server lights the columns up without a reconnect (B46/B65).
- **Manual refresh (table)**: `r` (`workbench.refresh`, when `tableFocus` — ui-shell.md §6.3) and the `refresh-pods` button both bump `usageRefreshToken` → `tryStart(true)`: ≥1 s since the previous start; while a load is in flight the request is **dropped, never queued**; works while the document is hidden (B48/B93). No new keybinding or command ID.
- **Dismiss**: `pods-usage-notice-dismiss` is a real `<button>` ("Dismiss") — reachable by Tab, activatable by Enter/Space; hides the notice for the current scope only (Q10, B64).
- **Inspector**: shared `inspector-refresh` button reloads describe + events + usage; while a usage load is pending, repeated Refreshes coalesce into exactly one follow-up (B75); `inspector-usage-retry` ("Retry") reloads usage only (B73). **No automatic usage refresh** (S2, B77). `Enter` opens the inspector (existing binding).
- **Focus order / selection / context menu**: notice and truncated note render ABOVE the table in DOM order, so Dismiss is reachable before the grid; row selection, action keys and context menus are unchanged (ui-shell.md §3/§6; PodsTable contract).

## B.6 Accessibility

- Roles pinned by tests: `role="status"` on `pods-usage-notice`, `pods-usage-truncated`, `inspector-usage-loading`, `inspector-usage-unavailable`, `inspector-usage-truncated`; `role="alert"` on `inspector-usage-error`. The source line is plain text (no extra live region invented).
- Structure: `<section aria-label="Usage">` + `<h3>Usage</h3>`; both tables named via `<caption>` (`CPU`, `Memory (working set)`) so they are reachable as `table "CPU"` / `table "Memory (working set)"`; `columnheader`s carry the frozen `title`s; row labels are text (`envoy (sidecar)`, `Pod total`).
- Status is never colour-only (ui-shell.md §10, D3): `—` plus a written reason and hint; a real zero (`0m`, `0%`) is visibly distinct from missing (`—`). Reason labels are distinct and digit-free (Gate A §2.8).
- No new CSS or tokens (`ui/src/index.css` is FORBIDDEN): light/dark contrast and focus rings come from the existing shell tokens/primitives (ui-shell.md §8/§10). Buttons (Dismiss/Retry/Refresh) keep the shell focus-visible behaviour.

## B.7 Untrusted content rendering

- Everything cluster-sourced renders as **text nodes + `title` attributes** — never raw HTML; `dangerouslySetInnerHTML` is forbidden (ESLint-enforced; tasks.md §FORBIDDEN Bước B). Inert-content tests: cell hint (B58), notice hint (B67), inspector hint + container name `<marquee>api</marquee>` (B89).
- List rejection → static hint only; the `IpcError` marker never appears in `document.body` (B66). Inspector error text comes from `errorText` over k8x-generated `IpcError`s (metrics failures arrive as `unavailable` samples, never rejections) — no server body can reach the frame (Gate A §6/§7).
- Pod/namespace/container names are DNS-1123-filtered in Rust before IPC (Gate A B13/B14) and still rendered as text; hints are static Rust strings; validation echoes ≤64 chars escaped. No Secret values anywhere in this feature.

## B.8 Test & evidence mapping

UI acceptance tests (vitest, committed [red] in `ee803fe` + `b5ec78b`; names = `describe › it`):

| File | Tests | States / behaviour covered | feature.md |
|---|---|---|---|
| `ui/src/lib/metrics/listScope.test.ts` | 7 | scope mapping + identity (§B.3, §B.5) | B42/B43 |
| `ui/src/lib/metrics/usePodUsageList.test.tsx` | 18 | idle/mount, 15 s auto + visibility + Q11, 1 s manual + drop, latch, rejection, scope/teardown (§B.4, §B.5) | B44–B52 |
| `ui/src/components/PodsTable.usage.test.tsx` | 13 | frozen columns, placement/titles, all cell states, ns/name join, real zero, inert hint (B.2.2/B.2.6) | B53–B58 |
| `ui/src/components/PodsUsageTable.test.tsx` | 16 | loading/available/age, columns-stay, Q7 notice + Q10 Dismiss + Q11 recovery, rejection notice, truncation, token/idle/unmount (B.2.1–B.2.8) | B59–B69 |
| `ui/src/components/inspector/InspectorView.usage.test.tsx` | 21 | Q12 sequencing, loading/error/Retry, Refresh coalescing, StrictMode, no auto-refresh, placement, both tables, unavailable/partial/truncated, age tick, inert text (B.2.9–B.2.16) | B70–B89 |
| `ui/src/App.usage.test.tsx` | 6 | live-scope polling, `-A`/`-l` follow, Q7 at App level, `r` + Refresh button, Enter → inspector usage (§B.1) | B90–B94 |

Total **81 new tests** (76 red with stubs; 5 green anti-regression guards: hook idle on `args null`, frozen columns without `usage`, no truncated note for a complete list, `usageArgs null` → 0 calls, no usage call on describe error/unsupported target). All 570 existing UI tests must stay green **unmodified** (tasks.md §Trạng thái test Bước B; target UI 651/651).

Evidence (design.md §Evidence plan; docs/agent/04-evidence.md; DECISIONS #32):

- **EVD-cs-17-2** (Step B, automated logs): `pnpm -C ui exec vitest run` (81 new + all existing), `just ui-check`, `BASE_REF=<integration> just guard` (zoneA = 0, test-integrity OK) — tasks.md step 14.
- **GUI EVD-cs-17-2/3: deferred (DECISIONS #32)** — screenshots/video waived until the first demo; this supersedes §9.1's per-state screenshot expectation for this gate. The PR records `deferred (#32)`; the states above are pinned by the vitest rows instead. Mask: kind/fixture clusters only.

## B.9 Out of scope / open questions

Superseded items **accepted** (design.md §Superseded; architect ruling):

- **S1** — no column hiding via CS-06b-1 (that mechanism does not exist — CS-06b-1 only filters by column; resize/hide = CS-06b-2, ui-shell.md §15.6). Visibility = the `usage` prop + the Q7 `everAvailable` rule; user toggle = CS-06b-2.
- **S2** — no inspector auto-refresh (each `podUsage` also GETs the pod — ipc-contract.md §20.8 residual); snapshot = mount + shared Refresh; the age still advances via the display tick.
- **S3** — no sort by usage: CS-06b-1 sort is a whitelist of `kubectl get` JSONPaths over `PodRow`; `ui/src/lib/filter/**` is READ-ONLY. Follow-up: header-click sort (CS-06b-2).
- **S4** — file names: `InspectorUsage.tsx` (matches `InspectorEvents.tsx`), `PodsUsageTable.tsx`, `lib/metrics/{listScope,usePodUsageList}.ts`; no `index.css` change.

Also out of scope: request/limit in table-cell tooltips (Q3 follow-up — tooltip = usage · source · window · age), Prometheus history/throttling (P2), new IPC/bindings, new dependencies, any Rust/Zone A change, `InspectorEvents.tsx`, any App change beyond the 3 frozen ones, rendering `podUsageList`'s `IpcError` text.

**No open questions.** Q7 (hidden + one notice until ever-available), Q10 (Dismiss per scope), Q11 (keep polling while unavailable), Q12 (usage after describe) are decided and instantiated above; feature.md §9 records the full ruling list.
