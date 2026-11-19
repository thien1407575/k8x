# cs-29-metrics — design (CS-29a fully specified; 29b/29c outlined in proposal.md)

- Zone: **B** (Rust `k8x-kube/src/node_metrics.rs`, `k8x-app/src/metrics.rs`) + **C** (`ui/`). No Zone A file. Slice 29-1/29-2: Sonnet (the CS-17 pattern is the template; fresh cheap models stumbled on `fetch_capped` caps in CS-H1). Slices 29-3..29-5: cheap OpenCode worker (ui lane). Security review: Zone B -> `security-reviewer` on 29-1/29-2 before merge.
- New dependencies: **NONE**. (29b: charts library is an open question, default = hand-rolled SVG, still none.)

## Context

DECISIONS #30 / UXR-30 (sources never mixed), #42 (P2-2). CS-17 gives pod usage; this change adds node usage and "top" sorting. Pattern copied from `k8x-kube::metrics` (bounded `fetch_capped`, `UnavailableReason`, static hints, never `Err` for a metrics failure).

## Frozen interfaces

### Rust — `crates/k8x-kube/src/node_metrics.rs` (stub committed red)

```rust
pub const NODE_METRICS_PATH: &str = "/apis/metrics.k8s.io/v1beta1/nodes";
pub const MAX_NODE_METRICS_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_NODE_METRICS_ITEMS: usize = 5000;

pub struct NodeSample { pub name: String, pub timestamp: Option<String>, pub window: Option<String>,
                        pub cpu: Option<String>, pub memory: Option<String> }
pub struct NodeMetricsList { pub items: Vec<NodeSample>, pub truncated: bool }

pub struct NodeUsageSummary { pub name: String, pub usage: ResourceAmounts, pub allocatable: ResourceAmounts,
                              pub pct_of_allocatable: Percentages, pub sample: MetricsSample }   // camelCase, specta::Type
pub struct NodeUsageList { pub source: UsageSource, pub state: MetricsListState,
                           pub items: Vec<NodeUsageSummary>, pub truncated: bool }

pub fn parse_node_metrics_list(body: &[u8]) -> Result<NodeMetricsList, UnavailableReason>;
pub fn join_node_usage(nodes: &[Node], samples: &NodeMetricsList, now: Timestamp) -> NodeUsageList;
pub async fn node_usage_list(conn: &ClusterConnection, timeout: Duration) -> Result<NodeUsageList, K8xError>;
```

Semantics (tests `crates/k8x-kube/tests/node_metrics.rs`):
- `parse`: explicit visitor/typed structs, no `serde_json::Value`; unknown keys drained; items with a non-DNS-1123-subdomain name dropped; > `MAX_NODE_METRICS_ITEMS` -> first N + `truncated`; undecodable -> `InvalidResponse`.
- `join`: one row per `Node` (sorted by name, capped, `truncated` when capped); `allocatable` from `status.allocatable` (`parse_cpu_millis` / `parse_memory_bytes` from CS-17); `%` = `percent_of(usage, allocatable)` (may exceed 100); node without sample -> `Unavailable{NoSample}` + static hint, usage `None`; stale / bad timestamp use CS-17 `sample_state` rules (promote that fn to `pub(crate)`); unparseable quantity -> `None`, never `0`; sample for an unknown node ignored; list state `Available` when the metrics call succeeded.
- `node_usage_list`: `GET nodes` (via `Api<Node>::list`, limit = cap) and `GET NODE_METRICS_PATH` (via `decode_capped`-equivalent: `fetch_capped`, cap `MAX_NODE_METRICS_BYTES`) concurrently, each bounded by `timeout` (`USAGE_TIMEOUT`). Metrics failure -> `Ok` with `state: Unavailable{reason, hint}` and the node rows still listed (usage `None`, sample unavailable). Only a failing/timed-out `Node` list is `Err` (`map_kube_error(e, "list", "nodes", None)`).

### Rust — `crates/k8x-app/src/metrics.rs`

```rust
pub fn validate_node_usage_args(cluster_id: &str) -> Result<(), IpcError>;   // stub: Ok(()) (red)

#[tauri::command] #[specta::specta]
pub async fn resource_node_usage_list(window: tauri::WebviewWindow, state: tauri::State<'_, AppState>,
                                      cluster_id: String) -> Result<NodeUsageList, IpcError>;
```
Same shape as `resource_pod_usage_list`: validate -> `crate::window::resolve_cluster` (CS-23 F1: the window binding is authority) -> `connected()` (never auto-connect) -> `node_usage_list(&conn, USAGE_TIMEOUT)`. Registered in `lib.rs` `collect_commands!`; `just gen-types` regenerates `ui/src/lib/bindings.ts` (only generated output; hand edits forbidden). Tests `crates/k8x-core/tests/wire_node_metrics.rs`.

