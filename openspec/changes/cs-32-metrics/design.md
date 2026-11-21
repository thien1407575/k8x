# cs-32-metrics — design (frozen interfaces + threat model)

Zone B (Rust: `k8x-kube`, `k8x-app` — `crates/k8x-kube/*` and `crates/k8x-app/src/*` are Zone B in `zones.toml`) + Zone C (UI). No Zone A path is touched (see §7).

## Context

CS-17/CS-29a read **metrics-server** (`metrics.k8s.io`) through `fetch_capped` / `decode_capped` in `k8x-kube`. This change adds the third source of UXR-30 — **Prometheus history** — reusing the same machinery: authenticated `ClusterConnection`, frame-capped body read, hand-written typed decode (no `serde_json::Value`), static hints. The code lives in `crates/k8x-kube/src/prometheus.rs` (CS-29 precedent: `fetch_capped`/`decode_capped` are `pub(crate)` and GET-only; the `k8x-metrics` crate stays an empty stub — Q5).

Numbers: unlike CS-17 (integer-only quantities), Prometheus returns decimal strings (`"0.253"`); history values are **`f64`** after a checked `str::parse`, used for drawing only. They never feed the integer `percent_of` / quantity code and are never mixed with metrics-server figures.

## 1. Reach, paths, method (the SSRF / proxy contract)

`services/proxy` RBAC lets a caller hit *any* path on the service, including Prometheus admin endpoints (`/api/v1/admin/tsdb/*`, `/-/quit`, `/-/reload`). Therefore:

