# CS-06 — Design: live pods table + filter `/` (lát 1/2, CS-06b tách riêng)

- **Zone:** B (`crates/k8x-core`, `crates/k8x-kube`, `crates/k8x-app/src`, `ui/package.json`, `ui/pnpm-lock.yaml`) + C (`ui/src/**`, docs). **Không Zone A.**
- **Implementer đề xuất:** `claude/sonnet` cho phần Rust (B: watch lifecycle, task/abort, coalescing — nhiều bẫy concurrency) · model rẻ (OpenCode) cho phần `ui/` (C: parser/reducer/component đã có test chi tiết). Một branch, có thể 2 lượt worker tuần tự: Rust trước (bindings ổn định) rồi UI.
- **Phụ thuộc:** CS-03 (watcher), CS-05 (IPC + UI), đã tích hợp trên base của branch.
- **Deps mới (duyệt trước, ngoài danh sách → dừng, hỏi):**
  - npm **`@tanstack/react-virtual` = `3.14.26`** (pin exact, `dependencies`). Lý do: ADR-007 / `docs/agent/02-conventions.md` "Grid = TanStack Table + TanStack Virtual"; ui-shell §5.3 "Virtual scroll (TanStack Virtual)"; UXR-10 cần render 2k–50k row không treo webview. Chỉ headless virtualizer (~15 KB), không runtime dep. **Không** thêm `@tanstack/react-table` (7 cột cố định, bảng tay đủ — thêm khi CS-06b/CS-13a cần sort/resize cột) và **không** TanStack Query (reducer thuần đủ cho 1 view).
  - Crate: **không có**. k8x-kube dùng `kube::Api::list_metadata` + `watcher` (đã có). k8x-app dùng `tokio` `sync`+`time` (đã có) + `tauri::async_runtime::spawn`.

## Context

ADR-003 (watch demand-driven, relist 410, backoff do `kube_runtime` lo), ADR-007 (TanStack Virtual, selector push-down bắt buộc), ui-shell v1.0 §4.2 (state machine), §5.1 (UXR-10 ngưỡng 2000 — §13.10), §5.3 (filter bar), §6.3 (`/`, `Esc`, `r`), §7 (ma trận trạng thái), §9 (untrusted), ipc-contract v1.0 §2 (event kebab-case không dấu `.`), §3 (additive), §6.4 (`watch-batch`), §7.1 (lifecycle), §8 (bảo mật, selector ≤ 4 KB).

## Lệch có chủ đích so với ipc-contract (sửa catalog trong cùng change)

1. **`PodRow` KHÔNG thêm field.** `crates/k8x-core/tests/wire.rs` (CS-05, frozen) dựng `PodRow` bằng struct literal → thêm field sẽ vỡ test frozen. `uid` / `resourceVersion` / `createdAt` nằm trong **envelope delta** `PodUpsert` (đúng phác thảo §5.2 `{op, uid, resourceVersion, row?}`).
2. **Không LIST riêng trước watch (§7.1).** Watcher tự LIST lúc khởi động (`InitApply`); UI nhận snapshot qua `resyncStart … resyncDone` → 1 LIST thay vì 2, và có `uid` để patch. `resource_list_pods` giữ nguyên (CLI/khác), App không gọi nữa.
3. **Op set = `resyncStart | upsert | delete | resyncDone`** (thay `added|modified|deleted`): kube-runtime 5 không có `Update` (CS-03 evidence), còn marker resync là bắt buộc để xoá row biến mất trong lúc relist sau 410.
4. **`resource_watch_pods` nhận 1 struct `WatchPodsRequest`** (thêm `allNamespaces`, `fieldSelector`, `allowLarge`) — chưa ship nên không breaking; struct giúp tiến hoá additive.
5. **Event (không phải Channel)** — đúng §6.4: watch là dữ liệu thưa đã coalesce (≤ 1 batch/50 ms, ≤ 500 delta/batch), không cần credit. Routing: `emit_to(<label window gọi>)` + payload mang `clusterId`/`subscriptionId`, UI bỏ batch không khớp (§8.4).

## Frozen interfaces