### TypeScript (written by the implementer AFTER `just gen-types`; their tests are written in the same slice by the planner follow-up — see tasks 29-3)

```ts
// ui/src/lib/metrics/nodeUsage.ts   (pure)
export function nodeUsageKey(name: string): string;                       // = name
export function indexNodeUsage(list: NodeUsageList): ReadonlyMap<string, NodeUsageSummary>;
export function nodeUsageCell(row: NodeUsageSummary | undefined, kind: "cpu" | "memory",
                              state: MetricsListState, elapsedMs: number): { text: string; title: string };
export function usageSortValue(row: { usage: ResourceAmounts } | undefined, kind: "cpu" | "memory"): number | null;
export function compareUsage(a: number | null, b: number | null, dir: "asc" | "desc"): number; // null last in both dirs

// ui/src/lib/metrics/useNodeUsageList.ts  — mirrors usePodUsageList (RefreshGate, dispose on unmount)
export function useNodeUsageList(clusterId: string | null, enabled: boolean): { list: NodeUsageList | null; ... };

// ResourceTable: additive optional prop (absent => CS-13a-2 behaviour unchanged)
export type ResourceExtraColumns = { headers: readonly { id: string; label: string; title: string; sortable: boolean }[];
                                     cell: (row: TableRow, columnId: string) => { text: string; title: string };
                                     sortValue: (row: TableRow, columnId: string) => number | null };
// PodsTable: PodsUsageColumns gains `sortable` (usage columns get header buttons; CS-17 "no sort by usage" lifted)
```
Commands (registry): `view.topNodes {}` and `view.topPods {}` (`agentAllowed: false` in 29a — app-control tools are CS-20, on hold; no default keybinding; palette entries). They open/focus the tab with sort = CPU desc.

## Security acceptance (Zone B) — mini threat model

| Input | Trust | Handling |
|---|---|---|
| `NodeMetricsList` body | untrusted (aggregated API; may be forged/huge) | `fetch_capped` frame cap 4 MiB (2xx) / 64 KiB (errors), element cap 5000, typed decode (no `Value`), name re-validated, quantities length-capped and parsed with the CS-17 integer parser; never logged |
| `Node` list | semi-trusted (kube API) | `allocatable` only read through the integer parser; node `name` validated before it reaches the UI; capped |
| `clusterId` from the webview | untrusted claim | boundary validation + window-binding authority (`resolve_cluster`) |
| hint / reason text | static strings from Rust only, never server text | tests assert no server marker in the output |

No outbound network beyond the already-open `ClusterConnection`; no new capability, no new Tauri permission; request/response only (no task/event/state to clean up). Tests: marker string in a hostile body absent from every output and from captured `tracing` (implementer's `node_metrics_net.rs`); names with control/bidi characters never reach UI unfiltered (UI renders text via the existing sanitizer path).

## Evidence plan

- EVD-cs-29-1: screenshot, Nodes table with CPU/MEM columns against the Kiri k3s cluster (metrics-server present in k3s).
- EVD-cs-29-2: screenshot, same table with metrics unavailable (`—` + banner) — simulated by the unit/UI fixture or a cluster without metrics-server.
- EVD-cs-29-3: screenshot/short clip, sort by CPU desc on Pods and Nodes.
- Capture: manual on the fixture cluster. Deferred until the first demo (DECISIONS #32); record the plan only.

## Open questions (with recommendations)

- **Q1 (29b) Charts**: PLAN names uPlot (a new dependency, needs maintainer approval of the manifest change, Zone B manifest rule). Alternatives: (a) hand-rolled SVG polyline charts, <= 1500 points x 8 series, tokens only, no dependency; (b) uPlot later if zoom/crosshair becomes a requirement. **Recommend (a)** for 29b; revisit if requirements grow.
- **Q2 (29b) Prometheus target**: (a) only through the kube API service proxy (recommended, no SSRF surface, user's RBAC); (b) also an external URL (needs an allowlist, a new HTTP client dependency, credential handling, Zone A config) — **defer**, separate decision. Where to persist the chosen service: session-only first; per-cluster persistence = Zone A slice in `k8x-config`. **Recommend session-only in 29b, persistence as a follow-up Zone A slice.**
- **Q3 (29b) Range/step defaults**: 1 h, step 15 s, chips 15m/1h/6h/24h. Recommend as stated.
- **Q4 (29a) Percent basis**: allocatable (recommended; capacity would overstate headroom). `kubectl top node` also uses allocatable for `%`.
- **Q5 (29a) `view.top*` agent exposure**: `agentAllowed: false` until CS-20 un-holds; recommend keep.
