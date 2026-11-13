# CS-17 — Design: Pod resource usage qua metrics-server

- **Zone:** **B** (`crates/k8x-kube/src/metrics.rs`, `crates/k8x-app/src/metrics.rs`, 2 dòng wiring trong `crates/k8x-app/src/lib.rs` + `crates/k8x-kube/src/lib.rs`) + **C** (`ui/**`, docs). **Không Zone A.**
- **Implementer:** **OpenCode** (B + C, theo layer ở tasks.md). Escalate Claude nếu 2 lần CI đỏ hoặc cần Zone A. `security-reviewer` bắt buộc trước merge.
- **Base:** `ai/cc/p1-integration` @ `389acea` (CS-01..06, CS-15, CS-18a, CS-18b). **Deps mới: không** (không đổi `Cargo.toml`/`Cargo.lock`/`package.json`).
- **Phụ thuộc chưa có trên base:** CS-08a (`resource_describe_pod`, `InspectorView`, `rowKeys`/`selection`), CS-06b-1 (`lib/filter/*` cột/sort). Bước A **không** đụng file của hai change này; Bước B làm sau khi CS-08a merge (tasks.md §Bước B).
- **Gate (DECISIONS #28) — tách theo bước (Q8):** **Bước A**: designer viết `feature.md` + `ui-ux.md` cho phần A (copy/hành vi của `usage.ts` + adapter + mock — copy đã pin trong test), Claude `design-review.md` APPROVED ⇒ implementer làm A. **Bước B**: sau khi rebase lên CS-08a, designer bổ sung *addendum* `ui-ux.md` (section Usage trong inspector, cột bảng) ⇒ `design-review.md` duyệt lại khớp SHA mới ⇒ mới code B. Planner **không** viết 3 file đó.

## Sự thật đã kiểm (planner, mã nguồn thật)

1. **`kube::Client::request` / `Api::get` log body khi decode lỗi:** `kube-client-5.0.0/src/client/mod.rs` `request()` → `tracing::warn!("{}, {:?}", text, e)` với `text` = toàn bộ body; `request_text()` gom body **không trần**. ⇒ metrics **không** dùng hai đường này. Dùng `kube::core::Request::new(path).get(name, &GetParams::default())` / `.list(&ListParams)` + `Client::request_stream(req)` (trả `AsyncBufRead`) + `futures::AsyncReadExt::take(cap + 1)` + `k8s_openapi::serde_json::from_slice` (k8s-openapi 0.29 `pub use serde_json` — **không** thêm dep cho `k8x-kube`).
2. **Lỗi 4xx/5xx:** `handle_api_errors` (kube) đọc body lỗi (không trần) và parse `Status`; body không phải JSON (vd `404 page not found` khi group chưa được serve) ⇒ `Status::failure(text, "Failed to parse error data").with_code(404)`. Body lỗi chỉ được kube log ở mức `debug` — rủi ro tồn dư của kube, ngoài phạm vi (threat model). Ta **không** bao giờ dùng `Status.message`.
3. **metrics-server NotFound** cho pod chưa có mẫu: `podmetrics.metrics.k8s.io "<name>" not found` ⇒ `Status.details.group == "metrics.k8s.io"`; group chưa serve ⇒ 404 không có details group đó (JSON `NotFound` chung hoặc plain-text). APIService chưa sẵn sàng ⇒ 503. Phân loại dựa trên `Status.code` thô (503 sẽ bị gộp thành `ServerError` nếu đi qua `K8sErrorCode`).
4. **specta + số > 2^31:** precedent `#[specta(type = Option<i32>)]` (PodRow.ageSecs) sai cho memory bytes (> 2 GiB). Dùng `#[specta(type = Option<f64>)]` ⇒ TS `number | null`; JSON vẫn là số nguyên chính xác (test 8 GiB). An toàn tới 2^53 B.
5. Native sidecar = `initContainers[].restartPolicy == "Always"` (k8s-openapi `Container.restart_policy`); metrics-server báo usage của sidecar đang chạy; init thường đã kết thúc không có trong mẫu.
6. Command không spawn task ⇒ như `cluster_server_version`: không cần dọn theo window/cluster (ipc-contract §13).

## Lệch / lựa chọn có chủ đích

1. **Join ở Rust** (không ghép ở UI với `PodDescribe` của CS-08a): `resource_pod_usage` tự `GET pod` + `GET podmetrics` song song. Lý do: một parser Quantity duy nhất (Rust, số nguyên); phân biệt `podTooNew`/`podNotRunning` cần `status.startTime`/`phase`; sidecar cần spec; test được ngay trên base. Hệ quả: inspector mở ⇒ `GET pod` 2 lần (describe + usage) → Q1.
2. **Request/response, không task dài:** refresh do UI điều khiển qua `RefreshGate` (tự động ≥ 15 s — độ phân giải mặc định của metrics-server; thủ công ≥ 1 s; tối đa 1 request đang bay; `dispose()` khi unmount/disconnect/đóng window). Không event, không state Rust ⇒ không có gì chạy sau khi window đóng.
3. **Lỗi metrics không phải lỗi IPC:** `resource_pod_usage` chỉ `Err` khi validate / cluster chưa connect / `GET pod` lỗi; mọi lỗi metrics ⇒ `sample: unavailable {reason, hint}` và **vẫn** trả requests/limits từ spec (UXR-30 #6: tín hiệu kube API luôn có). `resource_pod_usage_list` chỉ `Err` khi validate / chưa connect.
4. **Mẫu cũ (> 300 s) = unavailable `stale`**, không hiện số cũ (UXR-30 #5 "mẫu quá cũ → —"). Mẫu "từ tương lai" (lệch đồng hồ) ⇒ `ageSecs = 0`.
5. **Tổng pod:** usage = Σ các hàng có trong mẫu; requests = Σ các hàng có request (thiếu request = 0 theo scheduler; không hàng nào có ⇒ `null`); limits = Σ **chỉ khi mọi hàng có limit** (thiếu limit = pod không giới hạn ⇒ `null` ⇒ UI "no limit"). Init thường + ephemeral **không** phải hàng; container lạ trong mẫu bị bỏ.
6. **Bảng (list) chỉ có usage**, không có request/limit (cần spec mọi pod) ⇒ tooltip ô bảng = usage · nguồn · cửa sổ · tuổi mẫu; request/limit trong tooltip = follow-up (Q3). Inspector có đủ.
7. **Tên lỗi lý do (reason) là enum đóng ở Rust, additive:** UI có nhánh mặc định `"metrics unavailable"` cho variant mới.
8. Crate: logic nằm ở **`k8x-kube`** (dùng `ClusterConnection`, mapping lỗi, validate DNS-1123 sẵn có), **không** ở `k8x-metrics` (crate đó dành cho Prometheus P2, chưa có dep kube) → Q4.

## Frozen interfaces

### Rust — `crates/k8x-kube/src/metrics.rs` (mới; stub đã commit — doc comment module = hợp đồng chi tiết)

Hằng số (test `frozen_constants`): `METRICS_API_PATH = "/apis/metrics.k8s.io/v1beta1"`, `METRICS_GROUP = "metrics.k8s.io"`, `USAGE_TIMEOUT = 10 s`, `MAX_POD_METRICS_BYTES = 256 KiB`, `MAX_POD_METRICS_LIST_BYTES = 8 MiB`, `MAX_POD_METRICS_ITEMS = 2000`, `MAX_USAGE_CONTAINERS = 64`, `MAX_QUANTITY_LEN = 64`, `STALE_AFTER_SECS = 300`, `NEW_POD_GRACE_SECS = 90`.

```rust
// Raw (Deserialize only, never IPC)
pub struct MetricsMeta { pub name: Option<String>, pub namespace: Option<String> }
pub struct ContainerMetrics { pub name: String, pub usage: BTreeMap<String, String> }
pub struct PodMetrics { pub metadata: MetricsMeta, pub timestamp: Option<String>, pub window: Option<String>,
                        pub containers: Vec<ContainerMetrics> }
pub struct PodMetricsList { pub items: Vec<PodMetrics> }

// Wire (Serialize + specta::Type, camelCase)
pub enum UsageSource { MetricsServer }                                   // "metricsServer"
pub struct ResourceAmounts { cpu_millis: Option<u64>, memory_bytes: Option<u64> }   // specta Option<f64>
pub struct Percentages { cpu: Option<u32>, memory: Option<u32> }
pub struct UsageFigures { usage, requests, limits: ResourceAmounts, pct_of_request, pct_of_limit: Percentages }
pub enum ContainerRole { Main, Sidecar }                                 // "main" | "sidecar"
pub struct ContainerUsage { name: String, role: ContainerRole, figures: UsageFigures }
pub enum UnavailableReason { MetricsApiUnavailable, Forbidden, PodTooNew, PodNotRunning, NoSample,
                             Stale, Timeout, TooLarge, InvalidResponse, Error }   // camelCase strings
#[serde(tag = "state")] pub enum MetricsSample {
    Available { timestamp: String, window_secs: Option<u32>, age_secs: u32 },
    Unavailable { reason: UnavailableReason, hint: String } }
pub struct PodUsage { namespace, name: String, source: UsageSource, sample: MetricsSample,
                      containers: Vec<ContainerUsage>, total: UsageFigures, truncated: bool }
pub struct PodUsageSummary { namespace, name: String, usage: ResourceAmounts, sample: MetricsSample }
#[serde(tag = "state")] pub enum MetricsListState { Available, Unavailable { reason, hint } }
pub struct PodUsageList { source: UsageSource, state: MetricsListState, items: Vec<PodUsageSummary>, truncated: bool }

// Pure
pub fn parse_cpu_millis(q: &str) -> Option<u64>;
pub fn parse_memory_bytes(q: &str) -> Option<u64>;
pub fn percent_of(used: Option<u64>, reference: Option<u64>) -> Option<u32>;
pub fn parse_window_secs(w: &str) -> Option<u32>;
pub fn classify_metrics_error(err: &kube::Error) -> UnavailableReason;
pub fn unavailable_hint(reason: UnavailableReason) -> &'static str;
pub fn pod_usage_of(pod: &Pod, sample: Result<&PodMetrics, UnavailableReason>, now: Timestamp) -> PodUsage;
pub fn usage_summary_of(item: &PodMetrics, now: Timestamp) -> Option<PodUsageSummary>;

// Network (read-only GET)
pub async fn fetch_pod_metrics(conn: &ClusterConnection, namespace: &str, pod: &str, timeout: Duration)
    -> Result<PodMetrics, UnavailableReason>;
pub async fn pod_usage(conn: &ClusterConnection, namespace: &str, pod: &str, timeout: Duration)
    -> Result<PodUsage, K8xError>;
pub async fn pod_usage_list(conn: &ClusterConnection, namespace: Option<&str>, label_selector: Option<&str>,
                            timeout: Duration) -> Result<PodUsageList, K8xError>;
```

Quy tắc (frozen; test `crates/k8x-kube/tests/pod_metrics.rs`) — tóm tắt, chi tiết trong doc comment module:
- **Quantity:** ngữ pháp K8s (`n u m "" k M G T P E`, `Ki…Ei`, `e<int>`/`E<int>`, `+` đầu tuỳ chọn); **chỉ số nguyên** (u128 / mantissa + số mũ thập phân + luỹ thừa 2), **làm tròn lên**; `None` cho rỗng, > 64 byte, `-`, khoảng trắng, hậu tố lạ/kép, thiếu chữ số, tràn `u64`; số mũ khổng lồ trả `None` trong O(len) (không lặp theo số mũ).
- **`percent_of`:** `round_half_up(used*100/ref)` trong u128, bão hoà `u32::MAX`; `None` khi thiếu một bên hoặc `ref == 0`.
- **Window:** Go duration `h/m/s/ms` (có phần thập phân) → giây, làm tròn nửa lên; `None` khi rỗng/âm/đơn vị lạ/không đơn vị/tràn u32.
- **Phân loại:** 401/403 → `forbidden`; 404 + `details.group == "metrics.k8s.io"` → `noSample`; 404 khác + 503 → `metricsApiUnavailable`; còn lại → `error`. Timeout → `timeout`; vượt trần body → `tooLarge`; decode lỗi / timestamp hỏng / mẫu của pod khác → `invalidResponse`.
- **Hint:** `&'static str`, ≥ 10 ký tự, hành động được (D7); `forbidden` chứa `metrics.k8s.io` + `RBAC`; `metricsApiUnavailable` chứa `metrics-server`. Không bao giờ chứa text từ server.
- **`pod_usage_of`:** hàng = main (thứ tự spec) → sidecar native (thứ tự spec); bỏ init thường/ephemeral/tên không phải DNS-1123 label; tối đa 64 (`truncated`). `noSample` tinh chỉnh: phase ≠ `Running` → `podNotRunning`; `startTime` (fallback `creationTimestamp`) < 90 s trước `now` → `podTooNew`. Sample OK: `metadata.name/namespace` phải khớp pod, `timestamp` RFC 3339, `ageSecs = max(0, now − ts)`, > 300 → `stale`. Không có mẫu ⇒ mọi `usage`/`%` = `null`, requests/limits giữ. Quantity usage hỏng ⇒ riêng figure đó `null`.
- **`usage_summary_of`:** `None` khi namespace thiếu/không phải label hoặc name không phải subdomain; usage = Σ mọi container của mẫu; stale/invalid ⇒ usage `null` + sample unavailable.
- **`pod_usage`:** validate ns (label) rồi pod (subdomain) **trước mọi request** → `K8xError::IpcValidation` chứa `namespace`/`pod`; `GET /api/v1/namespaces/<ns>/pods/<pod>` (bọc `tokio::time::timeout`; hết giờ → `K8s{Unknown, "timeout", hint}`; lỗi → `map_kube_error(e, "get", "pods", Some(ns))`) **song song** với `fetch_pod_metrics` (cùng `timeout`); join bằng `pod_usage_of(.., Timestamp::now())`.
- **`fetch_pod_metrics`:** `GET {METRICS_API_PATH}/namespaces/<ns>/pods/<pod>`; trần `MAX_POD_METRICS_BYTES`; `timeout` bao cả send + đọc body. Là `pub` nên **tự validate lại** ns (label) + pod (subdomain) trước mọi request: sai → `Err(UnavailableReason::Error)`, 0 request (test `fetch_pod_metrics_revalidates_names_before_any_request`).
- **`pod_usage_list`:** ns `Some` → validate label → `…/namespaces/<ns>/pods`; `None` → `…/pods` (mọi ns); selector qua `pod_table::validate_selector("labelSelector", ..)` rồi `ListParams::labels`; trần `MAX_POD_METRICS_LIST_BYTES`; tối đa 2000 item (`truncated`); mọi lỗi metrics (404 luôn = `metricsApiUnavailable`) ⇒ `Ok { state: unavailable, items: [] }`.
- Không `unwrap/expect/panic!/unsafe`; không `tracing` tên/body/quantity.

### Rust — `crates/k8x-app/src/metrics.rs` (mới; stub đã commit, bindings đã regen)

```rust
pub const MAX_CLUSTER_ID_LEN: usize = 253;
#[derive(Deserialize, specta::Type)] #[serde(rename_all = "camelCase")]
pub struct PodUsageListRequest { cluster_id: String, namespace: Option<String>, all_namespaces: bool,
                                 label_selector: Option<String> }
pub fn validate_usage_args(cluster_id: &str, namespace: &str, pod: &str) -> Result<(), IpcError>;
pub fn validate_usage_list_request(request: &PodUsageListRequest) -> Result<(), IpcError>;
#[tauri::command] #[specta::specta]
pub async fn resource_pod_usage(state, cluster_id: String, namespace: String, pod: String) -> Result<PodUsage, IpcError>;
#[tauri::command] #[specta::specta]
pub async fn resource_pod_usage_list(state, request: PodUsageListRequest) -> Result<PodUsageList, IpcError>;
```
- Validate (test `crates/k8x-core/tests/wire_metrics.rs`): thứ tự clusterId (trống/khoảng trắng/> 253 ký tự) → namespace (DNS-1123 label) → pod (DNS-1123 subdomain); list: clusterId → `allNamespaces && namespace.is_some()` (chứa `allNamespaces`) → namespace → `labelSelector` (trống, > 4096 byte, ký tự điều khiển). `Invalid` message chứa tên field (camelCase), echo ≤ 64 ký tự đã `escape_default`. `is_dns1123_*` là `pub(crate)` trong `k8x-kube` ⇒ tự viết kiểm private trong `metrics.rs` (hoặc dùng `k8x_kube::resources::validate_namespace` **chỉ như phép kiểm**, bỏ message của nó).
- Command: validate → clone `Arc<ClusterConnection>` rồi **nhả lock** (`NotFound` "cluster `<id>` is not connected", không auto-connect) → `k8x_kube::metrics::{pod_usage, pod_usage_list}(.., USAGE_TIMEOUT)` → `IpcError::from`. List: `namespace None && !all_namespaces` ⇒ `conn.default_namespace()`; `all_namespaces` ⇒ `None`.
- Đã wire ở `[red]`: `pub mod metrics` + `collect_commands!` trong `lib.rs`; `bindings.ts` regen.

### TypeScript — `ui/src/lib/metrics/usage.ts` (thuần; stub đã commit — header file = hợp đồng)

Hằng: `USAGE_SOURCE_LABEL = "metrics-server"`, `NO_VALUE = "—"`, `USAGE_REFRESH_FLOOR_MS = 15000`, `MANUAL_REFRESH_MIN_MS = 1000`.
`formatCpuMillis`, `formatMemoryBytes`, `formatPercent`, `reasonLabel`, `sampleLabel`, `usageKey`, `indexUsage`, `usageCell`, `class RefreshGate { constructor(floorMs?, now?); tryStart(manual?): boolean; finish(); dispose(); get inFlight }`.

`reasonLabel` (copy frozen — test pin 4 dòng đầu + tính phân biệt):

| reason | label |
|---|---|
| `metricsApiUnavailable` | `metrics-server not available` |
| `forbidden` | `no permission for metrics.k8s.io` |
| `podTooNew` | `pod too new — first sample pending` |
| `stale` | `sample too old` |
| `podNotRunning` | `pod not running` |
| `noSample` | `no sample for this pod` |
| `timeout` | `metrics request timed out` |
| `tooLarge` | `metrics response too large` |
| `invalidResponse` | `invalid metrics response` |
| `error` | `metrics request failed` |
| khác | `metrics unavailable` |

`usageCell(summary, kind, state, elapsedMs)` (ô bảng):

| Điều kiện | `text` | `title` |
|---|---|---|
| `state === null` (chưa tải) | `—` | `metrics not loaded` |
| `state.state === "unavailable"` | `—` | `<reasonLabel> — <hint>` |
| không có `summary` | `—` | `no sample for this pod` |
| `summary.sample` unavailable | `—` | `<reasonLabel> — <hint>` |
| có mẫu | `formatCpuMillis` / `formatMemoryBytes` | cpu: `<text> · <sampleLabel>`; memory: `<text> working set · <sampleLabel>` |

### TypeScript — `ui/src/lib/api.ts` (stub đã commit)

`export type PodUsage = PodUsage_Serialize` (+ `PodUsageList`, `PodUsageSummary`, `MetricsSample`, `UsageFigures`, `MetricsListState`, `UnavailableReason`); `PodUsageListArgs`; `podUsage(clusterId, namespace, pod)`, `podUsageList(args)`. Tauri: `commands.resourcePodUsage` / `commands.resourcePodUsageList`, `IpcError` reject nguyên dạng. Mock: doc comment (frozen; test `api.metrics.test.ts`) — fixture ở `ui/src/lib/metrics/fixtures.ts` (**không** ở `mock-data.ts`, file CS-08a cũng sửa).

## Bước B — UI: Inspector "Usage" + cột bảng pods + nối App (FROZEN — planner, 2026-11-13)

- **Zone:** **C** (chỉ `ui/**` + docs). **Implementer:** OpenCode (model rẻ/Sonnet). **Không** Rust, **không** IPC mới, **không** dependency mới, **không** Zone A. Base: integration `9d03055` (CS-17 A, CS-08a, CS-08b-1, CS-06b-1, CS-13a-1, CS-H1 + CS-H1c).
- **Không có lỗ hổng backend:** `podUsage`/`podUsageList` (Bước A) đủ cho cả hai bề mặt. Sort theo usage và request/limit trong tooltip ô bảng là việc ngoài phạm vi (S3, Q3) — không cần IPC.
- **Security Bước A đã đóng (đối chiếu code `9d03055`):** M1 (body lỗi 4xx/5xx không trần) → CS-H1c-1 (`Client::send` + trần 64 KiB); M2 (trần item sau decode) → CS-H1a (`SeqAccess` có trần + `IgnoredAny`, `MAX_LIST_SAMPLE_CONTAINERS`); L1 (tổng khi quantity không parse được ⇒ `None`), L2 (timestamp chuẩn hoá), L3 (mẫu tương lai > 300 s ⇒ `invalidResponse`) → CS-H1a, test `response_hardening.rs`; L4 (`RefreshGate` sàn NaN) → `Number.isFinite` trong `usage.ts`; L5 (echo `clusterId`) → `escaped_preview` (`k8x-app/src/metrics.rs`); L6 (slow-loris pha body) → test CS-H1. Tồn dư còn lại của đường này: `GET pod` qua `Api::get` trong `pod_usage` (ipc-contract §20.8) — Bước B **không** tự động gọi `podUsage` (S2) nên không nhân tần suất.

### Frozen interfaces (stub đã commit `[red]`; header mỗi file = hợp đồng chi tiết)

**`ui/src/lib/metrics/listScope.ts` (mới, thuần)** — test `listScope.test.ts`
```ts
export function usageListArgsOf(watch: WatchPodsArgs): PodUsageListArgs;
// clusterId; allNamespaces; namespace = allNamespaces ? null : (watch.namespace ?? null);
// labelSelector = watch.labelSelector || null; fieldSelector/allowLarge bỏ.
export function usageScopeKey(args: PodUsageListArgs): string; // định danh ổn định 4 field
```

**`ui/src/lib/metrics/usePodUsageList.ts` (mới, hook)** — test `usePodUsageList.test.tsx`
```ts
export type LoadUsageList = (args: PodUsageListArgs) => Promise<PodUsageList>;
export const USAGE_TICK_MS = 1000;
export const USAGE_LIST_ERROR_HINT = "press r to retry — check the cluster connection";
export type PodUsageListView = { state: MetricsListState | null; index: ReadonlyMap<string, PodUsageSummary>;
  receivedAt: number | null; truncated: boolean; itemCount: number; everAvailable: boolean };
export const IDLE_USAGE_VIEW: PodUsageListView;
export function usePodUsageList(args: PodUsageListArgs | null, refreshToken: number,
  load?: LoadUsageList /* = podUsageList */): PodUsageListView;
```
Quy tắc: `args null` ⇒ idle; 1 `RefreshGate` / scope (`usageScopeKey`) — đổi scope ⇒ `dispose` gate cũ, reset view, tải ngay; tick `USAGE_TICK_MS` ⇒ `tryStart(false)` (sàn 15 s tính từ lần start trước) **chỉ khi `document.visibilityState !== "hidden"`**; `refreshToken` đổi ⇒ `tryStart(true)` (sàn 1 s; đang bay ⇒ **bỏ**, không xếp hàng; chạy cả khi hidden); ≤ 1 request đang bay; kết quả scope cũ / sau unmount bị bỏ; reject ⇒ `{state:"unavailable", reason:"error", hint: USAGE_LIST_ERROR_HINT}` (không bao giờ hiện text lỗi); `everAvailable` chốt `true` khi có kết quả `available` của scope; vẫn poll khi unavailable (Q11).

**`ui/src/components/PodsTable.tsx`** — test `PodsTable.usage.test.tsx`
```ts
export type PodsUsageColumns = { state: MetricsListState | null; index: ReadonlyMap<string, PodUsageSummary>; elapsedMs: number };
export const USAGE_CPU_HEADER = "CPU (metrics-server)";
export const USAGE_MEM_HEADER = "MEM (metrics-server)";
export const USAGE_CPU_HEADER_TITLE = "Current CPU usage · source: metrics-server";
export const USAGE_MEM_HEADER_TITLE = "Current memory working set · source: metrics-server";
// prop mới: usage?: PodsUsageColumns
```
Không có `usage` ⇒ bảng y hệt (test CS-05/06/08a/15 không đổi). Có ⇒ 2 cột ngay sau `Restarts` (trước `Node`; `Namespace` vẫn sau `Name`, `Actions` vẫn cuối), `th` có `title` = hằng TITLE; ô `pod-cpu-<name>` / `pod-mem-<name>` = `usageCell(index.get(rowKey(pod)), kind, state, elapsedMs)` — `text` là text node, `title` là attribute.

**`ui/src/components/PodsUsageTable.tsx` (mới)** — test `PodsUsageTable.test.tsx`
```ts
export type PodsUsageTableProps = Omit<ComponentProps<typeof PodsTable>, "usage"> & {
  usageArgs: PodUsageListArgs | null; usageRefreshToken: number; loadUsageList?: LoadUsageList };
export default function PodsUsageTable(props: PodsUsageTableProps): JSX.Element;
```
- Cột (ruling Q7, chốt): truyền `usage` cho `PodsTable` **chỉ khi `view.everAvailable`** (`elapsedMs = max(0, Date.now() − receivedAt)`, tính mỗi lần render — App đã re-render mỗi 1 s). Đã hiện thì **giữ** trong scope dù lần sau unavailable (ô `—` + lý do trong tooltip — không nhấp nháy).
- Notice: `!everAvailable && state.state === "unavailable"` ⇒ `pods-usage-notice` (`role="status"`, text `<reasonLabel(reason)> — <hint>`) + nút `pods-usage-notice-dismiss` ("Dismiss") ẩn notice cho **scope hiện tại**; scope mới ⇒ hiện lại nếu vẫn áp dụng. Không bao giờ hiện 2 cột toàn `—`.
- Cắt: cột đang hiện + `truncated` ⇒ `pods-usage-truncated` (`role="status"`): `Usage shown for <itemCount> pods only — the metrics list was truncated.`
- Notice/ghi chú nằm **trên** bảng; mọi prop khác của `PodsTable` truyền nguyên.

**`ui/src/components/inspector/InspectorUsage.tsx` (mới)** — test `InspectorView.usage.test.tsx`
```ts
export type LoadUsage = (clusterId: string, namespace: string, pod: string) => Promise<PodUsage>;
export const USAGE_AGE_TICK_MS = 1000;
export type InspectorUsageProps = { clusterId: string; namespace: string; pod: string; loadUsage: LoadUsage; reloadToken: number };
export default function InspectorUsage(props: InspectorUsageProps): JSX.Element | null;
```
**`InspectorView`**: prop mới `loadUsage?: LoadUsage` (mặc định `podUsage` — App **không** phải truyền, cùng mẫu `loadEvents`); render `<InspectorUsage reloadToken={loadTick}>` ngay **sau** lưới summary, **trước** card container đầu tiên (đã đặt sẵn ở `[red]`).
- testid/copy: `<section data-testid="inspector-usage" aria-label="Usage">` + `<h3>Usage</h3>`; `inspector-usage-loading` "Loading usage…" (`role="status"`, chỉ lần tải đầu); `inspector-usage-error` (`role="alert"`, `⚠ <errorText(err)>`) + `inspector-usage-retry` "Retry" (chỉ tải lại usage); `inspector-usage-source` = `sampleLabel(sample, Date.now() − receivedAt)`; `inspector-usage-unavailable` (`role="status"`) = `<reasonLabel> — <hint>`; 2 bảng `<table>` có `<caption>`: `inspector-usage-cpu` ("CPU"), `inspector-usage-memory` ("Memory (working set)"), header `Container · Usage · Request · Limit · % req · % lim`; hàng `inspector-usage-<cpu|memory>-<name>` theo thứ tự wire, hàng cuối `…-total`; ô theo thứ tự: nhãn (`<name>`, `<name> (sidecar)`, `Pod total`) · usage · request · limit (`formatCpuMillis`/`formatMemoryBytes`, `null` ⇒ `—`) · `formatPercent(pctOfRequest, requests, "request")` · `formatPercent(pctOfLimit, limits, "limit")`; `truncated` ⇒ `inspector-usage-truncated` (`role="status"`): `Showing <n> containers — the pod has more; the total covers these <n> only.`
- Hành vi: mount trong nội dung describe (describe chờ/lỗi/target lạ ⇒ 0 call); `reloadToken` đổi ⇒ tải lại; **in-flight cap + gộp 1 lần sau** như `InspectorEvents` (CS-H1 §5) và **StrictMode-safe** (CS-H1c L3); kết quả cũ/sau unmount bị bỏ; reload giữ số cũ; tick `USAGE_AGE_TICK_MS` khi đang hiện mẫu `available` để tuổi mẫu luôn đúng (DECISIONS #30); **không** tự refresh.

**`ui/src/App.tsx` (implementer, tối thiểu & cô lập):** (1) `import PodsUsageTable` + `usageListArgsOf`; (2) state `usageRefreshToken` + bump trong `refresh` (dùng chung cho `r` và `refresh-pods`); (3) thay `<PodsTable …/>` trong `renderPodsView` bằng `<PodsUsageTable … usageArgs={liveActivity ? usageListArgsOf(buildArgs(liveActivity, appliedAst, false)) : null} usageRefreshToken={usageRefreshToken} />`. Không đụng gì khác (inspector dùng mặc định `podUsage`). Wrapper chỉ mount khi tab pods live đang là tab active của zone và bảng đang hiện ⇒ "chỉ poll khi hiển thị"; unmount/đổi cluster/disconnect ⇒ dispose.

### Superseded (Bước B so với bản nháp ở trên/ui-shell §17 cũ)

- **S1 — ẩn/hiện cột:** bản nháp ghi "ẩn qua cơ chế cột của CS-06b-1" — **không tồn tại** (CS-06b-1 chỉ có lọc theo cột; resize/ẩn cột = CS-06b-2, ui-shell §15.6). Thay bằng: prop `usage?` (mẫu `showNamespace`/`onOpenLogs`) + quy tắc Q7 ở trên. Toggle người dùng = CS-06b-2.
- **S2 — inspector tự refresh:** bản nháp ghi "tự động qua `RefreshGate` khi tab inspector hiển thị" — **bỏ**: mỗi `podUsage` còn `GET pod` qua `Api::get` (tồn dư §20.8); inspector là snapshot (CS-08a) ⇒ chỉ tải khi mount + Refresh dùng chung; tuổi mẫu vẫn tăng nhờ tick hiển thị.
- **S3 — sort theo usage:** **ngoài phạm vi**. Sort CS-06b-1 = whitelist JSONPath `kubectl get` (`SORT_PATHS satisfies Record<string, ColumnName>`) trên field `PodRow`; `kubectl get pods` không có path cho usage (chỉ `kubectl top --sort-by`), thêm vào sẽ phá "Copy as kubectl" và phải sửa `sort.ts`/`columns.ts` của CS-06b-1. Follow-up nếu cần: sort click-header (CS-06b-2).
- **S4 — file con:** `UsageSection.tsx` ⇒ `InspectorUsage.tsx` (khớp `InspectorEvents.tsx`); thêm `PodsUsageTable.tsx`, `lib/metrics/{listScope,usePodUsageList}.ts`. `index.css` không cần.

### Threat model Bước B (Zone C — bổ sung)

| Nguồn | Rủi ro | Biện pháp (test) |
|---|---|---|
| Polling `podUsageList` | dồn request, chạy nền khi ẩn/đã đóng | `RefreshGate` 15 s/1 s, ≤ 1 bay, manual khi bay ⇒ bỏ; hidden ⇒ không auto; unmount/`args null`/đổi scope ⇒ dispose + bỏ kết quả muộn (`usePodUsageList.test.tsx`) |
| `podUsage` trong inspector | `GET pod` lặp | không auto-refresh; Refresh dồn ⇒ 1 call + 1 follow-up (`InspectorView.usage.test.tsx`) |
| Hint/tên container/IpcError | markup, rò text lỗi | text node + `title` attribute, không `dangerouslySetInnerHTML` (ESLint); reject list ⇒ hint tĩnh, marker không xuất hiện (tests inert/marker) |
| Số thiếu | hiện `0` sai | `null` ⇒ `—`/"no request"/"no limit"; `0` thật vẫn `0m` (test) |

## Threat model (Zone B)

| Nguồn | Tin cậy | Rủi ro | Biện pháp |
|---|---|---|---|
| Arg IPC (`clusterId`, `namespace`, `pod`, `labelSelector`, `allNamespaces`) | untrusted | path/query injection vào URL (kube-core không encode `namespaces/{ns}`); DoS | DNS-1123 label/subdomain + selector rule **trước mọi request** (test 0 request); `NotFound` không auto-connect; echo ≤ 64 ký tự escape |
| Body `PodMetrics`/`PodMetricsList` (metrics-server qua aggregator) | untrusted, có thể độc/khổng lồ | OOM; số tràn/âm; panic; tên độc | đọc qua `request_stream` + `take(cap+1)` (256 KiB / 8 MiB) → `tooLarge`; ≤ 2000 item, ≤ 64 hàng; Quantity số nguyên chống tràn, `None` thay vì panic; tên lọc DNS-1123; container lạ bị bỏ; mẫu của pod khác ⇒ `invalidResponse` |
| Body lỗi / `Status.message` | untrusted | rò text server vào UI/log | chỉ dùng `code`/`reason`/`details.group` để phân loại; hint tĩnh; test marker trong 403/404/garbage không xuất hiện trong JSON wire; không gọi `Client::request`/`Api::get` cho metrics (kube log body ở `warn`) |
| Body lỗi đọc bởi kube `handle_api_errors` | untrusted | đọc không trần + log mức `debug` trong kube | **rủi ro tồn dư** (kube nội bộ); timeout bao cả request; follow-up nếu cần (Q5) |
| `GET pod` qua `Api::get` | untrusted | kube log body ở `warn` khi decode lỗi (precedent CS-08a/CS-15) | chỉ khi apiserver trả JSON không phải Pod — rủi ro tồn dư giống `pod_containers`; Q5 |
| Timestamp/clock skew | untrusted | tuổi âm, mẫu cũ hiển thị như mới | `ageSecs = max(0, ..)`; > 300 s ⇒ `stale` (không hiện số) |
| Polling từ UI | — | dồn request, chạy sau khi window đóng | không task Rust; `RefreshGate` sàn 15 s, 1 request/lần, `dispose` ở unmount/disconnect; mỗi request ≤ 10 s |
| Hiển thị trên DOM | untrusted (tên container/pod, hint tĩnh) | markup/bidi | Bước B: text node React, tên đã lọc DNS-1123 ở Rust; không `dangerouslySetInnerHTML` |

Read-only GET duy nhất (không verb ghi); không secret/token qua IPC; không ghi kubeconfig (DECISIONS #29); không shell-out; không dependency mới; không log tên/body/quantity.

## Test strategy (đã commit `[red]`)

- Rust (không cần cluster): `crates/k8x-kube/tests/pod_metrics.rs` — thuần (quantity, %, window, phân loại, hint, join, stale/invalid, cap) + fake apiserver định tuyến theo path, ghi `METHOD path?query` (GET-only, 0 request khi tên xấu, selector truyền qua, body quá trần, garbage, 403/404/503, server treo với timeout 300 ms) + 1 e2e gate `K8X_E2E` (coredns trên kind: requests 100m/70Mi; kind mặc định không có metrics-server ⇒ `metricsApiUnavailable`).
- `crates/k8x-core/tests/wire_metrics.rs` — shape wire (camelCase, tag `state`, chuỗi reason, 8 GiB là số nguyên chính xác), validate thuần của `k8x-app`.
- UI (vitest): `ui/src/lib/metrics/usage.test.ts`, `ui/src/lib/api.metrics.test.ts`.
- **Bước B (UI, `[red]` riêng — 81 test, 76 đỏ):** `ui/src/lib/metrics/listScope.test.ts` (7), `ui/src/lib/metrics/usePodUsageList.test.tsx` (18, fake timers), `ui/src/components/PodsTable.usage.test.tsx` (13), `ui/src/components/PodsUsageTable.test.tsx` (16, fake timers), `ui/src/components/inspector/InspectorView.usage.test.tsx` (21), `ui/src/App.usage.test.tsx` (6). Xanh sẵn với stub (guard chống hồi quy): idle `args null` (hook + wrapper), bảng không `usage` = cột frozen, không call khi describe lỗi/target lạ, không có ghi chú cắt khi list đủ.
- `k8x-app` không có test target (tauri#14580) ⇒ thân command kiểm bằng review + EVD.

## Evidence plan (04-evidence.md)

- **EVD-cs-17-1** (log thật, Bước A): `just check` + `just ui-check` + `BASE_REF=ai/cc/p1-integration just guard` + `just it "-E 'binary(pod_metrics)'"` trên kind **không** metrics-server (reason `metricsApiUnavailable`); tuỳ chọn cài metrics-server (`--kubelet-insecure-tls`) chạy lại để thấy `available`.
- **EVD-cs-17-2/3** (ảnh GUI, Bước B): **hoãn** theo DECISIONS #32 (GUI evidence miễn tới demo đầu) — ghi `deferred (#32)` trong PR. Thay bằng evidence tự động **EVD-cs-17-2** (log thật): `pnpm -C ui exec vitest run` (81 test Bước B + toàn bộ cũ) + `just ui-check` + `BASE_REF=<integration> just guard` (zoneA=0, test-integrity OK).
- Mask: chỉ cluster kind/fixture.

## Câu hỏi mở cho architect (không chặn — mặc định = phương án đã freeze)

1. **`GET pod` 2 lần khi inspector mở** (describe CS-08a + usage CS-17)? → **Mặc định: chấp nhận** (2 GET nhỏ, request/response, có timeout). Phương án sau: `resource_pod_usage` nhận requests/limits từ UI — không chọn (2 parser, mất phase/startTime).
2. **Sàn refresh 15 s / thủ công 1 s** đủ chưa? → **Mặc định: giữ** (độ phân giải mặc định metrics-server 15 s).
3. **Tooltip ô bảng thiếu request/limit** (UXR-30 #8 muốn `usage · request · limit · thời điểm`)? → **Mặc định: follow-up** — thêm additive `requests/limits` vào `PodUpsert` của watch (CS-06 frozen, additive) hoặc list pod spec riêng; ở CS-17 tooltip = usage · nguồn · cửa sổ · tuổi mẫu.
4. **Đặt logic ở `k8x-kube` thay vì `k8x-metrics`**? → **Mặc định: `k8x-kube`**; `k8x-metrics` dành cho Prometheus P2 (không phụ thuộc kube client).
5. **Rủi ro tồn dư kube log body** (`Api::get` decode lỗi ở `warn`, `handle_api_errors` ở `debug`, cả ở CS-08a/CS-15)? → **Mặc định: ghi nhận**; follow-up riêng: helper `get_bounded<T>` dùng chung (request_stream + trần) cho mọi GET của k8x-kube, hoặc filter tracing tắt `kube_client` < `error` trong app.
6. **Mẫu cũ > 300 s = ẩn số** hay hiện số kèm cảnh báo "stale"? → **Mặc định: ẩn (`—` + "sample too old")** theo UXR-30 #5.
7. **Cột CPU/MEM mặc định hiện khi có metrics-server** (UXR-30 #8) — khi cluster không có metrics-server, cột ẩn hẳn hay hiện `—`? → **Mặc định: ẩn cột** khi list `unavailable` lần đầu (tránh 2 cột toàn `—`), hiện banner nhỏ 1 lần "metrics-server not available — <hint>"; chốt ở ui-ux.md Bước B.
8. **Phạm vi design gate**: một gate cho cả A+B (ui-ux phải mô tả UI của code CS-08a chưa có trên base) hay tách? → **Mặc định: tách** — gate A ngay (lib thuần + adapter + copy), gate B = addendum ui-ux + design-review lại sau rebase CS-08a.
9. **Mock mặc định:** `MOCK_METRICS_UNAVAILABLE_CLUSTERS = ["prod-eu-west"]` ⇒ context mock hiện hành `kind-k8x-test` có usage (cột Bước B hiện khi `pnpm dev`), đổi sang `prod-eu-west` để thấy `—` + lý do. → **Mặc định: như vậy** (ngược với thực tế kind không có metrics-server, chọn vì EVD/dev).
10. **(Bước B) Notice Q7 có nút Dismiss theo scope** hay tự ẩn sau N giây / chỉ 1 lần mỗi phiên? → **Mặc định: Dismiss theo scope** (`usageScopeKey`), scope mới hiện lại.
11. **(Bước B) Vẫn poll mỗi 15 s khi list `unavailable`** (404 rẻ; cài metrics-server xong cột tự hiện) hay dừng sau lần đầu? → **Mặc định: vẫn poll** (chỉ khi bảng hiển thị + document visible).
12. **(Bước B) Thứ tự nạp inspector:** usage nạp **sau** describe (như events) hay song song? → **Mặc định: sau** (không call khi describe lỗi; nhất quán CS-08b-1).
