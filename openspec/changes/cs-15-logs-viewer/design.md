# CS-15 — Design: UI logs viewer (Channel + credit, activity `logs`)

- **Zone:** **B** (`crates/k8x-core/src/{credit,subscription}.rs`, `crates/k8x-kube/src/log_stream.rs`, `crates/k8x-app/src/{logs,state,lib,commands}.rs`) + **C** (`ui/**`, docs). **Không Zone A.**
- **Implementer:** **OpenCode** (B + C, theo layer ở tasks.md). Escalate Claude nếu 2 lần CI đỏ hoặc cần Zone A. `security-reviewer` bắt buộc trước merge.
- **Base:** `ai/cc/p1-integration` @ `d6e4169` (CS-01..06, CS-18a, CS-18b). **Deps mới: không.**
- **Gate (DECISIONS #28):** chạm `ui/` ⇒ `feature.md` + `ui-ux.md` + `design-review.md` `VERDICT: APPROVED` trước khi code. Testid/label/copy đã pin trong test = frozen; ui-ux chỉ tinh chỉnh phần chưa pin.

## Sự thật đã kiểm (planner, mã nguồn thật)

1. **Không cần capability (Zone A):** dữ liệu Channel lớn được webview kéo qua `plugin:__TAURI_CHANNEL__|fetch`; `tauri-2.12.5/src/webview/mod.rs` miễn ACL riêng cho lệnh này (`request.cmd != FETCH_CHANNEL_DATA_COMMAND`). Hàng đợi dữ liệu channel **scoped theo webview sở hữu** (`ChannelDataIpcQueue`, test `queue_entries_are_scoped_to_the_owning_webview`) ⇒ giao theo window bằng cấu tạo — đóng luôn CS-18b **LOW-3** cho logs (không listener toàn cục).
2. **tauri-specta rc.26** sinh `logsStart(request: LogsStartRequest_Deserialize, onEvent: Channel<LogEvent_Deserialize>)` và `import { invoke, Channel } from "@tauri-apps/api/core"` trong `bindings.ts` (đã regen trong commit `[red]`). Bản `_Deserialize` của `LogLine` có `ts?:` (optional) — wire thật do Rust serialize luôn có `ts` (null) ⇒ adapter khai báo `Channel<LogEvent_Deserialize>` và chuyển cho consumer kiểu `LogEvent` (= `_Serialize`).
3. `stream_logs` (CS-04) nhận `on_line: FnMut(&str)` **đồng bộ** ⇒ không thể chờ credit; CS-15 thêm sink async `mpsc` ở module mới, **không** sửa chữ ký/hành vi CS-04 (test trong `logs.rs` là READ-ONLY).
4. `Channel::send` tới webview đã reload **không lỗi** (giống `emit_to`) ⇒ bắt buộc dọn theo label ở `on_page_load(Started)` + `WindowEvent::Destroyed` như `stop_window_watches`.
5. `PodRow` không có container ⇒ picker cần 1 command đọc pod (`resource_pod_containers`).

## Lệch có chủ đích (so với ipc-contract §6.3/§7.2, ui-shell §4.2/§13.3)

1. **Tên command logs-scoped** `logs_start` / `logs_ack` / `logs_stop` (không `session_ack`/`session_stop` generic) và trả `LogsHandle { sessionId }` (không `SessionInfo`). Lý do: session logs ở CS-15 **không attach/detach/input** (W5 chưa ship); đóng băng `session_*` generic bây giờ sẽ khoá ngữ nghĩa của exec (single-writer, take-control) trước CS-10. CS-10 có thể thêm `session_*` và giữ `logs_*` làm wrapper. → Q1.
2. **Không tự reconnect** stream logs (ui-shell §4.2 nói "log tự reconnect backoff"): đứt giữa chừng → `status failed` + nút **Restart** (khởi động lại cùng tuỳ chọn, buffer mới). Reconnect không trùng dòng cần `sinceTime` (chưa có trong `LogRequest` frozen CS-04). → Q2.
3. **Không ring/replay phía Rust** (ipc-contract §7.2: "drop-oldest theo `logs.bufferLines`… ring 4MB replay khi re-attach"): CS-15 không re-attach ⇒ Rust **không drop, không buffer** — hết credit thì **dừng đọc** (backpressure tới apiserver). Ring 50k dòng nằm ở UI (`LogBuffer`, drop-oldest, đếm `dropped` hiển thị — không cắt âm thầm).
4. **Timestamps luôn được yêu cầu** từ apiserver, Rust tách vào `LogLine.ts`; toggle "Show timestamps" chỉ là hiển thị (không restart stream). Đồng thời cho phép "Showing N lines **from T**".
5. **Container bắt buộc** trong `logs_start` (UI chọn qua `resource_pod_containers`: annotation `kubectl.kubernetes.io/default-container` → container main đầu tiên) ⇒ không bao giờ gặp lỗi 400 multi-container.
6. **Follow/pause là của view:** UI luôn gửi `follow: true`; pause = ngừng auto-scroll, dòng mới vẫn vào ring + chỉ báo "N new lines". "Load older" = **restart với tail ×4** (tối đa 50 000), không prepend tăng dần.
7. **ANSI bị strip** (không render màu) — ui-shell §9.3; render màu an toàn = sau (Q4). Search = highlight + next/prev, **không** chế độ "chỉ hiện dòng khớp" (Q3).
8. **W5 không ship (ui-shell §13.3 fallback):** đóng tab logs có stream sống ⇒ **confirm "Stop and close"** (CS-15 ship confirm, thay cho việc CS-18a từ chối đóng — B95). Tab bị ẩn (đổi tab/zone, Move-to, đổi context window) **vẫn stream**: session sống trong store UI theo activity id (`LogSessions`), không trong component. Reload window = mọi session của window bị dừng phía Rust.
9. `api.ts` import `Channel` từ `@tauri-apps/api/core` — header cũ ghi "never raw `@tauri-apps/api`"; DECISIONS #14 vẫn giữ (api.ts vẫn là module duy nhất chạm Tauri ngoài `bindings.ts` sinh tự động). Implementer sửa header cho khớp.
10. **Lối vào = nút "Logs" cuối mỗi hàng pods** (chỉ khi App truyền `onOpenLogs`), không phải phím `l`: CS-08 sở hữu chọn hàng + phím 1 chữ (UXR-5). Nút không thêm selection, không bắt phím, không đổi cột frozen khi prop vắng (test CS-05/06 nguyên vẹn). CS-08 sẽ bind `l` (`resource.logs`) vào **cùng** callback `openLogs(pod)`.
11. **Vòng đời session gắn window/tab** — lệch `docs/agent/02-conventions.md` dòng "sessions … owned by Rust `SessionManager` — never tie session lifetime to a window/tab/webview": theo fallback ui-shell §13.3 (W5 không ship trước W7), session logs CS-15 dừng khi đóng tab (có confirm) và khi window reload/destroy (như watch CS-06 MEDIUM-1). Không có `SessionManager` ở CS-15. `docs/agent/**` là Zone A ⇒ không sửa ở đây — follow-up cho architect (Q7).

## Frozen interfaces

### Rust — `crates/k8x-core/src/credit.rs` (mới; stub đã commit)

```rust
pub struct CreditWindow { /* window, sent, acked: u64 */ }
impl CreditWindow {
    pub fn new(window: u64) -> Self;      // 0 → 1
    pub fn window(&self) -> u64;
    pub fn outstanding(&self) -> u64;     // sent - acked
    pub fn can_send(&self) -> bool;       // outstanding < window (1 batch may overshoot)
    pub fn record_sent(&mut self, bytes: u64);   // saturating
    pub fn ack(&mut self, bytes: u64) -> u64;    // applies min(bytes, outstanding) — untrusted input
}
```
Re-export `k8x_core::CreditWindow`.

### Rust — `crates/k8x-core/src/subscription.rs` (additive; stub đã commit)

```rust
impl<H> SubscriptionRegistry<H> {
    pub fn with_prefix(per_cluster_cap: usize, prefix: &'static str) -> Self;  // ids `<prefix><n>`
    pub fn count_where(&self, pred: impl Fn(&H) -> bool) -> usize;
}
```
`new(cap)` giữ `w-<n>` (CS-06 frozen). Mọi method cũ không đổi.

### Rust — `crates/k8x-kube/src/log_stream.rs` (mới; stub đã commit — đọc doc comment trong file)

```rust
pub const IPC_MAX_LINE_BYTES: usize = 16 * 1024;
pub const MAX_CONTAINERS: usize = 64;
pub const CONTAINERS_TIMEOUT: Duration = Duration::from_secs(10);
pub const DEFAULT_CONTAINER_ANNOTATION: &str = "kubectl.kubernetes.io/default-container";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)] #[serde(rename_all = "camelCase")]
pub struct LogLine { pub ts: Option<String>, pub text: String }
impl LogLine { pub fn wire_bytes(&self) -> usize; }          // ts.len() + text.len()

pub fn split_timestamp(line: &str) -> (Option<&str>, &str);
pub fn check_log_request(req: &LogRequest) -> Result<(), K8xError>;   // CS-04 DNS-1123 rules
pub async fn stream_log_lines(conn: &ClusterConnection, req: &LogRequest, max_line_bytes: usize,
                              tx: mpsc::Sender<LogLine>) -> Result<(), K8xError>;

pub enum ContainerKind { Main, Init, Ephemeral }               // wire "main"|"init"|"ephemeral"
pub struct ContainerInfo { pub name: String, pub kind: ContainerKind, pub restart_count: u32 }
pub struct PodContainers { pub containers: Vec<ContainerInfo>, pub default_container: Option<String> }
pub fn containers_of(pod: &Pod) -> PodContainers;
pub async fn pod_containers(conn: &ClusterConnection, namespace: &str, pod: &str, timeout: Duration)
    -> Result<PodContainers, K8xError>;
```

Quy tắc (frozen, test `crates/k8x-kube/tests/log_stream.rs`):
- `stream_log_lines`: `check_log_request` **trước** mọi request (0 request với tên xấu); dùng `log_params(req)` + `Api::<Pod>::log_stream`; decode lossy, bỏ `\n`/`\r\n`; dòng vật lý > `max_line_bytes` → các chunk ≤ `max_line_bytes`, chunk không-cuối thêm ` …[truncated]`; `req.timestamps` → `split_timestamp` trên **chunk đầu** (chunk sau `ts: None`); `tx.send().await` từng dòng; receiver drop → `Ok(())` ngay; lỗi khởi động qua mapping CS-04 (`map_log_error` → `pub(crate)`); lỗi giữa chừng → `reason` bắt đầu `"log stream interrupted:"`. **Vòng đọc dòng cho IPC là code mới trong `log_stream.rs`** (async, chunk theo `max_line_bytes`, `send().await`): `pump_lines`/`emit_line` của CS-04 cố định 1 MiB + callback đồng bộ, thân frozen ⇒ **không** tái dùng. Chỉ được tái dùng (đổi sang `pub(crate)`, không đổi thân) `validate_log_request`, `is_dns1123_label`, `is_dns1123_subdomain`, `map_log_error`.
- `split_timestamp`: token trước dấu cách **đầu tiên**, 20..=35 byte, 4 chữ số + `-` ở đầu, chứa `T`, chỉ gồm `[0-9TZ:.+-]` ⇒ `(Some(token), phần sau dấu cách)`; ngược lại `(None, line)`.
- `containers_of`: thứ tự main (spec) → init → ephemeral; bỏ tên không phải DNS-1123 label; tối đa 64; `restart_count` từ status cùng tên (âm → 0, thiếu → 0); `default_container` = annotation nếu là label hợp lệ **và** có trong danh sách, else main đầu tiên, else `None`. Không mang image/env/args/command.
- `pod_containers`: validate ns (label) + pod (subdomain) → `Config`, 0 request; `GET pod` bọc `tokio::time::timeout`; hết giờ → `K8s{Unknown, "timeout", hint}`; lỗi API → `map_kube_error(err, "get", "pods", Some(ns))`.

### Rust — `crates/k8x-app/src/logs.rs` (mới; stub đã commit, bindings đã regen)

Hằng số (test `frozen_constants`): `LOG_CREDIT_WINDOW_BYTES = 256 KiB` (chốt ipc-contract §11.7), `LOG_BATCH_MAX_LINES = 500`, `LOG_BATCH_MAX_BYTES = 64 KiB`, `LOG_FLUSH_TICK = 50 ms`, `LOG_LINE_QUEUE = 256`, `LOG_SESSIONS_PER_CLUSTER_CAP = 8`, `LOG_SESSIONS_PER_WINDOW_CAP = 16`, `MAX_TAIL_LINES = 50 000`, `MAX_SINCE_SECONDS = 31 536 000`, `LOGS_OPEN_TIMEOUT = 30 s`, `LOG_SESSION_ID_PREFIX = "l-"`, `MAX_SESSION_ID_LEN = 64`.

```rust
pub struct LogsStartRequest { cluster_id, namespace, pod, container: String,
    previous: bool, follow: bool, tail_lines: Option<u32>, since_seconds: Option<u32> }  // Deserialize, camelCase
pub struct LogsHandle { pub session_id: String }                                         // {"sessionId"}
pub enum LogEndReason { Eof, Stopped }                                                   // "eof"|"stopped"
#[serde(tag = "state")] pub enum LogStatus { Live, Ended { reason }, Failed { error: IpcError } }
#[serde(tag = "kind")]  pub enum LogEvent {
    Lines  { seq: u32, lines: Vec<LogLine>, bytes: u32 },   // bytes = Σ wire_bytes
    Status { seq: u32, status: LogStatus } }

pub fn validate_logs_request(req: &LogsStartRequest) -> Result<LogRequest, IpcError>;  // pure

#[tauri::command] pub async fn logs_start(window: WebviewWindow, state, request: LogsStartRequest,
                                          on_event: tauri::ipc::Channel<LogEvent>) -> Result<LogsHandle, IpcError>;
#[tauri::command] pub async fn logs_ack(window, state, session_id: String, bytes: u32) -> Result<(), IpcError>;
#[tauri::command] pub async fn logs_stop(window, state, session_id: String) -> Result<(), IpcError>;
#[tauri::command] pub async fn resource_pod_containers(state, cluster_id: String, namespace: String, pod: String)
    -> Result<PodContainers, IpcError>;
pub async fn stop_window_logs(app: &tauri::AppHandle, window_label: &str);
pub async fn stop_cluster_logs(state: &AppState, cluster_id: &str);
```

**`validate_logs_request`** (test `wire_logs.rs`): `clusterId` trống/khoảng trắng hoặc > 253 ký tự → `Invalid` chứa `cluster`; ns/pod/container qua `check_log_request` → `Invalid` (không phải `Config`) chứa tên field (`namespace`/`pod`/`container`); `"*"` là ns không hợp lệ; `tailLines` `0` hoặc > 50 000 → `Invalid` chứa `tailLines`; `sinceSeconds` `0` hoặc > 31 536 000 → `Invalid` chứa `sinceSeconds`; biên trên **bao gồm**. Kết quả: `LogRequest { container: Some(..), tail, since_secs: i64, follow, previous, timestamps: true }`.

**`logs_start` (thứ tự frozen):** validate → lấy `Arc<ClusterConnection>` (`NotFound`, không auto-connect) → khoá `state.logs`: kiểm lại connection còn đúng `Arc::ptr_eq` (như `resource_watch_pods`), `count_where(window_label)` ≥ 16 → `Invalid` (nêu cap), `insert` (cap cluster 8 → `Invalid`) → spawn **reader** (`stream_log_lines` → `mpsc(LOG_LINE_QUEUE)`, gated `go` oneshot như CS-06 HIGH-1) + **pump** → trả handle. Không I/O mạng trước khi đăng ký.

**Pump (hành vi frozen, test e2e + review):**
- `seq` bắt đầu 1, +1 mỗi event (cả 2 kind). Event đầu: `status live` khi `log_stream` mở OK, hoặc `status failed` (lỗi khởi động / quá `LOGS_OPEN_TIMEOUT`).
- Gom dòng vào batch; flush khi đủ 500 dòng **hoặc** ≥ 64 KiB **hoặc** tick 50 ms có dữ liệu; **chỉ gửi khi `CreditWindow::can_send()`**; hết credit ⇒ ngừng `recv` (queue 256 đầy ⇒ reader chặn ở `send().await` ⇒ backpressure TCP). Không drop, không buffer ngoài batch đang gom + queue.
- `logs_ack` → `credit.ack(bytes)` (clamp) + đánh thức pump (`tokio::sync::Notify`).
- EOF ⇒ flush hết (vẫn theo credit) rồi `status ended {eof}`; lỗi giữa chừng ⇒ flush rồi `status failed {error}`; sau event kết thúc tự gỡ khỏi registry.
- `logs_stop` / `stop_cluster_logs` ⇒ tín hiệu dừng cho pump ⇒ best-effort `status ended {stopped}`, abort reader, gỡ entry. `stop_window_logs` ⇒ abort cả hai, **không** gửi gì.
- `Channel::send` lỗi ⇒ dừng + gỡ entry. Không bao giờ log nội dung dòng; `tracing` chỉ id + số đếm.

**`logs_ack` / `logs_stop`:** `session_id` trống/> 64 → `Invalid`; id lạ, đã kết thúc, hoặc **thuộc window khác** → `Ok(())` không tác dụng.

**`resource_pod_containers`:** `cluster_id` như trên; ns/pod qua `check_log_request`-equivalent → `Invalid`; `NotFound` nếu chưa connect; nhả lock trước network; `pod_containers(.., CONTAINERS_TIMEOUT)`.

**`state.rs`:** `pub logs: tokio::sync::Mutex<SubscriptionRegistry<LogEntry>>` = `with_prefix(LOG_SESSIONS_PER_CLUSTER_CAP, LOG_SESSION_ID_PREFIX)`; `LogEntry { window_label, credit/notify handle, stop signal, task handles }` (shape tự do — không wire). Lock order thêm: `watches`/`logs` không lồng nhau; `logs` → `connections` (như watches).

**Nối dây cũ (chỉ thân hàm, chữ ký giữ nguyên):** `lib.rs` — `collect_commands!` (đã thêm ở `[red]`) + gọi `logs::stop_window_logs` trong **cả hai** hook `on_page_load(Started)` và `WindowEvent::Destroyed`; `commands.rs` — `cluster_disconnect` gọi `logs::stop_cluster_logs` sau khi gỡ connection; `cluster_connect` khi `replaced.is_some()` cũng gọi `stop_cluster_logs` (session giữ connection cũ — như watches).

### TypeScript — `ui/src/lib/api.ts` (stub đã commit)

```ts
export type LogLine = LogLine_Serialize; export type LogEvent = LogEvent_Serialize;
export type PodContainers = PodContainers_Serialize; export type { ContainerInfo, LogStatus };
export type StartLogsArgs = { clusterId; namespace; pod; container: string; previous: boolean;
  follow: boolean; tailLines: number | null; sinceSeconds: number | null };
export type LogsSession = { sessionId: string; stop: () => Promise<void> };
export async function podContainers(clusterId: string, namespace: string, pod: string): Promise<PodContainers>;
export async function startLogs(args: StartLogsArgs, onEvent: (event: LogEvent) => void): Promise<LogsSession>;
```
Hành vi Tauri/mock: doc comment trong file (frozen; test `api.logs.test.ts`). Tóm tắt: 1 `Channel` / session, chuyển mọi message đồng bộ theo thứ tự (kể cả trước khi invoke resolve); ack `bytes` **sau** `onEvent`, ack trước khi biết id được cộng dồn rồi ack 1 lần; lỗi ack nuốt; `stop()` idempotent, ngắt giao ngay rồi `logsStop`; lỗi đồng bộ → reject `IpcError` nguyên dạng. Mock: `mock-l-<n>`, `live` → 1 `lines` (tail của `MOCK_LOG_LINES`) → `ended eof` nếu `!follow`; `podContainers` mock: `MOCK_POD_CONTAINERS` → pod của `MOCK_PODS` (1 container `app`) → 404.

### TypeScript — `ui/src/lib/logs/*` (thuần; stub đã commit — đọc doc comment từng file)

- `text.ts`: `sanitizeLogText` (strip CSI/OSC/ESC x/8-bit CSI, unterminated tới hết chuỗi; bỏ `\r`; C0 trừ TAB, DEL, C1, bidi U+202A–202E/U+2066–2069 → U+FFFD; tuyến tính), `formatShowing({count, firstTs, dropped})` (`Showing 1 line` / `Showing 50,000 lines from <ts> · 1,234 older lines dropped (buffer limit)`), `isAtBottom` (slack `AT_BOTTOM_SLACK_PX = 4`).
- `ring.ts`: `LogBuffer(maxLines = 50_000, maxChars = 16 Mi)` — `size/chars/dropped/total/version`, `append` (sanitize 1 lần, đánh số `n`, evict cũ nhất, luôn giữ dòng mới nhất), `at(i)` O(1), `clear`, `toArray`.
- `search.ts`: `compileLogQuery(source, "literal"|"regex")` (literal không phân biệt hoa thường ≤ 1024; regex **chỉ qua `compileSafeRegex`** CS-06), `findMatches` (≤ 10 000, `capped`), `stepMatch` (wrap), `highlightSegments` (≤ 100 range/dòng, bỏ match rỗng). Match trên text đã sanitize, không trên ts.
- `sessions.ts`: `LOGS_TARGET_PREFIX = "pod/"`, `logsTarget(pod)`, `podOfTarget(target)`, `LogTarget`, `LogOptions {container, previous, tailLines, sinceSeconds}`, `LogPhase` (`starting|live|ended{eof|stopped}|failed{error}`), `LogSessionSnapshot`, `class LogSessions(startLogs, onSessionChange?)` — `start/stop/dispose/disposeAll/get/subscribe` (ngữ nghĩa: header file).

### TypeScript — `ui/src/lib/shell/shellStore.ts` (additive; stub đã commit)

Action mới `{ type: "setSession"; id: string; sessionId: string | null }`: chỉ cho kind thuộc `SESSION_KINDS`; id lạ / kind khác / giá trị không đổi → **cùng object state**; không đụng focus/history/recency/zones. Mọi hành vi CS-18a khác giữ nguyên (test cũ xanh không sửa).

### TypeScript — `ui/src/components/PodsTable.tsx` (prop additive; stub đã commit)

`onOpenLogs?: (pod: PodRow) => void` — có prop: thêm cột cuối header `Actions` (ẩn trực quan, vẫn là `columnheader` có tên), mỗi hàng 1 `<button type="button" aria-label="Logs for <pod>">Logs</button>` ở **ô cuối**; không prop: bảng y hệt CS-06.

### LogsView contract — `ui/src/components/logs/LogsView.tsx` (stub đã commit; test `LogsView.test.tsx`)

Props `{ activity, sessions, loadContainers?, viewportHeight? }`; hằng `DEFAULT_TAIL_LINES = 500`, `TAIL_CHOICES = [100, 500, 1000, 5000, null]`, `SINCE_CHOICES = [null, 300, 900, 3600, 21600, 86400]`, `LOGS_VIEWPORT_HEIGHT = 400`.

| Phần tử (frozen) | Định danh | Hành vi |
|---|---|---|
| vùng dòng | `data-testid="logs-lines"`, `role="log"`, `tabIndex=0`, `data-wrap="true|false"` | **luôn render từ lúc mount** (kể cả khi đang tải container, `starting` 0 dòng, lỗi, kết thúc); virtualized (`@tanstack/react-virtual`, seam jsdom như PodsTable); `/` khi focus ở đây → focus ô search |
| skeleton | `data-testid="logs-skeleton"` (bên trong `logs-lines`) | **chỉ** khi đang tải container, hoặc phase `starting` với 0 dòng; không hiện khi `ended`/`failed` (kể cả 0 dòng) |
| dòng | `data-testid="log-line"`; ts `data-testid="log-ts"` (chỉ khi bật) | text React thuần; hit = `<mark>` |
| container | `<select aria-label="Container">` | option `value=name`, nhãn `name` / `name (init)` / `name (ephemeral)`; đổi → restart, `previous=false` |
| previous | `<button aria-label="Previous container" aria-pressed>` | `disabled` + `title` khi `restartCount === 0`; bấm → restart `previous` đảo |
| tail | `<select aria-label="Tail lines">` | value `"100"…"5000"`, `"all"` (= null); đổi → restart. Khi tail hiện tại **không** thuộc `TAIL_CHOICES` (sau Load older: 2000/8000/32000/50000) thêm **1** option `value=String(n)` nhãn `n` ở cuối, đang chọn — option này biến mất khi chọn lại preset |
| since | `<select aria-label="Since">` | value `"all"`, `"300"`…`"86400"`; đổi → restart |
| follow | `data-testid="logs-follow"` `aria-pressed` | mặc định bật; tắt = pause view; cuộn lên (`!isAtBottom`) ⇒ tự tắt; `End` trong vùng dòng / cuộn về đáy ⇒ bật lại (không có test jsdom — EVD-2) |
| new lines | `data-testid="logs-new-lines"` | chỉ khi pause và có dòng mới: `"<n> new line(s)"`; bấm → follow bật, cuộn cuối |
| wrap / ts | `aria-label="Wrap lines"` / `"Show timestamps"`, `aria-pressed` | chỉ hiển thị, không restart |
| search | `<input type="search" aria-label="Search logs">`; `aria-label="Regular expression"` (aria-pressed); `"Previous match"`/`"Next match"` | gõ → nhảy match đầu; `Enter`/`Shift+Enter` next/prev (wrap); nhảy match ⇒ tắt follow; `Esc` xoá query |
| match count | `data-testid="logs-match-count"` | `"<i>/<n>"`, `"0/0"`; vắng khi không có query |
| lỗi search | `data-testid="logs-search-error"` | message của `compileSafeRegex` |
| showing | `data-testid="logs-showing"` | đúng `formatShowing(...)` |
| load older | `data-testid="logs-load-older"` | chỉ khi `tailLines !== null`; restart với `min(tail*4, 50000)` |
| lỗi | `data-testid="logs-error"` + `data-testid="logs-restart"` | k8s: `reason` + `hint`; khác: `message`; giữ dòng đã có; Restart = restart (hoặc tải lại container nếu lỗi tải container) |
| kết thúc | `data-testid="logs-ended"` + `logs-restart` | `"Stream ended"` (eof) / `"Stream stopped"` |

Mount không có session → `loadContainers` → `sessions.start(activity.id, …)`; unmount **không** stop.

### App wiring — `ui/src/App.tsx` (test `App.logs.test.tsx`; mọi test App cũ xanh **không sửa**)

1. Một `LogSessions` / App (ref ổn định), `startLogs` từ `lib/api`, `onSessionChange` → `dispatchShell({type: "setSession", …})`.
2. `PodsTable` của view pods live nhận `onOpenLogs(pod)` → `open { kind: "logs", clusterId: <cluster của tab pods>, namespace: pod.namespace, target: logsTarget(pod.name), zone: "bottom" }` (dedupe CS-18a ⇒ mở lại = focus).
3. `renderTabBody` kind `logs` → `<LogsView key={activity.id} …/>` (zone nào cũng render; session kind không bao giờ stale).
4. `onTabClose`: `closeRequiresConfirm` ⇒ hiện confirm `data-testid="confirm-stop-session"` `role="alertdialog"` (`aria-modal`, nhãn), văn bản chứa tên pod; nút `data-testid="confirm-stop"` ("Stop and close") ⇒ `await sessions.dispose(id)` rồi `close`; `data-testid="confirm-cancel"` ("Cancel") / `Escape` ⇒ đóng confirm, không làm gì. Tab logs không sống ⇒ `dispose` + `close` ngay. `closeAll` giữ nguyên CS-18a (bỏ qua session sống).
5. Pods view vẫn ở main; tab logs không đổi `liveWorkloadsId`.

## Threat model (Zone B)

| Nguồn | Tin cậy | Rủi ro | Biện pháp |
|---|---|---|---|
| Arg IPC (`LogsStartRequest`, `sessionId`, `bytes`) từ webview | untrusted | path/query injection vào URL log (kube-core không encode); DoS bằng nhiều session; ack giả để vượt credit | DNS-1123 trước mọi request (`check_log_request`, test 0 request); cap 8/cluster + 16/window; `bytes` clamp qua `CreditWindow::ack` (test over-ack); id lạ/khác window → no-op |
| Nội dung log (apiserver/container) | untrusted, có thể độc | escape terminal/bidi/markup vào DOM; dòng khổng lồ; prompt-injection | Rust: lossy decode, chunk 16 KiB, không log nội dung; UI: `sanitizeLogText` (ANSI strip, control/bidi → U+FFFD), text node React, không `innerHTML` (eslint), ring 50k dòng/16M ký tự |
| Lỗi apiserver (`Status.message`) | untrusted | rò body/secret vào UI | mapping CS-04 (không echo message; tên container trong hint đã lọc L2); test marker |
| Pod object (`resource_pod_containers`) | untrusted | rò env/image/command; tên độc | chỉ name/kind/restartCount; lọc DNS-1123; cap 64; test marker env |
| Regex search của user | user, chạy trên dữ liệu untrusted | ReDoS treo UI | chỉ qua `compileSafeRegex` (CS-06, có test ReDoS) |
| Window reload/đóng | — | stream mồ côi vẫn kéo log | `stop_window_logs` ở 2 hook; disconnect/reconnect dừng session của cluster |
| Webview chậm/không ack | — | bộ nhớ Rust phình | credit 256 KiB + queue 256 dòng × 16 KiB ⇒ trần ≈ 4 MiB + 1 batch / session; × 16 session/window |

Không secret/token qua IPC; không ghi kubeconfig (DECISIONS #29); không shell-out; không dependency.

## Test strategy (đã commit `[red]`)

- Rust (không cần cluster): `crates/k8x-core/tests/{credit,subscriptions_prefix,wire_logs}.rs`; `crates/k8x-kube/tests/log_stream.rs` (fake apiserver loopback `std::net`, bao timeout 10 s mỗi await) + 1 test e2e gate `K8X_E2E` (`just it log_stream`).
- UI (vitest): `lib/logs/{text,ring,search,sessions}.test.ts`, `lib/api.logs.test.ts` (mock + Tauri giả lập: mock `./bindings` và `Channel` của `@tauri-apps/api/core`), `lib/shell/shellStore.session.test.ts`, `components/PodsTable.logs.test.tsx`, `components/logs/LogsView.test.tsx`, `App.logs.test.tsx`.
- Pump/credit end-to-end trong `k8x-app` không có test target (tauri#14580) ⇒ phần thuần ở `CreditWindow` + `stream_log_lines`; hành vi pump kiểm bằng review + EVD thật (follow 1 pod sinh log nhanh, RAM ổn định khi UI pause).

## Evidence plan (04-evidence.md)

- **EVD-cs-15-1** (ảnh): tab logs ở bottom, toolbar đủ control, "Showing N lines from T", timestamps bật, 1 search có highlight + `i/n`.
- **EVD-cs-15-2** (video ngắn): follow → cuộn lên tự pause → "N new lines" → bấm resume; đổi container; previous trên container restart.
- **EVD-cs-15-3** (ảnh): đóng tab đang stream → confirm "Stop and close"; tab đã kết thúc đóng thẳng.
- **EVD-cs-15-4** (log thật): `just check` + `just ui-check` + `BASE_REF=d6e4169 just guard` + `just it log_stream` trên kind; ghi RSS tiến trình app trước/sau 2 phút follow pod sinh ~1000 dòng/s khi UI pause (backpressure).
- Mask: chỉ cluster kind/fixture; không log thật của môi trường khác.

## Câu hỏi mở cho architect (không chặn — mặc định = phương án đã freeze)

1. **Tên IPC:** giữ `logs_start/ack/stop` + `LogsHandle` (mặc định) hay đổi sang `session_ack/session_stop` generic ngay? → **Mặc định: giữ logs-scoped**; CS-10 thêm `session_*` khi có attach/detach.
2. **Auto-reconnect logs** (ui-shell §4.2) bằng `sinceTime` = ts dòng cuối (cần field additive trong `LogRequest` CS-04)? → **Mặc định: không ở CS-15**; Restart thủ công; follow-up CS-15b cùng UXR-7.
3. **Chế độ filter "chỉ dòng khớp"** (thói quen k9s `/`)? → **Mặc định: không** (highlight + next/prev đúng UXR-6); thêm toggle additive sau nếu maintainer muốn.
4. **Màu ANSI an toàn** (parse SGR → class token, không HTML)? → **Mặc định: strip**; xem lại khi làm UXR-8 (JSON logs, P2).
5. **Giới hạn 16 session/window + 8/cluster** đủ chưa (UXR-7 multi-pod sẽ cần nhiều stream/tab)? → **Mặc định: giữ**; UXR-7 sẽ có design riêng (gộp server-side hoặc nâng cap).
6. **Lối vào bằng phím `l`**: CS-08 bind `resource.logs` vào cùng `openLogs(pod)` — xác nhận CS-08 không đổi zone mặc định (bottom). → **Mặc định: bottom**, theo mockup ui-shell §2.1.
7. **`docs/agent/02-conventions.md` (Zone A) lệch với fallback W5/W7:** câu "never tie session lifetime to a window/tab/webview" mâu thuẫn ui-shell §13.3 (đóng tab = stop có confirm) và cleanup theo window đã ship ở CS-06/18b/15. → **Mặc định: architect thêm ghi chú "until the Sessions panel + idle timeout (W7, CS-10) ship, logs/watch streams are window-scoped and closing a session tab stops it with confirm"** trong PR Zone A riêng; CS-15 không chờ.