### Rust — `crates/k8x-kube/src/pod_table.rs` (mới; stub đã commit)

```rust
pub const DEFAULT_LARGE_LIST_THRESHOLD: u32 = 2000;   // ui-shell §13.10
pub const HARD_MAX_ROWS: u32 = 50_000;                // trần tuyệt đối/subscription (kể cả "Load anyway")
pub const MAX_SELECTOR_LEN: usize = 4096;             // ipc-contract §8.3
pub const MAX_BATCH_DELTAS: usize = 500;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)] #[serde(rename_all = "camelCase")]
pub struct PodUpsert { pub uid: String, pub resource_version: String, pub created_at: Option<String> /* RFC 3339 */, pub row: PodRow }
#[derive(..)] #[serde(rename_all = "camelCase")]
pub struct PodKey { pub uid: String }

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)] #[serde(tag = "op", rename_all = "camelCase")]
pub enum PodDelta { ResyncStart, Upsert(Box<PodUpsert>), Delete(PodKey), ResyncDone }

#[derive(Debug, Clone, PartialEq, Eq)]           // KHÔNG phải wire type
pub enum PodWatchUpdate { Delta(PodDelta), Live, Reconnecting { attempt: u32 }, TooLarge { count: u32, limit: u32 } }

pub struct PodTableSync { .. }
impl PodTableSync {
    pub fn new(max_rows: u32) -> Self;
    pub fn on_event(&mut self, ev: &watcher::Event<Pod>, now: Timestamp) -> Vec<PodWatchUpdate>;
    pub fn on_transient_error(&mut self) -> Vec<PodWatchUpdate>;
    pub fn is_stopped(&self) -> bool;
}
pub struct DeltaCoalescer { .. }
impl DeltaCoalescer { pub fn new(max_batch: usize) -> Self; pub fn push(&mut self, d: PodDelta); pub fn is_empty(&self) -> bool; pub fn drain_batch(&mut self) -> Vec<PodDelta>; }

#[derive(Debug, Clone, Copy, PartialEq, Eq)] pub struct ListProbe { pub returned: u32, pub remaining: Option<u64>, pub has_continue: bool }
#[derive(Debug, Clone, Copy, PartialEq, Eq)] pub enum SizeGate { Within, TooLarge { count: u32 }, Undetermined }
pub fn size_gate(probe: &ListProbe, threshold: u32) -> SizeGate;
pub fn validate_selector(field: &str, value: &str) -> Result<(), K8xError>;
pub fn refine_selector_error(err: K8xError) -> K8xError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)] pub struct PodWatchOptions { pub threshold: u32, pub allow_large: bool } // Default = {2000, false}
pub async fn watch_pod_table(conn: &ClusterConnection, req: &ListRequest, opts: PodWatchOptions,
                             out: tokio::sync::mpsc::Sender<PodWatchUpdate>) -> Result<(), K8xError>;
```

**`PodTableSync` semantics** (test: `crates/k8x-kube/tests/pod_table.rs`):
- `Init` → `[Delta(ResyncStart)]`; `InitApply(p)` → `[Delta(Upsert)]` (đếm vào tập resync); `InitDone` → `[Delta(ResyncDone), Live]` (tập resync thành tập live).
- `Apply(p)` → `[Delta(Upsert)]`; `Delete(p)` → `[Delta(Delete{uid})]`; nếu tín hiệu trước đó là `Reconnecting` thì chèn `Live` lên đầu (rồi reset bộ đếm). `Init`/`InitApply` không phát `Live` (đợi `InitDone`).
- `on_transient_error` → `[Reconnecting{attempt}]`, attempt = số lỗi liên tiếp (1, 2, …).
- Số uid khác nhau (tập live hoặc tập resync) > `max_rows` → `[TooLarge{count, limit: max_rows}]`, sau đó **stopped**: mọi lời gọi trả `[]`.
- Pod không có `metadata.uid` → `[]`. Row = `resources::pod_row(p, now)` (DTO an toàn, không label/annotation/env); `created_at` = `metadata.creationTimestamp` RFC 3339.

