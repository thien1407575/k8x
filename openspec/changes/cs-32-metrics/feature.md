# cs-32-metrics — Feature description

- Surfaces: UI (pod Inspector) + IPC (two read-only commands)
- Depends on: CS-17 (pod usage, `InspectorUsage`), CS-29a (node usage, `top`), CS-23 (window-bound cluster), CS-25-era service validators
- Source of truth: `proposal.md`, `design.md` (frozen interfaces), tests: `crates/k8x-kube/tests/prometheus.rs` (+ `prometheus_net.rs`, `prometheus_discovery.rs`, `crates/k8x-core/tests/wire_prometheus.rs`, UI tests written at 32-3 start)

## 1. Goal

From a pod's Inspector the user can see **how CPU, memory and CPU throttling of each container changed over the last 15 m – 24 h**, using the Prometheus that already runs in their cluster — reached through the cluster's own API server, with no port-forward and no URL to type — and always sees which source each number came from. `top` (current usage) is unchanged and stays metrics-server only.

## 2. Users & entry points

- Who: cluster operator / developer diagnosing "was it throttled / leaking / spiking?".
- Entry points: Inspector → **History** section under **Usage** (pod object). First use: *Select Prometheus…* (discovery list or manual `namespace/service:port`). IPC: `prometheus_discover(clusterId)`, `resource_pod_history(request)` — webview-only; **no agent-allowed command, no palette command** touches the target.

## 3. Behaviour (numbered, testable)

