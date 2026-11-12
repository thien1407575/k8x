# cs-17-pod-metrics — UI/UX

> **Gate scope: A only** (design.md Q8, architect ruling). This document covers the pure display contract of `ui/src/lib/metrics/usage.ts`, the adapters `api.podUsage`/`podUsageList` (`ui/src/lib/api.ts`), the mock fixtures, and `RefreshGate` pacing — the copy already pinned by `ui/src/lib/metrics/usage.test.ts` and `ui/src/lib/api.metrics.test.ts`. **Step A renders no new pixels**: no component changes are allowed (tasks.md §Allowed files A). Step B (inspector Usage section, optional CPU/MEM columns, App wiring) is described only as §9.1 "planned, not in gate A" and gets its own addendum + design re-review after CS-08a merges.
>
> Shell references (cite, do not redefine — ui-shell.md §13): layout §2, activity model §3, table rules §5.3, keybindings §6.3, state matrix §7 (`metrics-unavailable` row), untrusted rendering §9, a11y §10; CS-17 specifics: ui-shell.md §16, ipc-contract.md §5.2/§6.3/§17. Visual reference: `docs/vi/design/k8x-ui-demo.html` (draft direction only — ui-shell.md §1: doc + DECISIONS win over demo). Frozen copy/behaviour source: `openspec/changes/cs-17-pod-metrics/design.md` §TypeScript + the two vitest files; feature behaviour: `feature.md` B29–B40.

## 1. Placement

- **No new activity, view, panel, or keybinding in Gate A.** The change's eventual surfaces are the pods table columns and the inspector (ui-shell.md §5.2 row "Pod resource usage (metrics-server)", P1, CS-17; §16) — both Step B.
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
- Sort/truncation display: `truncated` flags exist on the wire (>2000 items / >64 rows); how they render is Step B (column mechanics = CS-06b-1, ui-shell.md §16.2).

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

- Keyboard: **no new bindings**. When Step B wires the views, manual refresh uses the existing `workbench.refresh` (`r`, when `tableFocus` — ui-shell.md §6.3) through `tryStart(true)`; automatic refresh runs only while the view is visible (ui-shell.md §16.4). Nothing to register in Gate A.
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

After CS-08a merges and this branch rebases (tasks.md steps 11–14), the designer writes a **ui-ux.md addendum** and Claude re-reviews `design-review.md` against the new SHA before any Step B code. Scope, already outlined by design.md §"Bước B" and ui-shell.md §16 (not re-specified here): a "Usage" section in the inspector (per-container usage | request | limit | % req | % lim + pod total, source/sample-time line, sidecar label, shared refresh), optional `CPU (metrics-server)` / `MEM (metrics-server)` table columns using the CS-06b-1 column mechanism (default visible when the list is `available`; Q7: hidden + one-time notice when the cluster has no metrics-server), and App wiring of `podUsageList` + `RefreshGate`. Component identifiers, props, testids, layout mockups and per-state screenshots (EVD-cs-17-2/3) are **frozen in that addendum**, not here — this document invents none.