**`DeltaCoalescer`**: giữa 2 marker, delta cùng `uid` thay thế bản trước **tại vị trí xuất hiện đầu** (giá trị cuối; `upsert`→`delete` = `delete`); marker không bao giờ gộp/đổi chỗ, delta không vượt marker; `drain_batch` ≤ `max_batch`, giữ thứ tự hàng đợi. Bộ nhớ chờ bị chặn bởi số uid (≤ `HARD_MAX_ROWS`) + marker.

**`size_gate`** (UXR-10): `remaining` có → tổng = `returned + remaining` (bão hoà u32) → `TooLarge{tổng}` nếu > threshold, ngược lại `Within`; không có `remaining` (apiserver bỏ `remainingItemCount` khi có selector) → `returned > threshold` ⇒ `TooLarge{returned}`; `has_continue && returned ≤ threshold` ⇒ `Undetermined` (probe lại `limit = threshold + 1`); còn lại `Within`. Bằng threshold = `Within`.

**`watch_pod_table`** (test e2e: `tests/pod_table_watch.rs`):
1. `effective_ns` như `list_pod_rows`; `validate_namespace(ns)` (chặn path injection — CS-05 security fix), `validate_selector("label_selector"|"field_selector", …)` → `Err(IpcValidation)` **trước mọi request**.
2. Nếu `!allow_large`: `Api::list_metadata(limit=1)` → `size_gate`; `Undetermined` → `list_metadata(limit=threshold+1)` → `size_gate`. `TooLarge{count}` → gửi `PodWatchUpdate::TooLarge{count, limit: threshold}`, trả `Ok(())` (không watch). Lỗi probe đi qua cùng đường lỗi fatal/`refine_selector_error`.
3. `watcher(api, Config{label_selector, field_selector, ..}).default_backoff()`; event → `PodTableSync::new(HARD_MAX_ROWS)` → `out.send().await` (bounded; receiver đóng → `Ok(())` ngay — dùng `tokio::select!` với `out.closed()` như CS-03). `TooLarge` từ hard cap → gửi rồi `Ok(())`.
4. Lỗi: tái dùng phân loại CS-03 (`watch::fatal_watch_error` — đổi visibility sang `pub(crate)`; 400/401/403/404/422 + `kube::Error::Auth` = fatal) → `Err(refine_selector_error(mapped))`; còn lại → `on_transient_error()` → gửi `Reconnecting`.
5. `refine_selector_error`: `K8s{reason == "BadRequest"}` → giữ `code`/`reason`, thay `hint` bằng câu có chữ "selector", vd: `"the API server rejected the label/field selector — check the syntax (same as kubectl -l / --field-selector) and retry"`. Không bao giờ chèn `Status.message`/body (map_kube_error đã bỏ; giữ nguyên bất biến).

### Rust — `crates/k8x-core/src/subscription.rs` (mới; stub đã commit)

```rust
pub struct SubscriptionRegistry<H> { .. }
impl<H> SubscriptionRegistry<H> {
    pub fn new(per_cluster_cap: usize) -> Self;
    pub fn insert(&mut self, cluster_id: &str, handle: H) -> Result<String, K8xError>; // cap → IpcValidation (nêu cluster + cap)
    pub fn remove(&mut self, subscription_id: &str) -> Option<H>;                       // idempotent
    pub fn remove_by_cluster(&mut self, cluster_id: &str) -> Vec<H>;
    pub fn cluster_of(&self, subscription_id: &str) -> Option<&str>;
    pub fn len(&self) -> usize; pub fn is_empty(&self) -> bool;
}
```
Id: chuỗi opaque, duy nhất suốt đời registry (bộ đếm tăng dần, vd `w-1`, `w-2`; **không tái dùng** → unwatch trễ không bao giờ trúng subscription mới). Cap per cluster ở app = **8**.

### Rust — `crates/k8x-app/src/{watch.rs, commands.rs, state.rs, lib.rs}`