B1. Given a connected cluster, when the user opens the History section the first time, then it shows *No Prometheus selected* with **Find Prometheus** and a manual `namespace/service:port` field. → UI test (32-3); manual EVD-cs-32-1
B2. Given the user presses **Find Prometheus**, when the API server lists matching Services, then up to 20 candidates (`namespace/service:port`) are listed and choosing one selects it for this window + cluster (session only). → `prometheus_discovery.rs`, UI test
B3. Given a valid target, a pod and a window (`15m`/`1h`/`6h`/`24h`, default `1h`), when History loads, then exactly one `GET …/proxy/api/v1/query_range` is sent and one line per container (≤ 8) is drawn with the caption `prometheus · rate[5m] · <window> · step <n> s`. → `prometheus_net.rs` (one request, path), `range_for_*` tests
B4. Given the metric tabs **CPU**, **Memory (working set)**, **CPU throttling**, when the user switches, then a new query for that metric is made (no stacking; the previous in-flight result is discarded). → UI test
B5. Given any history, when the user clicks **Copy PromQL**, then the exact query sent is copied (UXR-30 #7). → UI test, `PromHistory.promql`
B6. Given a sample value that is `NaN`/`±Inf`/unparseable, then the chart shows a **gap**, never `0`. → `parse_range_non_finite_values_become_gaps_never_zero`
B7. Given Prometheus returns no series (or only gaps), then the section reads `—` + *no data* + fix, never an empty/zero chart. → `history_from_nothing_to_draw_is_no_data_never_a_chart_of_zeros`
B8. Given the API server answers 403/404/503/400/other, timeout, over-cap or an undecodable/`status:error` body, then the section reads `—` + the static reason + a fix hint, and **no server text** appears anywhere. → `classify_prom_error_*`, `prom_hints_*`, `parse_range_never_surfaces_server_text`, `prometheus_net.rs`
B9. Given a pod set of one name, then the query uses an exact matcher; given a workload (≤ 32 current pods), then it uses an escaped alternation; given > 32, the UI uses the first 32 and says *partial*. → `promql_single_pod_*`, `promql_workload_*`
B10. Given a throttling view and a container **with a CPU limit**, then its throttling ratio line (0–100 %) is drawn and the latest value shown beside (not merged with) the metrics-server CPU figure; given a container **without** a CPU limit, then its row reads `no CPU limit — n/a` and no line is drawn. → UI test (32-3)
B11. Given the 24 h window, then the step is coarser than 15 s so each series has ≤ 1500 points, and the UI shows the actual step. → `range_for_respects_the_point_cap_for_every_window`
B12. Given the user reloads the window, then the target is forgotten (session-only). → UI test (no storage API used)
B13. Given an invalid target typed by the user (URL, scheme, path, uppercase, bad port, …), then it is rejected inline with *Use namespace/service:port* before any request. → `parse_target_rejects_everything_outside_the_grammar`, UI test
B14. Given metrics-server and Prometheus are both available, then the Usage section (metrics-server) and the History section (Prometheus) are independent: neither's failure hides the other. → UI test

## 4. Flows

Main: Inspector → History → *No Prometheus selected* → Find Prometheus → pick `monitoring/prometheus-operated:9090` → chart (CPU, 1 h) → switch window/metric → Copy PromQL.
Alternatives: manual entry; discovery finds nothing → manual field + hint; forbidden → fix hint (RBAC) with **Change target**; refresh (manual, floor 15 s, no stacking); pod deleted/unmounted → in-flight result ignored; switching cluster/window → target of the new cluster (or none).

## 5. States & data

| State | Trigger | What the user sees | IPC |
|---|---|---|---|
| no target | first open | *No Prometheus selected* · Find Prometheus · manual field | — |
| discovering | Find Prometheus | list skeleton | `prometheus_discover` |
| discovery empty | no candidate | *No Prometheus found by label* · manual field · hint | `unavailable`/empty |
| loading | fetch | caption + muted placeholder after 200 ms | `resource_pod_history` |
| ok | series | chart + legend (container names) + caption + latest values | `state: available` |
| truncated | > 8 series / > 1500 points | note *showing first 8 containers* | `truncated: true` |
| no data | nothing to draw | `—` · *No data for this pod in the window* · fix | `unavailable{noData}` |
| error | reasons below | `—` · reason · fix | `unavailable{…}` |
| invalid input | bad target | inline error, no request | `IpcError::Invalid` |

## 6. Errors & messages (static; UI shows `hint`)

| Reason | Message (hint intent) |
|---|---|
| `forbidden` | Your user cannot proxy to this Service — needs `get` on `services/proxy` in `<ns>` (`kubectl auth can-i get services/proxy -n <ns>`) |
| `serviceNotFound` | That Service/port does not exist — Find Prometheus again or fix `namespace/service:port` |
| `noEndpoints` | The Service has no ready endpoints — check the Prometheus pod |
| `queryRejected` | Prometheus rejected the query — k8x/Prometheus version mismatch; copy the PromQL and try it in Prometheus |
| `noData` | No series for these pods in this window — pod too new, not scraped, or cAdvisor metrics not collected |
| `timeout` | No response in time — check cluster/Prometheus health, retry |
| `tooLarge` | The response exceeded the size cap — pick a shorter window |
| `invalidResponse` | This endpoint is not a Prometheus query API — check the port |
| `error` | Request failed — check connectivity, retry |

Never echo server text, the target, PromQL results or any label from Prometheus into a message.

## 7. Security & privacy notes

Untrusted: the Prometheus response (any workload can sit behind a Service; the API server relays bytes), the Service list, every webview argument. Controls: single fixed upstream path, GET only, target grammar, DNS-1123 label values, closed enums for window/metric, Rust-computed range/step, frame caps (2 MiB; 64 KiB errors), typed decode with series/point caps, only a revalidated `container` label retained, gaps not zeros, static hints, no logging of URLs/PromQL/names/values, target session-only and invisible to agents. Credentials go to the API server only. Details: `design.md` §1, §4–§6.

## 8. Out of scope

Re-implementing `top`; node history; external URLs / Thanos / Mimir / auth to a remote Prometheus; `https:` upstream; free-form PromQL; alerting/rules; persistence of the target (Zone A, Q4); zoom/brush/crosshair (uPlot, Q2); workload history of *past* pods; agent/MCP access; new dependencies; changing CS-17/CS-29a behaviour.

## 9. Spec conflicts / open questions

None blocking. Q1–Q15 are listed with recommended answers in `tasks.md`. Noted non-conflict: the CS-29 outline said "default step 15 s for 15m/1h/6h/24h" — superseded by the point cap (Q10).
