# CS-13a-1 — Design: aggregated discovery + server-side Table API

- **Zone:** **B** (`crates/k8x-kube/src/{discovery,table}.rs` + 2 dòng `lib.rs`; `crates/k8x-app/src/discovery.rs` + field `state.rs` + 3 dòng `lib.rs`) + **C** (`ui/src/lib/**`, docs). **Không Zone A.**
- **Implementer:** **OpenCode** (B + C, theo layer ở tasks.md). Escalate Claude nếu 2 lần CI đỏ hoặc cần Zone A. `security-reviewer` bắt buộc trước merge.
- **Base:** `ai/cc/p1-integration` @ `389acea` (CS-01..06, CS-15, CS-18a, CS-18b). **Deps mới: không** (không đổi `Cargo.toml`/`Cargo.lock`/`package.json`).
- **Phạm vi = CS-13a-1** (proposal §Tách): backend + IPC + lib UI thuần + adapter. View `ResourceTable`, nối `App.tsx`, nav = **CS-13a-2** (§Bước 2 dưới — chưa freeze testid).
- **Gate (DECISIONS #28):** chạm `ui/` ⇒ `feature.md` + `ui-ux.md` + `design-review.md` `VERDICT: APPROVED` trước khi code. Ở 13a-1 phần UI chỉ là lib + adapter (không component) ⇒ `ui-ux.md` mô tả copy/hành vi của adapter, mock, thứ tự kết quả search và quy ước hiển thị ô (`<none>`, cắt `…`) mà 13a-2 sẽ dùng; planner **không** viết 3 file đó.

## Sự thật đã kiểm (planner, mã nguồn thật)

1. **kube 5 không có đường đọc body có trần cho discovery:** `Client::list_api_groups_aggregated` / `list_core_api_versions_aggregated` đi qua `Client::request` ⇒ đọc body **không trần** và `tracing::warn!("{}, {:?}", text, e)` **cả body** khi decode lỗi (`kube-client-5.0.0/src/client/mod.rs` ~291). Tương tự `Api::list`. ⇒ discovery + Table dùng `kube::core::Request::new(path).list(&ListParams)` + `Client::request_stream` + `futures::AsyncReadExt::take(cap + 1)` + `k8s_openapi::serde_json` (như CS-17).
2. **Đặt header `Accept` không cần crate `http`:** `Request::list` trả `http::Request<Vec<u8>>` (crate `http` không phải dep trực tiếp của `k8x-kube`); `req.headers_mut().insert("accept", ACCEPT.parse().map_err(..)?)` suy luận được kiểu `HeaderValue` ⇒ compile OK. Planner đã viết helper `discovery::fetch_capped` (đã compile ở `[red]`) làm bằng chứng; implementer **dùng lại**, không viết lại.
3. **`request_stream` không trả header phản hồi** ⇒ không đọc được `Content-Type`; phân biệt aggregated vs legacy bằng field JSON `kind` (`APIGroupDiscoveryList` vs `APIVersions`/`APIGroupList`). Accept discovery giữ đuôi `,application/json` (như hằng của kube) để server cũ trả legacy ⇒ ta báo "unsupported" có hint thay vì 406 trần.
4. **Table API:** `Accept: application/json;as=Table;v=v1;g=meta.k8s.io` **không** fallback JSON thường — nếu fallback, server không hỗ trợ Table sẽ trả nguyên object (vd Secret `data`) ⇒ bỏ fallback, server trả **406**. `includeObject` mặc định của server là `Metadata` ⇒ `rows[].object` là `PartialObjectMetadata` (có labels/annotations/managedFields — `last-applied-configuration` của Secret tạo bằng `kubectl apply` chứa data). `ListParams` không có `includeObject`, thêm `?` vào path sẽ nhân đôi query ⇒ **không** đặt `includeObject`; deserialize metadata vào struct hẹp (uid/name/namespace/resourceVersion/creationTimestamp) — test marker.
5. `ListParams::populate_qp` (kube-core) url-encode `labelSelector`/`fieldSelector`/`limit`/`continue` ⇒ không injection qua query; path thì **không** encode ⇒ mọi đoạn path phải đi qua validate + discovery.
6. kind test cluster = **v1.33.12** (`justfile`), aggregated discovery v2 GA từ 1.30 ⇒ e2e chạy được; kube 5 hỗ trợ ≥ 1.33.
7. `k8x-registry` (ARCHITECTURE: "discovery cache") chỉ phụ thuộc `k8x-core`; thêm `kube` vào đó = đổi manifest ⇒ logic đặt ở `k8x-kube` (Q5).

## Lệch / lựa chọn có chủ đích

1. **Không fallback legacy discovery** (UXR-28 #2 yêu cầu): server không có aggregated discovery ⇒ `K8s{Unknown, "aggregated discovery unsupported", hint}`. Lý do: mọi K8s còn hỗ trợ (≥ 1.32 cuối 2026) đã GA aggregated; fallback = N request/group, concurrency + cap riêng, tăng gấp đôi bề mặt test. → **Q1**.
2. **Không watch CRD / không refresh nền** (UXR-28 #2): cache TTL **300 s** + `refresh: true` thủ công + **tự làm mới 1 lần** khi `resource_list_table` gặp "resource type not found" trên dữ liệu cache (CRD mới cài). Watch = task nền + dọn theo window/cluster. → **Q2**.
3. **Bảng không live** (snapshot + trang): không `watch` Table; UI 13a-2 có freshness "updated Xs ago" + `r` (UXR-19). → **Q3**.
4. **Cache gắn connection, không hook disconnect:** `DiscoveryCache<C>` lưu `Weak<C>`; `get` chỉ hit khi cùng `Arc` còn sống ⇒ reconnect (Arc mới) = miss; `Weak` giữ allocation nên địa chỉ không tái dùng (không ABA). Không sửa `commands.rs` (file chung với nhiều change). Dữ liệu cũ nằm tới lần `insert` kế (prune) — chấp nhận (≤ 32 cluster).
5. **Không single-flight:** 2 lệnh song song cùng cluster lúc miss ⇒ 2 lần discovery (2 GET mỗi lần, có trần) — chấp nhận ở P1. → **Q4**.
6. **Scope lấy từ discovery, không từ caller:** `resource_list_table` nhận `group/version/resource`, Rust tra discovery (phải tồn tại + có verb `list`) rồi dựng path; caller không thể buộc path tuỳ ý hay sai scope.
7. **Ô bảng = chuỗi hiển thị** (`string | null`) đã sanitize + cắt ở Rust; không gửi `serde_json::Value` qua IPC. Sort số/ngày ở 13a-2 dựa `column.type`/`format` + parse lại (Q6).
8. Logic đặt ở **`k8x-kube`**, không `k8x-registry` (sự thật #7) → **Q5**.
9. Cluster-scoped + `namespace` ⇒ bỏ qua namespace (kubectl parity), không lỗi.

## Frozen interfaces

### Rust — `crates/k8x-kube/src/discovery.rs` (mới; stub + doc comment module = hợp đồng chi tiết, đã commit)

Hằng số (test `frozen_constants`): `DISCOVERY_TIMEOUT = 15 s`, `DISCOVERY_TTL = 300 s`, `MAX_DISCOVERY_BYTES = 16 MiB` (mỗi document), `MAX_DISCOVERY_RESOURCES = 5000`, `MAX_SHORT_NAMES = 16`, `MAX_CATEGORIES = 16`, `MAX_STALE_GROUP_VERSIONS = 64`, `MAX_KIND_LEN = 63`, `DISCOVERY_CACHE_CLUSTERS = 32`, `ACCEPT_AGGREGATED_DISCOVERY` (v2, v2beta1, `application/json`), `KNOWN_VERBS = [get, list, watch, create, update, patch, delete, deletecollection]`.

```rust
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)] #[serde(rename_all = "camelCase")]
pub struct ApiResourceInfo { pub group: String, pub version: String, pub resource: String, pub kind: String,
    pub singular: String, pub namespaced: bool, pub verbs: Vec<String>, pub short_names: Vec<String>,
    pub categories: Vec<String>, pub preferred: bool }
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)] #[serde(rename_all = "camelCase")]
pub struct ClusterDiscovery { pub resources: Vec<ApiResourceInfo>, pub stale_group_versions: Vec<String>,
    pub skipped: u32, pub truncated: bool, pub fetched_at: String }

pub fn parse_aggregated(core: &[u8], apis: &[u8], fetched_at: Timestamp) -> Result<ClusterDiscovery, K8xError>;
pub async fn discover(conn: &ClusterConnection, timeout: Duration) -> Result<ClusterDiscovery, K8xError>;

pub struct DiscoveryCache<C> { /* ttl, max_clusters, HashMap<String, {Weak<C>, Instant, Arc<ClusterDiscovery>}> */ }
impl<C> DiscoveryCache<C> {
    pub fn new(ttl: Duration, max_clusters: usize) -> Self;            // 0 → 1
    pub fn get(&self, cluster_id: &str, conn: &Arc<C>, now: Instant) -> Option<Arc<ClusterDiscovery>>;
    pub fn insert(&mut self, cluster_id: &str, conn: &Arc<C>, now: Instant, value: Arc<ClusterDiscovery>);
    pub fn invalidate(&mut self, cluster_id: &str);
    pub fn len(&self) -> usize;  pub fn is_empty(&self) -> bool;
}

// crate-private, ĐÃ VIẾT ở [red] (planner) — dùng lại cho table.rs
pub(crate) enum FetchError { Kube(kube::Error), TooLarge, Read }
pub(crate) async fn fetch_capped(client: &kube::Client, path: &str, accept: &'static str,
                                 lp: &ListParams, cap: usize) -> Result<Vec<u8>, FetchError>;
pub(crate) fn invalid_discovery_response() -> K8xError;
pub(crate) fn response_too_large(what: &str, cap: usize) -> K8xError;   // hint chứa "MiB"
```

Quy tắc (frozen; test `crates/k8x-kube/tests/discovery.rs`) — tóm tắt, chi tiết ở doc comment module:
- **parse:** mỗi document phải là object `kind == "APIGroupDiscoveryList"`; `kind` khác ⇒ `"aggregated discovery unsupported"` (hint chứa "aggregated discovery"); không phải JSON/sai shape ⇒ `"invalid discovery response"`. Thứ tự: `/api` (group `""`) rồi `/apis`, theo document. `preferred` = version **đầu tiên** của group. Group `""`/DNS-1123 subdomain; version DNS-1035 label; resource DNS-1123 label; kind `[A-Za-z][A-Za-z0-9]*` ≤ 63; scope `Namespaced`/`Cluster`. Mỗi entry bị bỏ (tên/scope/kind sai, thiếu field, trùng `(g,v,r)`, cả group/version sai) đếm 1 vào `skipped`. `singular` sai/thiếu ⇒ kind lowercase. shortNames/categories: bỏ từng mục sai, dedupe, ≤ 16. `verbs`: chỉ `KNOWN_VERBS`, theo thứ tự đó, dedupe. Subresources không bao giờ thành entry. > 5000 entry ⇒ `truncated` (không tính `skipped`). `freshness == "Stale"` ⇒ thêm `"<g>/<v>"` (core `"<v>"`) vào `staleGroupVersions` (≤ 64) nhưng **giữ** resource.
- **discover:** GET `/api` + `/apis` song song qua `fetch_capped(.., ACCEPT_AGGREGATED_DISCOVERY, &ListParams::default(), MAX_DISCOVERY_BYTES)` (query rỗng); `timeout` bao toàn bộ ⇒ `K8s{Unknown,"timeout",hint}`; `FetchError::Kube` ⇒ `map_kube_error(e, "get", "/api"|"/apis", None)`; `TooLarge` ⇒ `response_too_large("discovery document", MAX_DISCOVERY_BYTES)`; `Read` ⇒ `invalid_discovery_response()`; rồi `parse_aggregated(.., Timestamp::now())`.
- **cache:** `get` hit ⇔ cùng id, entry trẻ hơn TTL (`now - at < ttl`), `Weak` trỏ đúng `Arc` truyền vào. `insert`: prune entry chết/hết hạn trước, rồi nếu khoá mới vượt `max_clusters` ⇒ bỏ entry cũ nhất. Thuần — `now` do caller truyền.

### Rust — `crates/k8x-kube/src/table.rs` (mới; stub + doc comment module = hợp đồng chi tiết)

Hằng số (test `frozen_constants`): `TABLE_TIMEOUT = 30 s`, `MAX_TABLE_BYTES = 16 MiB`, `DEFAULT_PAGE_LIMIT = MAX_PAGE_LIMIT = 500`, `MAX_TABLE_COLUMNS = 32`, `MAX_CELL_CHARS = 256`, `MAX_COLUMN_NAME_CHARS = 64`, `MAX_COLUMN_DESCRIPTION_CHARS = 256`, `MAX_ROW_NAME_CHARS = 253`, `MAX_CONTINUE_LEN = 8192`, `CELL_TRUNCATION_MARKER = "…"`, `ACCEPT_TABLE = "application/json;as=Table;v=v1;g=meta.k8s.io"`.

```rust
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, specta::Type)] #[serde(rename_all = "camelCase")]
pub struct TableListRequest { pub cluster_id: String, pub group: String, pub version: String, pub resource: String,
    pub namespace: Option<String>, pub all_namespaces: bool, pub label_selector: Option<String>,
    pub field_selector: Option<String>, pub limit: Option<u32>, pub continue_token: Option<String> }
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TablePlan { pub path: String, pub gvr: String, pub namespaced: bool, pub namespace: Option<String> }
#[derive(.., Serialize, specta::Type)] #[serde(rename_all = "camelCase")]
pub struct TableColumn { pub name: String, #[serde(rename = "type")] pub type_: String, pub format: String,
    pub priority: u32, pub description: String }
pub struct TableRow { pub uid: Option<String>, pub name: String, pub namespace: Option<String>,
    pub resource_version: Option<String>, pub created_at: Option<String>, pub cells: Vec<Option<String>> }
pub struct ResourceTablePage { pub cluster_id: String, pub gvr: String, pub namespaced: bool,
    pub namespace: Option<String>, pub columns: Vec<TableColumn>, pub rows: Vec<TableRow>,
    pub continue_token: Option<String>, pub resource_version: Option<String>,
    pub remaining_item_count: Option<u32>, pub truncated_rows: bool, pub truncated_columns: bool }

pub fn validate_table_request(req: &TableListRequest) -> Result<(), K8xError>;
pub fn plan_table_request(discovery: &ClusterDiscovery, req: &TableListRequest, default_namespace: &str)
    -> Result<TablePlan, K8xError>;
pub fn parse_table(body: &[u8], plan: &TablePlan, cluster_id: &str, max_rows: usize)
    -> Result<ResourceTablePage, K8xError>;
pub fn cell_text(value: &serde_json::Value, max_chars: usize) -> Option<String>;
pub fn sanitize_text(s: &str) -> String;
pub async fn list_table(conn: &ClusterConnection, discovery: &ClusterDiscovery, req: &TableListRequest,
    timeout: Duration) -> Result<ResourceTablePage, K8xError>;
```

`remainingItemCount` là `u32` bão hoà (không cần override specta; > 2^32 vô nghĩa cho UI). Quy tắc (frozen; test `crates/k8x-kube/tests/resource_table.rs`):
- **validate** (thứ tự): `clusterId` → `group` → `version` → `resource` → `allNamespaces`+`namespace` ⇒ lỗi `allNamespaces` → `namespace` (label) → `labelSelector`/`fieldSelector` (`pod_table::validate_selector`) → `limit` 1..=500 → `continueToken` (không rỗng, ≤ 8192 byte, ASCII graphic). `IpcValidation` chứa tên field camelCase; không echo ký tự điều khiển.
- **plan:** GVR phải có trong discovery (khớp đúng) ⇒ else `K8s{NotFound,"resource type not found",hint chứa "refresh"}`; thiếu verb `list` ⇒ `IpcValidation` chứa `list`. Namespaced: `allNamespaces` ⇒ `None`; else `namespace` hoặc default (validate label ⇒ `IpcValidation` chứa `namespace`; chỉ khi thật sự dùng). Cluster-scoped: bỏ qua namespace. Path core `/api/<v>/…`, group `/apis/<g>/<v>/…`, có ns ⇒ `…/namespaces/<ns>/<r>`. `gvr` = `"<g>/<v>/<r>"` / core `"<v>/<r>"`.
- **parse:** `kind == "Table"` else `"invalid table response"` (không chữ nào từ server). Cột ≤ 32 (`truncatedColumns`); `name`/`description` sanitize + cắt như `cell_text`; `type`/`format` chỉ giữ nếu là từ ASCII thường ≤ 32 ký tự; priority âm/thiếu ⇒ 0. Hàng ≤ `max_rows` (`truncatedRows`); `cells` pad `null`/cắt theo số cột; metadata qua **struct hẹp** (uid, name, namespace, resourceVersion, creationTimestamp) — không đọc gì khác; `name` sanitize ≤ 253; `namespace` chỉ khi là label; `uid`/`resourceVersion` chỉ khi ASCII graphic ≤ 64; `createdAt` RFC 3339 khi parse được. `metadata.continue`: thiếu/`""` ⇒ `null`; không hợp lệ (non-graphic, > 8192) ⇒ `null` **và** `truncatedRows = true`. `remainingItemCount` âm ⇒ `null`, lớn ⇒ `u32::MAX`.
- **cell_text:** `null` ⇒ `None`; string ⇒ sanitize; number ⇒ text JSON; bool ⇒ `true`/`false`; array/object ⇒ JSON compact rồi sanitize; > `max_chars` ký tự ⇒ `max_chars − 1` ký tự + `…`.
- **sanitize_text:** `\t \n \r` ⇒ space; C0 khác, DEL, C1, bidi U+202A–202E / U+2066–2069 ⇒ U+FFFD.
- **list_table:** validate → plan (**0 request** khi lỗi) → `fetch_capped(.., ACCEPT_TABLE, ListParams{limit: limit.unwrap_or(500), continue_token, label_selector, field_selector}, MAX_TABLE_BYTES)` → `parse_table(.., max_rows = limit)`; `timeout` bao toàn bộ ⇒ `"timeout"`. Lỗi: 406 ⇒ `K8s{Unknown,"table not supported",hint chứa "kubectl"}`; 410 ⇒ `K8s{Gone, reason của server ("Expired"), hint chứa "reload"}`; 400 ⇒ `pod_table::refine_selector_error(map_kube_error(..))` (hint chứa "selector"); còn lại `map_kube_error(e, "list", <resource>, ns)`; `TooLarge` ⇒ `response_too_large("table page", MAX_TABLE_BYTES)`; `Read` ⇒ `invalid_table_response()`.

### Rust — `crates/k8x-app/src/discovery.rs` (mới; stub đã commit, bindings đã regen)

```rust
pub const MAX_CLUSTER_ID_LEN: usize = 253;
#[tauri::command] #[specta::specta]
pub async fn resource_discover(state: State<'_, AppState>, cluster_id: String, refresh: bool)
    -> Result<ClusterDiscovery, IpcError>;
#[tauri::command] #[specta::specta]
pub async fn resource_list_table(state: State<'_, AppState>, request: TableListRequest)
    -> Result<ResourceTablePage, IpcError>;
```
`AppState.discovery: tokio::sync::Mutex<DiscoveryCache<ClusterConnection>>` (`DISCOVERY_TTL`, `DISCOVERY_CACHE_CLUSTERS`) — đã thêm ở `[red]`. Hành vi (doc comment module — frozen): `clusterId` non-blank ≤ 253 (`Invalid` chứa `clusterId`) → clone `Arc` + nhả lock (`NotFound` "cluster `<id>` is not connected", không auto-connect) → cache `get` (khi `!refresh`) → miss: `discover` **không giữ lock nào**, thành công thì `insert` (cùng `Arc`) → list: `list_table`; "resource type not found" + discovery lấy từ cache ⇒ discover lại 1 lần + retry 1 lần. Không task, không event ⇒ không cần dọn theo window. Lock order: `connections` (nhả) → `discovery` (nhả) — không lồng nhau, không giữ qua await mạng. Không `tracing` tên/selector/token/body.

### TypeScript — `ui/src/lib/api.ts` (khối append cuối file; stub đã commit)

```ts
export type { ApiResourceInfo, ClusterDiscovery, TableColumn };
export type ResourceTablePage = ResourceTablePage_Serialize; export type TableRow = TableRow_Serialize;
export type ListTableArgs = { clusterId; group; version; resource: string; namespace: string | null;
  allNamespaces: boolean; labelSelector: string | null; fieldSelector: string | null;
  limit: number | null; continueToken: string | null };
export async function discoverResources(clusterId: string, refresh = false): Promise<ClusterDiscovery>;
export async function listResourceTable(args: ListTableArgs): Promise<ResourceTablePage>;
```
Tauri: `commands.resourceDiscover(clusterId, refresh)` / `commands.resourceListTable({ ...đúng 10 field })`, `IpcError` reject nguyên dạng (test `api.discovery.tauri.test.ts`). Mock: doc comment (frozen; test `api.discovery.test.ts`) — fixture `ui/src/lib/discovery/fixtures.ts` (**không** ở `mock-data.ts` — CS-08a/CS-17 cũng sửa file đó). Khối import riêng ở đầu đoạn append (không đụng import header — giảm conflict với CS-17/CS-08a).

### TypeScript — `ui/src/lib/discovery/kinds.ts` + `table.ts` (thuần; stub + header = hợp đồng)

- `kinds.ts`: `KIND_SEARCH_LIMIT = 50`; `Gvr`, `KindEntry {key, info, label, builtIn}`, `KindIndex {entries, byKey}`; `gvrKey`, `parseGvrKey`, `isBuiltInGroup`, `buildKindIndex`, `searchKinds(index, query, limit?)`, `resolveResource(index, token)`. Điểm: 0 khớp đúng (plural/singular/kind/shortName/`plural.group`/key) · 1 prefix · 2 group/đoạn group prefix · 3 substring; hoà: built-in trước → kind → group (so chuỗi lowercase bằng `<`, không `localeCompare`; `entries` sắp sẵn lúc build, truy vấn chỉ chia bucket theo điểm). Ngân sách < 50 ms/truy vấn trên 3 000 kind (test).
- `table.ts`: `UI_MAX_TABLE_ROWS = 50 000`, `LARGE_TABLE_THRESHOLD = 2 000` (UXR-10), `NONE_TEXT = "<none>"`; `TableState`; `startTable`, `appendTablePage` (map ô theo **tên cột** của trang đầu, dedupe `rowKey`, cap, trang lệch cluster/gvr/ns ⇒ trả lại chính state), `shouldAutoLoad`, `visibleColumns(columns, wide)`, `showNamespaceColumn`, `rowKey`, `cellText`.

## Bounds & caps (tổng hợp)

| Thứ | Trần | Vượt trần |
|---|---|---|
| Body discovery (mỗi document) | 16 MiB | lỗi `response too large` (JSON cắt không parse được) |
| Resource entries | 5 000 | `truncated: true` |
| shortNames / categories / staleGroupVersions | 16 / 16 / 64 | cắt |
| Body 1 trang Table | 16 MiB | `response too large` |
| Hàng / trang | `limit` (≤ 500, đẩy xuống server **và** áp phía Rust) | `truncatedRows` |
| Cột | 32 | `truncatedColumns` |
| Ô / tên cột / mô tả / tên hàng | 256 / 64 / 256 / 253 ký tự | cắt + `…` |
| `continueToken` | 8 192 byte ASCII graphic | IPC: `Invalid`; từ server: bỏ + `truncatedRows` |
| Selector | 4 096 byte, không control | `Invalid` |
| Timeout | discovery 15 s, trang 30 s | `reason: "timeout"` |
| Cache | 32 cluster, TTL 300 s | prune/evict |
| UI | 50 000 hàng/bảng, tự trang tới 2 000 | `truncated`, "Load more" (13a-2) |

Trần bộ nhớ Rust mỗi request ≈ body ≤ 16 MiB + cây JSON tạm; không request nào giữ lại sau khi trả (trừ cache discovery đã chuẩn hoá).

## Error mapping

| Tình huống | `IpcError` |
|---|---|
| Arg sai (clusterId, group, version, resource, ns, selector, limit, continueToken, allNamespaces+ns) | `invalid` (tên field camelCase) |
| Cluster chưa connect | `notFound` "cluster `<id>` is not connected" |
| GVR không có trong discovery | `k8s {404, "resource type not found", hint "refresh…"}` |
| GVR không có verb `list` | `invalid` (chứa `list`) |
| 401/403 | `k8s {401/403, reason, hint RBAC `list <resource>` …}` (`map_kube_error`) |
| 400 selector | `k8s {0, "BadRequest", hint selector}` |
| 406 | `k8s {0, "table not supported", hint kubectl}` |
| 410 (continue hết hạn) | `k8s {410, "Expired", hint reload}` |
| Server legacy discovery | `k8s {0, "aggregated discovery unsupported", hint}` |
| Body quá trần | `k8s {0, "response too large", hint MiB}` |
| Body hỏng / không phải Table / không phải discovery v2 | `k8s {0, "invalid table response" \| "invalid discovery response", hint tĩnh}` |
| Hết giờ | `k8s {0, "timeout", hint}` |

Không lỗi nào chứa `Status.message`, body, selector hay continue token.

## Threat model (Zone B)

| Nguồn | Tin cậy | Rủi ro | Biện pháp |
|---|---|---|---|
| Arg IPC (`TableListRequest`, `clusterId`, `refresh`) | untrusted | path injection (kube-core **không** encode path), scope sai, DoS bằng trang lớn/nhiều request | validate từng đoạn path (DNS-1123/1035) + GVR phải có trong discovery + verb `list`; scope từ discovery; `limit` ≤ 500; 0 request khi lỗi (test); `NotFound` không auto-connect |
| Discovery document (apiserver + aggregated API + CRD do người có quyền cài) | untrusted, có thể khổng lồ/độc | OOM; tên độc vào path sau này; panic; rò text server | `fetch_capped` 16 MiB; ≤ 5 000 entry; validate tên trước khi lưu; mọi lỗi = reason/hint tĩnh (test marker); không `Client::request` (kube log body) |
| Trang Table (cột printer + ô CRD + metadata) | untrusted | rò annotation/`last-applied`/managedFields (Secret data!), escape/bidi vào DOM, ô khổng lồ, quá nhiều cột | metadata qua struct hẹp (test marker Secret); không fallback JSON thường (406 thay vì full object); sanitize control/bidi + cắt ở Rust; cột ≤ 32; ô ≤ 256; UI render text-only (13a-2, eslint chặn `dangerouslySetInnerHTML`) |
| `continueToken` (server → UI → Rust) | untrusted khi quay về | query/header injection, kích thước | ASCII graphic ≤ 8 KiB cả hai chiều; kube-core url-encode query |
| Body lỗi đọc bởi `handle_api_errors` (kube) | untrusted | đọc không trần + log mức `debug` trong kube | **rủi ro tồn dư** (như CS-17 Q5); timeout bao request; follow-up chung |
| Server treo / chậm | — | lệnh treo, khoá state | timeout 15/30 s; không giữ lock qua await mạng |
| Cache | — | dữ liệu cluster cũ sau reconnect, rò giữa cluster | khoá theo id + `Weak` connection (test); TTL; ≤ 32 cluster |

Read-only (GET list/discovery); không secret/token qua IPC; không ghi kubeconfig (DECISIONS #29); không shell-out; không dependency mới; không task nền.

## Test strategy (đã commit `[red]`)

- Rust (không cần cluster): `crates/k8x-kube/tests/discovery.rs` (20) + `crates/k8x-kube/tests/resource_table.rs` (27), fake apiserver loopback dùng chung `crates/k8x-kube/tests/support/mod.rs` (ghi method + path?query + **Accept**). Gồm marker leak (403/406/410/400/garbage/Secret metadata), 0-request khi arg sai, trần body 16 MiB + 1, timeout 300 ms, trang 500 hàng < 2 s, e2e gate `K8X_E2E` (built-in: deployments `kube-system` có cột `Ready`, nodes cluster-scoped; discovery có core/apps/CRD API) — CRD printer columns phủ bằng fixture, không tạo gì trong cluster.
- UI (vitest): `ui/src/lib/discovery/kinds.test.ts` (17), `table.test.ts` (11), `ui/src/lib/api.discovery.test.ts` (10), `api.discovery.tauri.test.ts` (3).
- `k8x-app` không có test target (tauri#14580) ⇒ thân 2 command kiểm bằng review + EVD (e2e qua app thật).

## Evidence plan (04-evidence.md)

- **EVD-cs-13a-1** (log thật): `just check` + `just ui-check` + `BASE_REF=ai/cc/p1-integration just guard` + `just it "-E 'binary(discovery) | binary(resource_table)'"` trên kind.
- **EVD-cs-13a-2** (log thật, đo): trên kind cài 1 CRD mẫu + 500 object (script/manifest tạm trong `.tmp/`, không commit) gọi `k8x-app` qua devtools: `await window.__TAURI_INTERNALS__.invoke("resource_discover", …)` + `resource_list_table` đo thời gian (mục tiêu trang đầu 500 hàng < 1 s — UXR-28 #5); ghi số resource discovery, `skipped`, thời gian.
- Không ảnh chụp ở 13a-1 (không có UI hiển thị); ảnh/video = 13a-2.

## Bước 2 — hợp đồng tích hợp CS-13a-2 (chưa freeze testid; plan sau khi CS-08a + CS-06b-1 merge)

- `ui/src/components/ResourceTable.tsx` (mới): props `{ activity, discover?, listTable?, viewportHeight? }`; dùng `startTable`/`appendTablePage`/`shouldAutoLoad`/`visibleColumns`/`showNamespaceColumn`/`cellText`; virtualized (seam jsdom như PodsTable); toggle wide; chip namespace; freshness + `r` (UXR-19); "Load more" khi dừng ở 2 000; lỗi theo bảng Error mapping (`resource type not found` ⇒ nút "Refresh resource list" gọi `discoverResources(id, true)`).
- Activity `resources` (`target` = gvr key, `parseGvrKey` để kiểm) nối trong `App.tsx` (khối riêng); lối vào tạm: danh sách kind phẳng (`searchKinds` query rỗng) cho tới CS-16; pin sidebar (UXR-28 #1) = CS-16/CS-07.
- Filter `/` cho mọi kind (UXR-29 #8): dùng lại parser CS-06/06b; `fieldSelector` chỉ với field CRD khai báo `selectableFields` (cần thêm field vào discovery — additive, Q7).

## Câu hỏi mở cho architect (không chặn — mặc định = phương án đã freeze)

1. **Fallback legacy discovery** (UXR-28 #2)? → **Mặc định: không** ở 13a-1; báo `aggregated discovery unsupported` + hint. Làm sau nếu có người dùng cluster < 1.30 (N GET/group, concurrency 4, ≤ 256 group-version, cùng trần body).
2. **Watch CRD để refresh nền** (UXR-28 #2)? → **Mặc định: không**; TTL 300 s + refresh thủ công + tự refresh 1 lần khi "resource type not found". Follow-up: metadata-watch `customresourcedefinitions` per cluster, dọn khi disconnect/window (cùng cơ chế CS-06).
3. **Bảng generic live (watch as Table)?** → **Mặc định: snapshot + trang** (freshness + `r`); live = change riêng (CS-13b) khi có nhu cầu.
4. **Single-flight discovery per cluster?** → **Mặc định: không** (2 lần discovery song song hiếm, có trần); thêm nếu đo thấy trùng nhiều ở 13a-2/CS-16.
5. **Đặt ở `k8x-kube` thay vì `k8x-registry`** (ARCHITECTURE nói registry giữ discovery cache)? → **Mặc định: `k8x-kube`** (không đổi manifest; dùng `ClusterConnection`, `fetch_capped`, mapping lỗi). Dời sang `k8x-registry` khi CS-13 (OpenAPI schema) cần cache chung — refactor riêng.
6. **Ô bảng chỉ là chuỗi** — sort số/ngày ở UI phải parse lại theo `column.type`. → **Mặc định: giữ** (an toàn, wire nhỏ); 13a-2 sort theo `type` (`integer`/`number` parse số, `date` parse RFC 3339, còn lại so chuỗi).
7. **`selectableFields` của CRD** (UXR-29 #8 — field selector cho CRD) không có trong aggregated discovery v2 (`APIResourceDiscovery` không mang) ⇒ cần đọc CRD object. → **Mặc định: 13a-2 coi mọi field selector của CRD là local** (ghi chú trên chip), trừ `metadata.name`/`metadata.namespace` (server hỗ trợ cho mọi kind).
8. **`resourceVersion` của trang** để sau này watch tiếp (Q3) — đã có trong wire; không dùng ở 13a-1.
