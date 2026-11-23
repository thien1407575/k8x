# cs-32-metrics — UI/UX

Design gate: Opus self-approves with G1 (DECISIONS #52); `mockup.html` is published for the maintainer to override. Follows the CS-17 Usage section conventions (`—` + reason + fix; source labels; tokens only).

## 1. Placement

Pod Inspector (`InspectorView`), a **History** section directly below **Usage** (`InspectorUsage`, CS-17). Only for pods. No new activity, no palette command, no keybinding (the target must not be reachable by agent-allowed commands — design §1). Open: select a pod → Inspector → scroll to **History** (collapsed `<details>` state is remembered per session; default open when a target is already selected, else closed).

## 2. Mockup

See `mockup.html` (scenarios: chart, no target, forbidden, no data, no CPU limit).

```
┌ History ───────────────────────────────────────────────────────── [ ⟳ ] ┐
│ Source  prometheus · monitoring/prometheus-operated:9090   [Change]       │
│ Window  (15m) (1h) (6h) (24h)      Metric  [CPU] [Memory] [Throttling]    │
│ ┌ HistoryChart ──────────────────────────────────────────────────────┐   │
│ │  ╱╲___╱╲      app      ───                                         │   │
│ │ ╱        ╲__╱╲╱╲_      sidecar ───                                 │   │
│ └────────────────────────────────────────────────────────────────────┘   │
│ prometheus · rate[5m] · 1 h · step 15 s · latest app 250m · sidecar 12m  │
│ [Copy PromQL]  ▸ show query                                              │
└───────────────────────────────────────────────────────────────────────────┘
```

## 3. Components

| Component (file) | Props / data source | Responsibility |
|---|---|---|
| `InspectorHistory` (`components/inspector/InspectorHistory.tsx`) | `clusterId`, pod `{namespace,name}`, pod CPU limits per container (from CS-17 `pod_usage` already loaded by `InspectorUsage`), `useHistory` | section frame, target line, window chips, metric tabs, caption, states |
| `PrometheusTargetPicker` (inside `InspectorHistory`) | `prometheusDiscover`, `promTarget` store | Find Prometheus list + manual `namespace/service:port` field |
| `HistoryChart` (`components/metrics/HistoryChart.tsx`) | `PromHistory.series`, `start`, `end`, `metric` | SVG polylines (≤ 8), axes (time ticks, value ticks), legend, gaps |
| `useHistory` (`lib/metrics/useHistory.ts`) | `api.podHistory` | fetch, floor 15 s, no stacking, discard superseded, dispose |
| `history.ts` (`lib/metrics/`) | pure | scale, path, formatting, state → text, `throttleApplicable` |
| `promTarget.ts` (`lib/metrics/`) | — | session-only per-cluster target store |

## 4. States

- **no target:** text *No Prometheus selected.* + **Find Prometheus** button + manual field (placeholder `namespace/service:port`) + **Use** button. History body is not requested.
- **discovering:** button disabled, `aria-busy`, list skeleton (3 rows) after 200 ms.
- **discovery list:** radio-like list rows `monitoring/prometheus-operated:9090`; Enter/click selects. Empty: *No Prometheus found by label — enter namespace/service:port.* Unavailable: `—` + static hint.
- **loading:** caption visible with muted placeholder area (fixed height 160 px to avoid layout jump) after 200 ms; no spinner flash for faster loads.
- **ok:** chart + legend + caption `prometheus · rate[5m] · 1 h · step 15 s` (memory: `prometheus · working set · 1 h · step 15 s`) + latest value per container. Value format: CPU `250m` / `1.5` cores (CS-17 rule), memory `MiB/GiB` binary, throttling `12 %`. Gaps break the line (no interpolation).
- **truncated:** note *Showing the first 8 containers* / *Series shortened to 1500 points*.
- **no data:** `—` · *No data for this pod in the window.* · hint (pod too new / not scraped / cAdvisor off). Never an empty chart.
- **error:** `—` · reason title · hint; **Retry** and **Change target** buttons. Reasons: forbidden, serviceNotFound, noEndpoints, queryRejected, timeout, tooLarge, invalidResponse, error (texts in `feature.md` §6, from the static `hint`).
- **throttling, container without CPU limit:** row `no CPU limit — n/a` (no line). If no container has a limit: *No container has a CPU limit — throttling does not apply.*
- **disconnected / context switched:** the section follows the Inspector (unmounts; in-flight result ignored; target store is keyed by cluster id).
- **long data:** ≤ 8 series × 1500 points rendered as 8 `<polyline>`s; no virtualization needed.
- **workload (> 32 pods):** *History covers the first 32 pods* note.

## 5. Interaction

Mouse: window chips, metric tabs, Retry, Change target, Copy PromQL, ⟳ refresh (manual refresh respects the 15 s floor — button disabled with title *Refreshes at most every 15 s* while cooling down). Keyboard: all controls are native `<button>`s in DOM order; chips/tabs are a `role="radiogroup"`/`role="tablist"` with arrow-key navigation; `Enter` in the manual field = Use; `Esc` closes the picker. No global shortcut. Focus stays on the control after a state change; no focus theft on data refresh.

## 6. Accessibility

Section is `<section aria-labelledby>`; chips `aria-checked`, tabs `aria-selected`; chart `<svg role="img" aria-label="CPU usage of <pod>, 1 hour, 2 containers">` with a `<title>`/`<desc>` summary and the legend as real text (colour is never the only identifier — each series also has a dash pattern and a legend label); state banners `role="status"`; errors `role="alert"` only on first appearance. Contrast per tokens in light + dark. Reduced motion: no animation.

## 7. Untrusted content rendering

The only server-derived strings are container names (revalidated DNS-1123 in Rust) and numbers; both rendered as React text, never HTML. `promql` is shown in a `<code>` as text and copied via the clipboard helper (`lib/clipboard.ts`). Hints/reasons are static strings from Rust. The target string is shown as text; Service names come from the validated discovery list or user input validated by `parseTargetInput`.

## 8. Test & evidence mapping

UI tests (32-3): `history.test.ts` (scale/gaps/format/banner), `HistoryChart.test.tsx` (polylines, gap break, aria, no HTML injection), `InspectorHistory.test.tsx` (every state above, picker, manual validation, throttling no-limit row, copy PromQL, refresh floor), `useHistory.test.tsx` (no stacking, discard superseded, dispose), `promTarget.test.ts` (per-cluster, no storage API), `InspectorView.history.test.tsx` (mounted under Usage only for pods; Usage unaffected when history fails). Evidence: EVD-cs-32-1 (chart), -2 (throttling + no-limit), -3 (unavailable states), light + dark — capture deferred to first demo (#32).

## 9. Out of scope / open questions

Out of scope: crosshair/zoom/brush, per-pod chart in the Pods table, node history, persistence of the target, palette commands. Open questions are in `tasks.md` (Q2 chart library, Q3/Q4 target, Q6 node history, Q11 workload pod set, Q14 throttling precondition). Checklist self-check: no deviation from `docs/agent/ui-quality-checklist.md` `[doc]` items known; mockup uses only token-like CSS variables.