```rust
// watch.rs (mới; types đã commit)
pub const PODS_GVR: &str = "v1/pods";
pub const WATCH_BATCH_EVENT: &str = <WatchBatch as Event>::NAME;   // == "watch-batch"
#[derive(Deserialize, Type)] #[serde(rename_all = "camelCase")]
pub struct WatchPodsRequest { cluster_id: String, namespace: Option<String>, all_namespaces: bool,
                              label_selector: Option<String>, field_selector: Option<String>, allow_large: bool }
#[derive(Serialize, Type)] #[serde(rename_all = "camelCase")] pub struct WatchHandle { subscription_id: String }
#[derive(Serialize, Type)] #[serde(tag = "state", rename_all = "camelCase")]
pub enum WatchStatus { Syncing, Live, Reconnecting { attempt: u32 }, TooLarge { count: u32, limit: u32 }, Failed { error: IpcError }, Stopped }
#[derive(Serialize, Type, Event)] #[serde(rename_all = "camelCase")]
pub struct WatchBatch { cluster_id: String, subscription_id: String, gvr: String, seq: u32, deltas: Vec<PodDelta>, status: Option<WatchStatus> }

// commands.rs (stub đã commit) — tên = contract (C2)
#[tauri::command] #[specta::specta]
pub async fn resource_watch_pods(window: tauri::WebviewWindow, state: tauri::State<'_, AppState>,
                                 request: WatchPodsRequest) -> Result<WatchHandle, IpcError>;
#[tauri::command] #[specta::specta]
pub async fn resource_unwatch(state: tauri::State<'_, AppState>, subscription_id: String) -> Result<(), IpcError>;

// state.rs — thêm (implementer):
pub watches: tokio::sync::Mutex<k8x_core::SubscriptionRegistry<tauri::async_runtime::JoinHandle<()>>>,  // cap 8/cluster
```
TS sinh ra: `commands.resourceWatchPods(request: WatchPodsRequest)`, `commands.resourceUnwatch(subscriptionId)`, `events.watchBatch` (`"watch-batch"`).

**Command rules:**
- `resource_watch_pods`: validate tại biên **trước khi** lock/spawn: `cluster_id` (`validate_arg`, ≤ 253), `namespace` → `resources::validate_namespace`, `namespace.is_some() && all_namespaces` → `Invalid`, selectors → `pod_table::validate_selector` (map `IpcError::from`). Cluster chưa connect → `NotFound` (không auto-connect). Clone `Arc<ClusterConnection>`, nhả lock; `registry.insert` (cap → `Invalid`); spawn pump; trả `{subscriptionId}`.
- **Pump** (task spawn): `mpsc::channel(256)` ← `watch_pod_table(conn, req, opts{threshold: DEFAULT, allow_large}, tx)`; `DeltaCoalescer::new(MAX_BATCH_DELTAS)`; `tokio::time::interval(50ms)` (MissedTickBehavior::Delay); mỗi tick có delta hoặc status đổi → `WatchBatch{seq += 1, ..}.emit_to(app, window_label)`. Batch đầu tiên mang `status: syncing` (có thể rỗng delta). `Live`/`Reconnecting`/`TooLarge` → `status` tương ứng (flush delta đang chờ trước). `watch_pod_table` trả `Err(e)` → flush rồi batch `status: failed{error: IpcError::from(e)}`; trả `Ok` sau `TooLarge` → kết thúc. Kết thúc pump → tự `registry.remove(id)`. Lỗi `emit` (window đã đóng) → dừng pump + remove. Không log payload.
- `resource_unwatch`: `validate_arg(subscription_id, ≤ 64)`; `remove` → `abort()` handle; id lạ → `Ok(())` (idempotent). Không phát batch nào sau khi trả về ngoại trừ tối đa 1 batch đã nằm trong hàng event (UI bỏ qua id lạ).
- `cluster_disconnect` (sửa thân hàm, chữ ký giữ nguyên): `remove_by_cluster(id)` → abort tất cả.
- Không đổi `resource_list_pods`.

### TypeScript — `ui/` (stub + test đã commit)