- k8x emits **exactly one** upstream path: `<proxy base>/api/v1/query_range`, always `GET`, never a body. `proxy base` = `/api/v1/namespaces/{ns}/services/{svc}:{port}/proxy` (scheme-less ⇒ `http`, Q9).
- `ns` DNS-1123 label, `svc` DNS-1035 label (Service names), `port` = decimal `1..=65535` **or** an IANA service name (≤15 chars, `[a-z0-9-]`, at least one letter, no leading/trailing/double `-`). All validated **before** any request and re-validated by every `pub` entry point.
- The target is **never** taken from an agent-allowed command, a URL, or persisted state (DECISIONS #34 spirit). It exists only in the window's session state (UI) and is validated again at every call.
- Credentials go only to the API server (the proxy does not forward the caller's `Authorization` header upstream). No new outbound host, no new client, no new dependency.
- The webview never supplies `start`/`end`/`step`/PromQL. It supplies a window **enum**; Rust computes the range and builds the PromQL from fixed templates (§3).

## 2. Frozen Rust interfaces — `crates/k8x-kube/src/prometheus.rs` (stub committed red)

```rust
pub const MAX_PROM_BODY_BYTES: usize = 2 * 1024 * 1024; // 2xx frame cap; errors keep MAX_ERROR_BODY_BYTES
pub const MAX_SERIES: usize = 8;                  // containers kept per chart (rest -> truncated)
pub const MAX_POINTS_PER_SERIES: usize = 1500;    // hard cap, decode-time AND request-time (step clamp)
pub const TARGET_POINTS: u32 = 1400;              // step = max(MIN_STEP_SECS, ceil(window/TARGET_POINTS))
pub const MIN_STEP_SECS: u32 = 15;
pub const RATE_WINDOW: &str = "5m";               // fixed; shown as `rate[5m]`
pub const MAX_WORKLOAD_PODS: usize = 32;
pub const HISTORY_TIMEOUT: Duration = Duration::from_secs(15);

/// Validated service target. Build with `parse_target`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PromTarget { pub namespace: String, pub service: String, pub port: String }

/// `"namespace/service:port"` → `PromTarget`.
/// Err = `K8xError::IpcValidation` naming `target` (static text, never echoes the input).
pub fn parse_target(spec: &str) -> Result<PromTarget, K8xError>;
impl PromTarget {
    pub fn to_spec(&self) -> String;         // inverse of parse_target
    pub fn proxy_base_path(&self) -> String; // "/api/v1/namespaces/{ns}/services/{svc}:{port}/proxy"
}

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
pub enum HistoryWindow { #[serde(rename = "15m")] M15, #[serde(rename = "1h")] H1,
                         #[serde(rename = "6h")] H6, #[serde(rename = "24h")] H24 }
impl HistoryWindow { pub fn secs(self) -> u32; }   // 900 / 3600 / 21600 / 86400

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HistoryMetric { CpuUsage, MemoryWorkingSet, CpuThrottling }

/// 1..=MAX_WORKLOAD_PODS pod names of ONE namespace (a pod = one name; a workload = its current pods).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HistorySelector { pub namespace: String, pub pods: Vec<String> }

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryRequest { pub selector: HistorySelector, pub metric: HistoryMetric, pub window: HistoryWindow }

/// Fixed templates (§3). Err = `K8xError::IpcValidation` naming `namespace` / `pods` / `pod`.
pub fn build_promql(selector: &HistorySelector, metric: HistoryMetric) -> Result<String, K8xError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RangeParams { pub start_secs: i64, pub end_secs: i64, pub step_secs: u32 }
/// end = `now` floored to a multiple of step (never in the future); start = end - window;
/// step = max(MIN_STEP_SECS, ceil(window / TARGET_POINTS)) ⇒ points ≤ MAX_POINTS_PER_SERIES.
pub fn range_for(window: HistoryWindow, now: Timestamp) -> RangeParams;

/// RFC 3986 percent-encoding: bytes in `A-Za-z0-9-_.~` pass, EVERY other byte → `%XX` (uppercase).
pub fn encode_query_component(s: &str) -> String;
/// `<proxy base>/api/v1/query_range?query=<enc>&start=<s>&end=<e>&step=<n>` — exactly these 4
/// parameters, integer seconds, in this order. The ONLY path k8x ever requests.
pub fn query_range_path(target: &PromTarget, promql: &str, range: &RangeParams) -> String;

// ---- decoded + wire types (untrusted -> validated) ----
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct HistoryPoint { #[specta(type = f64)] pub t: i64 /* unix secs */, pub v: Option<f64> /* None = gap */ }
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
pub struct HistorySeries { pub container: String /* DNS-1123 label */, pub points: Vec<HistoryPoint> }
#[derive(Debug, Clone, PartialEq)]
pub struct DecodedRange { pub series: Vec<HistorySeries>, pub truncated: bool }

/// Typed capped decode (no `Value`). Everything not named in §4 is drained with `IgnoredAny`.
pub fn parse_query_range(body: &[u8], range: &RangeParams) -> Result<DecodedRange, PromUnavailableReason>;

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PromUnavailableReason { Forbidden, ServiceNotFound, NoEndpoints, QueryRejected, NoData,
                                 Timeout, TooLarge, InvalidResponse, Error }
pub fn classify_prom_error(err: &kube::Error) -> PromUnavailableReason;  // raw HTTP status only
pub fn prom_hint(reason: PromUnavailableReason) -> &'static str;          // static, actionable, never server text

#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HistorySource { Prometheus }   // own enum: CS-17's frozen `UsageSource` is not touched (Q7)

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum HistoryState { Available, #[serde(rename_all = "camelCase")] Unavailable { reason: PromUnavailableReason, hint: String } }

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PromHistory {
    pub source: HistorySource, pub state: HistoryState,
    pub metric: HistoryMetric, pub window: HistoryWindow,
    #[specta(type = f64)] pub start: i64, #[specta(type = f64)] pub end: i64, pub step_secs: u32,
    /// `Some("5m")` for rate-based metrics (cpuUsage, cpuThrottling), `None` for memoryWorkingSet.
    pub rate_window: Option<String>,
    pub promql: String,                 // the query actually sent (copyable in the UI)
    pub series: Vec<HistorySeries>,     // empty unless state == available
    pub truncated: bool,
}

/// Pure join. `Ok(decoded)` with no series, or with series whose every point is a gap ⇒
/// `Unavailable { NoData }` (never an "available" chart of zeros). `Err(reason)` ⇒ `Unavailable`.
pub fn history_from(req: &HistoryRequest, promql: String, range: &RangeParams,
                    decoded: Result<DecodedRange, PromUnavailableReason>) -> PromHistory;

/// Validate → `build_promql` → `range_for(Timestamp::now())` → one capped GET (`CappedGet::Plain`,
/// frame cap MAX_PROM_BODY_BYTES, bounded by `timeout` for send + body read) → `parse_query_range`
/// → `history_from`. A Prometheus/proxy failure is NEVER an `Err` — it is `state: unavailable`.
/// Only invalid arguments return `Err(K8xError::IpcValidation)` (0 requests sent).
pub async fn fetch_history(conn: &ClusterConnection, target: &PromTarget,
                           req: &HistoryRequest, timeout: Duration) -> Result<PromHistory, K8xError>;
```

Slice 32-2 adds (frozen **names and shapes**, bodies by the implementer):

```rust
// crates/k8x-kube/src/prometheus.rs
pub struct PromCandidate { pub target: PromTarget }                    // + Serialize, specta
pub enum PromDiscoveryState { Available, Unavailable { reason: PromUnavailableReason, hint: String } }
pub struct PromDiscovery { pub state: PromDiscoveryState, pub candidates: Vec<PromCandidate>, pub truncated: bool }
pub async fn discover_prometheus(conn: &ClusterConnection, timeout: Duration) -> Result<PromDiscovery, K8xError>;
// crates/k8x-app/src/metrics.rs  (both take `window: tauri::WebviewWindow` and call `resolve_cluster(` first — #34, F1 guard)
#[tauri::command] #[specta::specta] pub async fn prometheus_discover(window, state, cluster_id: String) -> Result<PromDiscovery, IpcError>;
#[tauri::command] #[specta::specta] pub async fn resource_pod_history(window, state, request: PodHistoryRequest) -> Result<PromHistory, IpcError>;
pub struct PodHistoryRequest { pub cluster_id: String, pub target: String /* "ns/svc:port" */, pub request: HistoryRequest }
pub fn validate_pod_history_request(r: &PodHistoryRequest) -> Result<(), IpcError>;  // pure; names the field
```

Discovery (32-2): up to three `GET /api/v1/services?labelSelector=<enc>&limit=50` (selectors `app.kubernetes.io/name=prometheus`, `operated-prometheus=true`, `app=prometheus`), `fetch_capped` frame cap 512 KiB, typed decode of `metadata.{namespace,name}`, `spec.type`, `spec.ports[].{name,port}` (≤ 8 ports/service); `ExternalName` services dropped; ≤ 20 candidates, deduped; namespace/name/port revalidated. Preferred port per service: a port named `web`/`http-web`/`http`, else `9090`, else the first. No `/-/ready` probe (Q12: fewer requests; the first query reports the real reason).

TypeScript (slice 32-2 wrappers, 32-3 UI; written after `just gen-types`; their tests are written by a planner follow-up at slice start): `api.prometheusDiscover(clusterId)`, `api.podHistory(clusterId, target, request)` in `ui/src/lib/api.ts`; `ui/src/lib/metrics/history.ts` (pure: scale + polyline path, formatting, state → text), `useHistory.ts`, `ui/src/lib/metrics/promTarget.ts` (session-only per-cluster target store), `HistoryChart.tsx`, `InspectorHistory.tsx`.

## 3. PromQL — fixed templates, validated values only

`container=""` (pod-level cgroup series) and `container="POD"` (pause) are excluded in every template (UXR-30 #3). `SEL` = `namespace="<ns>",pod<M>,container!="",container!="POD"` where `<M>` is `="<pod>"` for one pod and `=~"<p1>|<p2>|…"` for several.

| Metric | Template |
|---|---|
| `cpuUsage` | `sum by (container) (rate(container_cpu_usage_seconds_total{SEL}[5m]))` |
| `memoryWorkingSet` | `sum by (container) (container_memory_working_set_bytes{SEL})` |
| `cpuThrottling` | `sum by (container) (rate(container_cpu_cfs_throttled_periods_total{SEL}[5m])) / sum by (container) (rate(container_cpu_cfs_periods_total{SEL}[5m]))` |

Rules (pinned by tests; exact whitespace is NOT pinned):
- Values are interpolated only after validation: `namespace` DNS-1123 label, each pod DNS-1123 subdomain, 1..=`MAX_WORKLOAD_PODS` pods. Anything else → `IpcValidation` before any request. That character set (`[a-z0-9.-]`) contains no `"`, `\`, `{`, `}`, `|`, newline or `#`, so a validated value cannot close the string/selector or start a comment.
- **Exact `=` for a single pod.** Only for a pod set > 1 is `=~` used, as an alternation of the validated names with every `.` escaped as `\\.` (a `.` is legal in a subdomain and is a regex metacharacter; the doubled backslash is the PromQL-string escape). Prometheus anchors regexes fully, so no `^`/`$` and no `.*`.
- Window enum → `RangeParams` computed in Rust; the step clamp keeps `points ≤ MAX_POINTS_PER_SERIES` (24 h at 15 s would be 5761 points). 15 m and 1 h keep the 15 s step; 6 h → 16 s; 24 h → 62 s.
- Counter-reset / restart behaviour is Prometheus' (`rate`); restarts of a pod mid-window appear as a gap or a new low — documented in feature.md, not compensated.
- Throttling ratio is only meaningful for containers **with a CPU limit**; the UI (which already holds the CPU limit from the pod spec via CS-17 `pod_usage`) shows "no CPU limit — n/a" instead of a chart for such containers. Rust does not guess limits.

## 4. Decode rules (`parse_query_range`)

Hand-written visitors; no `Value`; the 2 MiB frame cap bounds all transient allocation.

- Document: `{"status":"success","data":{"resultType":"matrix","result":[…]}}`. `status != "success"`, `resultType != "matrix"`, missing/mistyped `data` → `Err(InvalidResponse)`. **`error`, `errorType`, `warnings`, `infos` are drained with `IgnoredAny` and never read.**
- `result[]`: at most `MAX_SERIES` kept (rest drained, `truncated = true`). For each series only `metric.container` is read; its value must be a DNS-1123 label (≤ 63) — otherwise the series is dropped. Every other `metric` key (`pod`, `instance`, …) is drained: **no server label reaches the UI**.
- `values[]`: at most `MAX_POINTS_PER_SERIES` points kept (rest drained, `truncated = true`). A point = `[<number ts>, "<string value>"]`. `ts` non-finite or outside `[start, end]` → point dropped (a hostile server cannot draw outside the requested window); `ts` floored to whole seconds. Value string parsed with `f64::from_str`; `NaN`, `±Inf`, unparseable or non-string → `v: None` (a **gap**, never `0`).
- Deep nesting under drained keys: serde_json's recursion limit applies ⇒ `Err(InvalidResponse)`, never a panic or stack overflow.

## 5. Errors → reasons (HTTP status only; never server text)

| HTTP status (proxy or Prometheus) | Reason | Static hint intent |
|---|---|---|
| 401 / 403 | `forbidden` | needs RBAC `get` on `services/proxy` in the target namespace (`kubectl auth can-i get services/proxy -n <ns>`) |
| 404 | `serviceNotFound` | the Service/port does not exist — re-run discovery or fix `namespace/service:port` |
| 503 | `noEndpoints` | the Service has no ready endpoints — check the Prometheus pod |
| 400 / 422 | `queryRejected` | Prometheus rejected the query (templates are fixed, so this is a k8x/Prometheus version issue) |
| over cap | `tooLarge` | response exceeded the size cap |
| elapsed | `timeout` | no response in time |
| undecodable / `status != success` / wrong `resultType` | `invalidResponse` | the endpoint is not a Prometheus query API (check the port) |
| success but nothing to draw | `noData` | no series for these pods in the window — pod too new, metrics not scraped, or cAdvisor not collected |
| everything else | `error` | transport / 5xx |

## 6. Threat model (Zone B)

| Input | Trust | Handling |
|---|---|---|
| `target` (`ns/svc:port`) from the webview | untrusted claim | `parse_target` on every call (DNS-1123 / DNS-1035 / port rules); fixed path; no scheme, host, query, fragment, `..` or `@` is expressible in the grammar |
| `selector` / pods | untrusted | DNS-1123 re-validation, count cap 32, regex-escape of `.`, exact matcher for a single pod |
| window / metric | untrusted | closed enums; step & range computed in Rust |
| `clusterId` | untrusted claim | boundary validation + `resolve_cluster` window binding (#34); no auto-connect |
| Prometheus response (through the API server) | **untrusted** (any pod can be behind a Service; the proxy relays bytes) | frame cap 2 MiB (errors 64 KiB), typed decode, series/point caps, only `container` label read, container name revalidated, values `f64`-parsed with gap on non-finite, timestamps clamped to the requested window, error text never read |
| Prometheus `error`/`warnings`/labels | untrusted | drained with `IgnoredAny`, never reach UI/logs |
| Service list (discovery) | semi-trusted | frame cap, typed decode, names/ports revalidated, `ExternalName` dropped, ≤ 20 candidates; candidate selection is a user action |
| hints / reasons | static | Rust-side `&'static str` only; tests assert no server marker in any output |
| logging | — | no `tracing` in this path; no URL, PromQL, namespace/pod name, body or value is logged |

Residual (accepted, recorded for G2): (1) any user with `services/proxy` can already reach Prometheus via kubectl — k8x adds no privilege, only a fixed read-only path; (2) a malicious workload behind the chosen Service can lie about values (history is as trustworthy as the Prometheus the user picked — the UI labels the source and target); (3) `f64` precision loss is irrelevant for drawing.

## 7. Zone A

None. Capabilities: Tauri v2 app commands need no capability file edit (precedent CS-29a `resource_node_usage_list`; verify with `git diff` — any change under `crates/k8x-app/capabilities/*`, `permissions/*`, `tauri.conf.json` means **stop and escalate**). Persistence of the target (config) would be Zone A in `k8x-config` — **out of this change** (Q4); if the maintainer wants it, it becomes `cs-32a` (Opus writes, `security-reviewer` on Fable 5.2 approves) before any slice that depends on it.

## 8. Evidence plan

- EVD-cs-32-1: screenshot, pod inspector History section with a CPU chart (Kiri k3s + a Prometheus install), light + dark.
- EVD-cs-32-2: screenshot, throttling row for a limited container + "no CPU limit — n/a" for an unlimited one.
- EVD-cs-32-3: screenshot, unavailable states (`forbidden`, `serviceNotFound`) with `—` + hint.
- Capture: manual; **deferred until the first demo** (DECISIONS #32); record the plan only.

## Open questions

See `tasks.md` § "Open questions (planner)" — each has a recommended answer.