```ts
// lib/api.ts — adapter DUY NHẤT chạm Tauri (DECISIONS #14)
export type WatchBatch = WatchBatch_Serialize; export type PodDelta = PodDelta_Serialize; export type { WatchStatus };
export type WatchPodsArgs = { clusterId: string; namespace?: string; allNamespaces: boolean; labelSelector?: string; fieldSelector?: string; allowLarge: boolean };
export type WatchSubscription = { subscriptionId: string; unwatch: () => Promise<void> };
export function watchPods(args: WatchPodsArgs, onBatch: (b: WatchBatch) => void): Promise<WatchSubscription>;

// lib/filter/regex.ts
export const MAX_REGEX_LENGTH = 256;
export type RegexResult = { ok: true; re: RegExp } | { ok: false; message: string };
export function compileSafeRegex(source: string): RegexResult;

// lib/filter/parse.ts
export type FilterTerm = { kind: "text"; value: string; negate: boolean } | { kind: "regex"; source: string; negate: boolean };
export type FilterScope = { kind: "namespace"; namespace: string } | { kind: "all" };
export type FilterAst = { scope: FilterScope | null; labelSelector: string | null; fieldSelector: string | null; terms: FilterTerm[] };
export type FilterError = { message: string; start: number; end: number };
export type ParseResult = { ok: true; ast: FilterAst } | { ok: false; error: FilterError };
export type FilterChip = { key: string; label: string; source: "server" | "local" };
export const MAX_SELECTOR_LENGTH = 4096; export const EMPTY_FILTER: FilterAst;
export function parseFilter(input: string): ParseResult;
export function filterChips(ast: FilterAst): FilterChip[];
export function hasServerPart(ast: FilterAst): boolean;

// lib/filter/apply.ts
export function applyLocalFilter(rows: PodRow[], terms: FilterTerm[]): PodRow[];

// lib/liveStore.ts
export type PodEntry = { uid: string; resourceVersion: string; createdAt: string | null; row: PodRow; receivedAt: number };
export type LiveStatus = WatchStatus | { state: "idle" };
export type LiveState = { clusterId; subscriptionId; rows: ReadonlyMap<string, PodEntry>; staging: ReadonlyMap<string, PodEntry> | null;
                          synced: boolean; status: LiveStatus; lastSeq: number; lastUpdate: number | null };
export function initialLiveState(): LiveState;
export function subscribe(s: LiveState, clusterId: string, subscriptionId: string): LiveState;
export function applyBatch(s: LiveState, b: WatchBatch, now: number): LiveState;
export function rowsOf(s: LiveState): PodEntry[];
export function liveAgeSecs(e: PodEntry, now: number): number | null;

// components/FilterBar.tsx
export type FilterBarProps = { appliedText: string; onApply: (ast: FilterAst, text: string) => void; onClear: () => void; serverError?: string | null; inputRef?: Ref<HTMLInputElement> };
// components/PodsTable.tsx — props additive: showNamespace?: boolean; density?: "compact" | "comfortable"; viewportHeight?: number (default 600)
```

#### Filter grammar (CS-06 — frozen; chung ý đồ với palette `:` CS-16, UXR-15)

```
input  := token*                      tách theo khoảng trắng; '…' / "…" bọc 1 token (bỏ dấu nháy)
token  := flag | term
flag   := (-l|--selector) SEL | (-l|--selector)=SEL             server
        | --field-selector FSEL | --field-selector=FSEL          server
        | (-n|--namespace) NS | (-n|--namespace)=NS              server (scope)
        | -A | --all-namespaces                                  server (scope)
SEL    := token kế tiếp, rồi nuốt tiếp token khi: ngoặc chưa cân bằng HOẶC token vừa nuốt là `in`/`notin` HOẶC token kế là `in`/`notin`; nối bằng 1 khoảng trắng
          (`-l env in (prod, stg)` → "env in (prod, stg)"; `-l env in (prod` hết token mà chưa cân bằng → lỗi ngoặc)
term   := ['!'] ( '/' REGEX '/' | TEXT )                         local
```
- `-l`/`--field-selector` lặp → nối `,` (AND). `-n` lặp, hoặc `-n` + `-A` → lỗi. `!` ngay sau `-l` là phần của selector (label không tồn tại), không phải đảo text.
- Kiểm tra cú pháp nhẹ phía client (server vẫn là trọng tài): label requirement ∈ `key`, `!key`, `key(=|==|!=)value`, `key (in|notin) (v1,…)`; key `[prefix/]name` theo quy tắc label K8s; value rỗng cho `=` được phép; requirement rỗng (`a=b,,c=d`) lỗi. Field: `path(=|==|!=)value`, path `[A-Za-z][A-Za-z0-9.]*`. NS: RFC 1123 label (giống Rust). Selector > 4096 ký tự → lỗi nêu "4096".
- Flag khác (`-o`, `-L`, `-w`, `--sort-by`, `--show-labels`, `-x`…) → lỗi "unsupported flag `<flag>`" + gợi ý (CS-06b). Text không bao giờ được thực thi/gửi shell.
- Lỗi mang `[start,end)` offset; FilterBar hiển thị `col <start+1>`.
- `filterChips`: thứ tự scope → `-l` → `--field-selector` → terms (theo input); nhãn kubectl (`-n web`, `-A`, `-l app=web`, `--field-selector …`, `api`, `!api`, `/re/`, `!/re/`).
- `applyLocalFilter`: AND các term; khớp nếu **bất kỳ cột hiển thị** khớp (status, name, namespace, ready, restarts, node, ip, age theo `formatAge`); text = substring không phân biệt hoa thường; regex qua `compileSafeRegex` (cờ `i`), compile 1 lần/lần gọi; regex không an toàn → không row nào khớp, không throw.

#### `compileSafeRegex` (ReDoS)
Độ dài ≤ 256; từ chối: group chứa lượng từ không chặn (`+`, `*`, `{n,}`) mà bản thân group lại có lượng từ không chặn (`(a+)+`, `(a*)*`, `(\w+\s?)+`, `([a-z]+){2,}`); group có `|` theo sau lượng từ không chặn (`(a|aa)+`, `(x|y)*`); backreference `\1`–`\9`; lỗi cú pháp (`new RegExp` trong try/catch). Không cờ `g`/`y`. Thêm phòng thủ chiều sâu: chuỗi đầu vào đã bị chặn (tên ≤ 253, cột ngắn).

#### UI live store / App wiring
- `liveStore` theo doc comment trong `lib/liveStore.ts` (resubscribe cùng cluster **giữ** row cũ tới `resyncDone` mới; khác cluster → xoá; `subscribe` reset `lastSeq=0`, `status=syncing`; bỏ batch sai `clusterId`/`subscriptionId`/`seq` cũ; `rowsOf` sắp (namespace, name)).
- App: sau `connect` → `watchPods({clusterId, namespace: defaultNamespace, allNamespaces:false, allowLarge:false})` (không gửi selector rỗng). **Bỏ poll 30 s.** Áp filter: **tham số server (scope, `-l`, `--field-selector`) khác subscription hiện tại** → `unwatch` cũ + `watchPods` mới với `-n`/`-A`/`-l`/`--field-selector` (scope `-n x` thay namespace pin cho view này; `-A` → `namespace` bỏ trống); chỉ local → không resubscribe. `Esc` → clear; nếu trước đó có server part → resubscribe không selector. Refresh (`refresh-pods`) và phím `r` trên `pods-view` → resubscribe cùng args. `/` trên `pods-view` (tabIndex=0) → focus `filter-input`. **Phím `/` và `r` chỉ xử lý khi `event.target` là chính `pods-view` (when-clause `tableFocus`, ui-shell §6.3) — không bao giờ khi đang gõ trong input** (gõ "redis" không được refresh). Đổi context/unmount → `unwatch`.
- Trạng thái (ui-shell §7): `syncing` lần đầu → skeleton (`pods-skeleton`); `live` → `live-status` "Live · updated Xs ago" (tick 1 s, tuổi pod tính bằng `liveAgeSecs`); `reconnecting` → giữ row + `stale-label` "stale since <hh:mm:ss>" + `live-status` "Reconnecting… (retry N)" + **banner** `Reconnecting… (retry N)`; `tooLarge` → `large-list-warning` (nêu `count` và `limit`, gợi ý `-n`/`-l`/`--field-selector`) + nút `load-anyway` (resubscribe `allowLarge: true`); `failed` khi filter có server part → `filter-server-error` (hint đã làm sạch) + giữ row (stale); `failed` khi không có server part → `error-state` hiện có (wording CS-05, nguyên văn hint) — 401/`auth` → banner Disconnected như CS-05; `stopped` → không làm gì (thường do chính UI unwatch).
- `-A` → `PodsTable showNamespace`. Density toggle `density-toggle` (state React, **không persist** — CS-05 design-review OQ-2; persist ở CS-07).
- Render untrusted = text (ui-shell §9); không `dangerouslySetInnerHTML`.

#### PodsTable
Virtualizer `useVirtualizer({ count, getScrollElement, estimateSize: density==="compact" ? 30 : 38, overscan: 10, initialRect: { width: 1024, height: viewportHeight } })`; scroll container `pods-scroll` cao `viewportHeight`/flex; `<table data-testid="pods-table" aria-rowcount={pods.length + 1} data-density={density}>` với spacer row trên/dưới; row giữ `data-testid="pod-row-<name>"`, class `err`, chip trạng thái màu+icon+chữ (CS-05 test giữ xanh). `showNamespace` → cột `Namespace` sau `Name`.

**jsdom seam (bắt buộc — đã kiểm chứng trên `@tanstack/virtual-core@3.19.11`, dep của react-virtual 3.14.26):** `observeElementRect` mặc định gọi `getRect(element)` ngay khi mount và **ghi đè `initialRect`**; jsdom không layout → `{0,0}` → virtualizer render **0 row** → vỡ cả test CS-05 (`PodsTable.test.tsx`, `App.test.tsx`) lẫn CS-06. Bắt buộc bọc hàm của thư viện:

```ts
import { observeElementRect, useVirtualizer } from "@tanstack/react-virtual";
useVirtualizer({
  /* … */
  initialRect: { width: 1024, height: viewportHeight },
  observeElementRect: (instance, cb) =>
    observeElementRect(instance, (rect) =>
      cb(rect.height > 0 ? rect : { width: rect.width || 1024, height: viewportHeight })),
});
```
(Hành vi thật trong webview không đổi: rect > 0 luôn được dùng; ResizeObserver vẫn do thư viện quản lý.)

#### Test ids (frozen cho test + ui-ux.md)
`pods-view`, `pods-table`, `pods-scroll`, `pod-row-<name>`, `pods-skeleton`, `pods-empty`, `filter-input`, `filter-error`, `filter-chip`, `filter-server-error`, `live-status`, `stale-label`, `large-list-warning`, `load-anyway`, `density-toggle`, `refresh-pods`, `error-state`, `banner-pill`.

## Mini threat model (Zone B)

| Nguồn | Tin cậy | Giảm thiểu |
|---|---|---|
| IPC args (`WatchPodsRequest`, `subscription_id`) | untrusted (webview) | validate tại command **và** lại trong `watch_pod_table`: namespace RFC 1123 (chặn path injection kube-core không encode), selector ≤ 4 KB + không ký tự điều khiển + không rỗng, `namespace`+`allNamespaces` mâu thuẫn → `invalid`; cluster phải đã connect (không auto-connect); id subscription ≤ 64. |
| Flood watch event (cluster lớn/churn) | DoS bộ nhớ/CPU webview | size gate 2000 mặc định (UXR-10) + hard cap 50k/subscription; mpsc bounded 256 (`send().await` backpressure tới watcher); coalesce theo uid 50 ms, ≤ 500 delta/batch; cap 8 subscription/cluster; virtualized DOM. |
| Rò rỉ subscription | tài nguyên | unwatch idempotent, `cluster_disconnect` abort theo cluster, pump tự remove khi kết thúc / emit lỗi (window đóng); id không tái dùng. |
| Dữ liệu cluster trong row | untrusted | chỉ `PodRow` DTO + uid/rv/createdAt — không label/annotation/env/spec (test marker `SECRET-*`); render text-only. |
| Lỗi apiserver | có thể chứa body | `map_kube_error` không lấy `Status.message`; `refine_selector_error` chỉ thay hint bằng câu tĩnh; e2e test kiểm tra không echo selector/body. |
| Regex người dùng | ReDoS | `compileSafeRegex` (cap 256, từ chối nested/alternation-quantifier/backref, try/catch) + input cột ngắn. |
| Event routing đa window | nhầm cluster | `emit_to(label)` + `clusterId`/`subscriptionId` trong payload, reducer bỏ batch lệch — **không phải** ranh giới bảo mật (ipc-contract §8.4). |
| Capability/kubeconfig | Zone A | không capability mới — **đã kiểm chứng** `crates/k8x-app/gen/schemas/desktop-schema.json`: `core:default` ⊃ `core:event:default` = `allow-listen`, `allow-unlisten`, `allow-emit`, `allow-emit-to`; không ghi kubeconfig (DECISIONS #29), không đọc `~/.kube` ngoài cơ chế CS-01 đã có. |

## Acceptance tests (đã commit, đỏ — xem tasks.md cho danh sách và trạng thái)

- Rust thuần: `crates/k8x-kube/tests/pod_table.rs`, `crates/k8x-core/tests/subscriptions.rs`, `crates/k8x-core/tests/wire_watch.rs` (contract shape — xanh ngay với stub vì type là interface).
- Rust e2e (kind, `K8X_E2E`): `crates/k8x-kube/tests/pod_table_watch.rs` — đỏ chỉ dưới `just it pod_table_watch`.
- UI (vitest): `lib/filter/{regex,parse,apply}.test.ts`, `lib/liveStore.test.ts`, `lib/api.watch.test.ts`, `components/FilterBar.test.tsx`, `components/PodsTable.live.test.tsx`, `App.live.test.tsx`.

### Superseded tests
`ui/src/App.test.tsx` (CS-05): view pods giờ tải qua `watchPods`, nên planner thêm `watchPods` vào `vi.mock` lỗi (cùng flag, cùng IpcError 403); **assertion không đổi**. Implementer không sửa thêm.

## Evidence plan (docs/agent/04-evidence.md)

- **EVD-cs-06-1** — video ≤ 90 s app Tauri thật trên kind: connect → bảng live → terminal khác `kubectl run`/`delete pod`/`scale` → row xuất hiện/đổi trạng thái/biến mất không reload; "Live · updated Xs ago" chạy.
- **EVD-cs-06-2** — video ≤ 60 s filter: `/` → `nginx`, `!/^coredns/` (chip `local`), `-l app=web` + `--field-selector status.phase=Running` (chip `server`, resubscribe), lỗi cú pháp `-l env in (prod` hiện dưới input bảng giữ nguyên, `Esc` xoá.
- **EVD-cs-06-3** — screenshot `-A` với ngưỡng (fixture: seed > 2000 pod hoặc tạm chạy với threshold nhỏ qua build dev **không commit**) → cảnh báo + "Load anyway"; screenshot bảng 5000 row cuộn mượt (mock mode, DOM row < 100 — DevTools).
- **EVD-cs-06-4** — screenshot trạng thái Reconnecting (stop apiserver kind container ~20 s) → banner vàng `Reconnecting… (retry N)` + `stale since`, rồi tự về Live.
- **EVD-cs-06-5** — `just check` + `just ui-check` + `just it pod_table_watch` + `just guard` xanh (log).
- Capture: manual trên kind fixture (`just kind-up`); mock mode cho EVD-3 phần virtualization.

## Open questions (không chặn implement; mặc định đã chọn trong ngoặc)

1. Ngưỡng UXR-10 áp cho **mọi scope** hay chỉ `-A`? (Mặc định: mọi scope — 1 namespace > 2000 pod cũng là cluster lớn; rẻ, an toàn.)
2. `resource_watch_pods` vs generic `resource_watch{gvr}` — giữ riêng pods theo ipc-contract §11.6; generic ở CS-13a.
3. Setting `resources.largeListThreshold` (ui-shell §13.10) chưa có hệ settings (CS-07) → hằng số 2000; CS-07 nối setting.
