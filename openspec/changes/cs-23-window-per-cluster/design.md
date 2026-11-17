# cs-23-window-per-cluster — Window per cluster

- Zone: **A** (23-0, 23-3) · **B** (23-1, 23-2a, 23-2b) · **C** (23-4) — theo `zones.toml`
- Implementer: 23-0/23-3 → **Claude Opus** viết + **Claude Fable 5.2** (`security-reviewer`) duyệt (DECISIONS #41); 23-1/23-2a/23-2b → Sonnet (hoặc model rẻ cho 23-1) + `security-reviewer`; 23-4 → model rẻ, escalation Sonnet.
- New dependencies: **NONE**

## Context

ADR-010 (PLAN) + windowing-panels §2/§3/§4.3/§7: nhiều `WebviewWindow`, **1 Rust core/process**, session sống trong Rust, `WindowManager` route theo window + cluster binding. DECISIONS #43 kéo W4 lên sau CS-21. DECISIONS #33/#34: agent gắn 1 cửa sổ, dùng cluster của cửa sổ đó, không bao giờ đổi. Code hiện có đã là "window-aware" một phần: `WatchEntry/LogEntry/PodExecOwner/PortForwardOwner/Terminal/ManifestSession/MutationSession` đều ghi `window_label`, `cluster_connect(window, …)` emit `emit_to(label)`, hook `lib.rs` (reload `PageLoadEvent::Started` + `WindowEvent::Destroyed`) gọi `stop_window_*`. Còn thiếu: registry cửa sổ, binding cửa sổ→cluster, và việc lệnh **dùng** binding thay vì tin client.

## Nguyên tắc bất biến

1. **Label do Rust cấp, không bao giờ do client**: `main` (khai báo ở `tauri.conf.json`) hoặc `cw-<n>` (n thập phân chuẩn ≥ 1, đơn điệu tăng, **không tái sử dụng** trong 1 process). Label tin cậy vì lấy từ `tauri::WebviewWindow` được inject, không từ URL/query/arg. `window_open` **không nhận label**.
2. **Binding là thẩm quyền**: mỗi cửa sổ gắn ≤ 1 cluster (`ClusterId` = context name). Mọi lệnh gắn cluster lấy cluster từ binding của cửa sổ gọi; `clusterId` từ client (nếu còn trong chữ ký) chỉ là **khẳng định** phải bằng binding, sai ⇒ lỗi tĩnh (OQ-3).
3. **Ownership** (ADR-010, session sống trong Rust): mọi watch/log/exec/port-forward/terminal/ticket ghi `window_label` chủ sở hữu tại lúc tạo; lệnh thao tác theo `sessionId`/`ticketId` phải kiểm tra `owner == window gọi` (đã có cho logs/exec/port-forward/terminal/mutation — 23-2a rà lại manifest). Đóng (Destroyed) hoặc reload cửa sổ ⇒ dừng **mọi** thứ nó sở hữu + gỡ binding. Rebind sang cluster khác ⇒ dừng mọi thứ của cửa sổ đó thuộc cluster cũ **trước** khi binding mới có hiệu lực. Mặc định kill-on-close (OQ-1; W5 re-attach hoãn).
4. **Kết nối dùng chung, đếm theo binding**: `AppState.connections` giữ nguyên (key = cluster id); N cửa sổ cùng cluster dùng chung `Arc<ClusterConnection>` + discovery cache. Kết nối chỉ bị ngắt khi **cửa sổ cuối cùng** gỡ binding (`orphaned`). Một cửa sổ **không bao giờ** dừng tài nguyên của cửa sổ khác.
5. **Không có đường agent đổi cluster**: `workbench.newWindow` `agentAllowed:false`; `window_open` chỉ gọi từ UI người dùng (không đăng ký cho agent/MCP). `window_open{cluster}` chỉ là gợi ý mở cửa sổ; kết nối vẫn do cửa sổ đích tự `cluster_connect` (qua picker/intent) — không có lệnh "đổi cluster của cửa sổ khác".

---

## 23-0 Zone A — label scheme, capability, setting schema (Opus + Fable)

Chỉ spec ở đây; code làm sau bởi Opus. File Zone A:

- `crates/k8x-app/capabilities/default.json`: `"windows": ["main", "cw-*"]` (glob đúng `main` + `cw-*`; không `*`). Permissions giữ `core:default` — **Fable xác nhận** `core:default` không gồm `core:webview:allow-create-webview-window`/`core:window:allow-create` (webview không tự tạo cửa sổ khác được; cửa sổ chỉ do Rust tạo).
- `crates/k8x-config/src/settings.rs`: `SettingKey::WindowOnClusterSwitch` (`"window.onClusterSwitch"`), kiểu `ClusterSwitchPolicy { NewWindow(default) , KeepTabs }` serde `"newWindow"|"keepTabs"`, `Settings.window_on_cluster_switch`, `SettingsPatch` field, `SettingKey::ALL` 3 → 4, giá trị lạ ⇒ warning + default (hành vi hiện có của parser).
- Pin tests cập nhật (integrity-ack, maintainer duyệt): `crates/k8x-core/tests/app_settings_pin.rs`, `crates/k8x-core/tests/wire_settings.rs`, `crates/k8x-config/tests/*` liên quan; `ui/src/lib/bindings.ts` regenerate.
- `tauri.conf.json` **không đổi** (cửa sổ `main` giữ label; `cw-*` tạo động ở 23-3, `visible` mặc định, `url` = cùng `index.html`).
- Mini threat model: (a) cửa sổ lạ khớp glob `cw-*` nhưng do webview tạo ⇒ chặn bằng permission (trên); (b) label giả: label đến từ Rust, `is_valid_window_label` ở 23-1; (c) capability rộng hơn cần thiết ⇒ test `packaging.rs` có thể cần cập nhật (Zone A, Opus).
- Không đụng `zones.toml`.

## 23-1 Zone B — `k8x_core::window` (pure) — TEST ĐỎ ĐÃ COMMIT

Frozen interface (`crates/k8x-core/src/window.rs`, stub đã commit; implementer thay thân hàm, **không đổi chữ ký**):

```rust
pub const MAIN_WINDOW_LABEL: &str = "main";
pub const WINDOW_LABEL_PREFIX: &str = "cw-";
pub const MAX_WINDOWS: usize = 16;
pub const MAX_BOUND_CLUSTER_ID_CHARS: usize = 253;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum WindowError { InvalidLabel, InvalidCluster, UnknownWindow, AlreadyRegistered,
                       TooManyWindows, NotBound, ClusterMismatch }   // thông điệp tĩnh, không echo tên

pub struct BindOutcome { pub previous: Option<String>, pub previous_orphaned: bool }
pub struct Released   { pub cluster: Option<String>,  pub cluster_orphaned: bool }

pub fn is_valid_window_label(label: &str) -> bool;       // "main" | "cw-" + canonical decimal 1..=999_999_999
pub struct WindowManager { /* private */ }
impl WindowManager {
    pub fn new(max_windows: usize) -> Self;
    pub fn register_main(&mut self) -> Result<(), WindowError>;
    pub fn allocate(&mut self) -> Result<String, WindowError>;            // "cw-<n>", monotonic, never reused
    pub fn is_registered(&self, window: &str) -> bool;
    pub fn len(&self) -> usize;  pub fn is_empty(&self) -> bool;
    pub fn bind(&mut self, window: &str, cluster: &str) -> Result<BindOutcome, WindowError>;   // atomic rebind
    pub fn unbind(&mut self, window: &str) -> Result<Released, WindowError>;                    // window stays registered
    pub fn remove_window(&mut self, window: &str) -> Released;                                  // idempotent
    pub fn cluster_of(&self, window: &str) -> Option<&str>;
    pub fn windows_bound_to(&self, cluster: &str) -> Vec<String>;         // registration order
    pub fn window_for_cluster(&self, cluster: &str) -> Option<String>;    // focus target
    pub fn resolve(&self, window: &str, claimed: &str) -> Result<&str, WindowError>;
}
```

Quy tắc ghim bởi `crates/k8x-core/tests/window_manager.rs` (READ-ONLY): label hợp lệ chuẩn (không `cw-0`, `cw-01`, unicode digit, >9 chữ số, khoảng trắng); `register_main` đúng 1 lần (sau `remove_window("main")` đăng ký lại được); `allocate` đơn điệu, **không tái sử dụng** kể cả sau khi cửa sổ bị gỡ; cap đếm cửa sổ đang đăng ký, `allocate` thất bại không tiêu thụ số; `bind` kiểm cluster (rỗng, >253, ký tự điều khiển ⇒ `InvalidCluster`); rebind cùng cluster idempotent (`previous = None`); rebind khác cluster trả `previous` + `previous_orphaned` đúng khi còn/hết cửa sổ khác; `resolve` phân biệt `UnknownWindow`/`NotBound`/`ClusterMismatch`, claim rỗng = mismatch, claim cluster khác (F1) bị từ chối, sau rebind claim cũ chết (nguyên tử); `unbind`/`remove_window` chỉ `orphaned` khi cửa sổ **cuối** rời cluster; lỗi không chứa tên cluster/label.

Zone B (`k8x-core/*`), không dependency mới (`thiserror` đã có). `ClusterSwitchPolicy` **không** có trong core: đó là preference của UI (Rust chỉ cần focus-or-open); enum nằm ở `k8x-config` (23-0).

## 23-2a Zone B — binding + F1 (Sonnet + security-reviewer)

1. `AppState.windows: std::sync::Mutex<WindowManager>` (không bao giờ giữ qua `.await`; thứ tự khoá: `pending_connects → connections → windows` rồi nhả trước `watches/logs/…`). `register_main` trong `setup`; `window_open` (23-3) gọi `allocate`.
2. `cluster_connect` thành công ⇒ `bind(window_label, dto.id)` **trong cùng đoạn commit** đã giữ `pending_connects`+`connections` (không để cửa sổ có kết nối mà chưa có binding hoặc ngược lại). Kết quả `previous` ≠ None ⇒ chuyển cho 23-2b.
3. Helper `fn resolve_cluster(state:&AppState, window:&tauri::WebviewWindow, claimed:&str) -> Result<String, IpcError>` (`crates/k8x-app/src/window.rs`, mới): lỗi `WindowError::ClusterMismatch|NotBound|UnknownWindow` ⇒ `IpcError::Invalid`/`NotFound` với thông điệp **tĩnh** ("this tab belongs to another cluster — reopen it in the window for that cluster"; **không** echo tên cluster). Mọi lệnh dưới đây thêm tham số inject `window: tauri::WebviewWindow` (không đổi wire TS — tauri inject, specta bỏ qua) và gọi `resolve_cluster` **trước** `connected()`.
4. **Checklist F1** (tasks.md liệt kê tên; implementer tick từng cái + guard test): `resource_list_pods`, `resource_watch_pods`, `cluster_server_version`, `cluster_disconnect`, `resource_discover`, `resource_list_table`, `resource_describe_pod`, `resource_events`, `resource_describe_pod_spec`, `resource_pod_containers`, `resource_pod_usage`, `resource_pod_usage_list`, `resource_manifest_view`, `resource_manifest_dry_run`, `resource_manifest_apply`, `resource_mutation_access`, `resource_mutation_prepare`, `resource_mutation_execute`, `resource_object_view`, `resource_object_events`, `logs_start` (request.clusterId), `pod_exec_open` (request), `port_forward_start` (request), `terminal_open` (**`contextName` do client gửi** — cùng lớp lỗi: phải khớp binding trước khi dựng kubeconfig overlay). Lệnh theo `sessionId`/`subscriptionId`/`ticketId` (`logs_ack/stop`, `pod_exec_write/resize/ack/close`, `port_forward_stop/list`, `terminal_write/resize/ack/close`, `resource_unwatch`, tickets) đã/phải kiểm `owner window == caller`; 23-2a viết test "ID của cửa sổ A không dùng được từ B" cho từng registry domain (đã có trong `k8x-term`/`k8x-kube` managers; thiếu cái nào ⇒ thêm test + sửa). `resource_unwatch`: cửa sổ khác ⇒ `NotFound`.
5. **Guard test** `crates/k8x-core/tests/window_f1_guard.rs` (planner viết khi xếp lịch 23-2a): quét `crates/k8x-app/src/*.rs`, mọi hàm `#[tauri::command]` có tham số/field `cluster_id`/`clusterId`/`context_name` phải chứa `resolve_cluster(` (đọc file text — cùng kỹ thuật `guard_scripts.rs`); thêm lệnh mới mà quên ⇒ đỏ.
6. Event routing: audit `grep -n "\.emit(\|emit_to\|emit_filter\|emit_all\|\.emit_" crates/k8x-app/src`. Hiện: `ClusterConnectProgress` + `WatchBatch` dùng `emit_to(label)`; `settings.rs:273` `event.emit(app)` **broadcast** (chỉ settings — không dữ liệu cluster; chấp nhận, ghi chú). Quy tắc: payload mang dữ liệu cluster/tên context **phải** `emit_to` label hoặc Channel; test lint ở guard.

## 23-2b Zone B — vòng đời theo cửa sổ (Sonnet + security-reviewer)

- `cluster_disconnect(window)`: = **unbind cửa sổ gọi** + dừng tài nguyên **của cửa sổ đó** thuộc cluster; ngắt `connections.remove` + `stop_cluster_*` toàn cục **chỉ khi `cluster_orphaned`**. Cửa sổ khác còn bind ⇒ giữ kết nối.
- `cluster_connect` khi cluster đã kết nối và **cửa sổ khác** đang bind: **dùng lại** kết nối hiện có (trả `ClusterDto` của nó), **không** thay `Arc` và **không** `remove_by_cluster` (OQ-7). Không còn cửa sổ nào khác bind ⇒ hành vi cũ (thay thế + dừng tài nguyên của cluster).
- Rebind (`BindOutcome.previous = Some(old)`): trước khi hiệu lực, dừng watch/log/exec/pf/ticket/terminal-pinned của **cửa sổ này** thuộc `old` — thêm `stop_window_cluster_*` theo (window, cluster) cho mỗi module (managers trong `k8x-term`/`k8x-kube` thêm `close_window_cluster(label, cluster)` + test miền); `previous_orphaned` ⇒ ngắt kết nối `old` + discovery cache.
- Hook `lib.rs`: Destroyed ⇒ `windows.remove_window(label)` (+ các `stop_window_*` hiện có) ⇒ nếu `cluster_orphaned` ngắt kết nối. Reload (`PageLoadEvent::Started`) ⇒ cùng cleanup nhưng **giữ đăng ký cửa sổ**: `unbind` (fail-closed: UI mới khởi động ở trạng thái chưa gắn, OQ-2) + ngắt nếu orphaned.
- Cửa sổ đóng khi `cluster_connect` của nó còn pending: `stop_window_connects` đã có — thêm `remove_window` sau đó để không bind cho cửa sổ đã chết (kiểm `is_registered` ở bước commit).
- Test: logic nằm ở domain (`k8x-core` window + `close_window_cluster` ở manager `k8x-term`/`k8x-kube`); `just it window-binding` (kind) kiểm thật: 2 "cửa sổ" (2 label giả qua hàm domain) chung 1 cluster → đóng 1 không giết cái kia.

## 23-3 Zone A — `window_open` (Opus + Fable)

```rust
#[derive(Serialize, specta::Type)] #[serde(rename_all="camelCase")]
pub struct WindowOpened { pub focused_existing: bool }          // KHÔNG trả label

#[tauri::command] #[specta::specta]
pub async fn window_open(app: tauri::AppHandle, state: tauri::State<'_, AppState>,
                         cluster: Option<String>) -> Result<WindowOpened, IpcError>;
#[tauri::command] #[specta::specta]
pub async fn window_take_intent(window: tauri::WebviewWindow, state: tauri::State<'_, AppState>)
                         -> Result<Option<String>, IpcError>;    // one-shot: context gợi ý, rồi xoá
```

- **async bắt buộc** (tạo `WebviewWindowBuilder` trong command đồng bộ deadlock trên Windows).
- `cluster: Some(c)`: validate như `cluster_connect` (`validate_arg`, ≤ `MAX_CONTEXT_LEN`); nếu `windows.window_for_cluster(c)` có ⇒ `unminimize` + `show` + `set_focus` cửa sổ đó, `focused_existing:true`, **không tạo mới**. Chưa có ⇒ `allocate()` (`TooManyWindows` ⇒ `IpcError::Invalid` tĩnh), build `WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))` (không query/hash chứa cluster), lưu `intent[label] = c` (map Rust, cap + dọn khi window Destroyed), cửa sổ mới gọi `window_take_intent` khi boot rồi chạy `cluster_connect` bình thường (auth-wait UX giữ nguyên). `None` ⇒ cửa sổ trống.
- Mini threat model: nguồn input = `cluster` (webview, không tin cậy), người gọi = UI người dùng; chống label spoof (label do Rust cấp), chống tạo cửa sổ vô hạn (cap `MAX_WINDOWS`), chống mở cửa sổ ẩn không giám sát (luôn visible, có banner), intent không phải đường đổi cluster của cửa sổ khác (chỉ cửa sổ do chính lệnh này tạo, one-shot, chỉ cửa sổ đó đọc được qua label inject). Không log tên cluster ở mức info (chỉ label). Title = `k8x — <context>` đặt từ Rust (`set_title`, cắt ≤ 80 ký tự, bỏ ký tự điều khiển; OQ-9) khi bind.
- `window_open` **không** vào `COMMAND_IDS` dành cho agent: UI gọi qua lệnh registry `workbench.newWindow` (`agentAllowed:false`) hoặc `decideClusterSwitch`.

## 23-4 Zone C — UI

Frozen (TS, file mới `ui/src/lib/window/clusterSwitch.ts`; test do planner viết khi xếp lịch):

```ts
export type ClusterSwitchPolicy = "newWindow" | "keepTabs";
export type SwitchDecision =
  | { kind: "connectInPlace" }                    // cửa sổ chưa gắn cluster (luôn tại chỗ — #43)
  | { kind: "noop" }                              // đích == cluster hiện tại
  | { kind: "openOrFocusWindow"; cluster: string }// newWindow: gọi window_open(cluster)
  | { kind: "rebindInPlace"; staleFrom: string }; // keepTabs: tab cũ stale (UXR-1)
export function decideClusterSwitch(policy: ClusterSwitchPolicy, boundCluster: string | null, target: string): SwitchDecision;
```

- Lệnh `workbench.newWindow` (id thứ **29**, `agentAllowed:false`, `mutating:false`), phím mặc định `mod+shift+n`, `when:"!terminalFocus"`; handler gọi `window_open(null)`. **Xung đột**: `mod+shift+n` đang là `workbench.switchNamespace` ⇒ OQ-4.
- Nút "New window" icon SVG ở titlebar (DECISIONS #36), `aria-label`, tooltip kèm phím.
- Setting UI: `window.onClusterSwitch` select 2 giá trị trong trang Settings (đọc/ghi qua `config_get/config_set` đã có; cần 23-0 xong).
- `App.tsx`: luồng chọn context từ `ContextPicker` đi qua `decideClusterSwitch`; mount: `window_take_intent` → nếu có context thì connect; banner cluster + accent prod theo binding của **cửa sổ đó** (token, không hex); cửa sổ chưa gắn: banner "No cluster" + ContextPicker. keepTabs: tab cũ giữ `clusterId`, đánh `stale`, IPC của tab stale trả lỗi mismatch tĩnh ⇒ UI hiện trạng thái stale (không retry); không render dữ liệu cluster mới dưới banner cũ.
- Kiểm trước khi code (planner ghi, implementer xác nhận): `grep` `stale`/UXR-1 trong `App.shell*.test.tsx`, `App.live.test.tsx`, `App.inspector.test.tsx` (behaviour hiện có không được vỡ); `keybindings.ts` conflict `mod+shift+n`.

---

## Mini threat model tổng (Zone A/B)

| Nguồn | Tin cậy | Rủi ro | Biện pháp |
|---|---|---|---|
| `clusterId`/`contextName` từ webview | Không | Đọc/ghi cluster của cửa sổ khác (F1) | Binding là thẩm quyền; `resolve_cluster` mọi lệnh; guard test |
| `sessionId`/`ticketId`/`subscriptionId` | Không | Cửa sổ B ghi vào exec prod của A | Kiểm `owner==caller` + test cross-window (domain) |
| Label cửa sổ | Chỉ khi do Rust cấp | Spoof label để nhận event/binding | `WebviewWindow` inject; `window_open` không nhận label; `cw-<n>` không tái dùng |
| Webview tự tạo cửa sổ | Không | Cửa sổ ngoài kiểm soát khớp capability | Permission không gồm `create-webview-window`; Fable xác nhận |
| Reconnect/disconnect của 1 cửa sổ | — | Giết tài nguyên cửa sổ khác (DoS/mất dữ liệu) | Refcount theo binding; chỉ orphaned mới ngắt |
| Event có dữ liệu cluster | — | Lộ dữ liệu sang cửa sổ khác | `emit_to(label)`/Channel; audit emit; test lint |
| Lỗi mismatch | — | Rò tên cluster qua thông điệp | Thông điệp tĩnh; test không echo |
| `window_open` lặp | Không | Cạn RAM (mỗi webview ~100–150MB) | Cap `MAX_WINDOWS=16`; UI cảnh báo ở 4 |
| Tab stale (keepTabs) | — | Tab cluster cũ hiển thị dưới banner mới | Binding mismatch ⇒ lỗi; UI đánh stale; contract test |

## Open questions (mỗi câu có default đề xuất — planner chọn default nếu maintainer không trả lời)

- **OQ-1** W5 (đóng window không giết session, re-attach) vs rule hiện tại kill-on-close. **Default: kill-on-close** (khớp code + MEDIUM-1 + "không rò"); re-attach/Sessions panel hoãn (P2-4/W7).
- **OQ-2** Reload cửa sổ = cùng label. **Default: dừng mọi thứ + `unbind` (fail-closed) + ngắt kết nối nếu orphaned**; UI khởi động chưa gắn và dùng ContextPicker/`take_intent`. (Cái giá: reload = connect lại, có thể chạy lại exec-plugin.)
- **OQ-3** Giữ `clusterId` trong chữ ký IPC như "khẳng định" hay xoá. **Default: giữ** (không churn `bindings.ts`/~25 call site; thẩm quyền vẫn là binding; mismatch ⇒ lỗi). Xoá tham số = follow-up riêng sau CS-23.
- **OQ-4** `mod+shift+n` đã gán `workbench.switchNamespace`. **Default: `newWindow` lấy `mod+shift+n` đúng #43; `switchNamespace` chuyển sang `mod+alt+n`** (23-4 xác nhận phím trống; integrity-ack cho `keybindings.test.ts`). Nếu maintainer muốn giữ `switchNamespace`, đổi sang `mod+alt+shift+n` cho newWindow.
- **OQ-5** `windows.maxParallel`. **Default: hằng UI 4 chỉ cảnh báo (toast), cứng `MAX_WINDOWS=16` ở Rust; chưa có setting.**
- **OQ-6** Cửa sổ chưa gắn + chọn context. **Default: connect tại chỗ** (đúng #43), mọi policy.
- **OQ-7** Cửa sổ B `cluster_connect` vào cluster A đã kết nối ở cửa sổ khác. **Default: dùng lại kết nối** (không thay `Arc`, không dừng tài nguyên cửa sổ khác); không có cờ `force` ở CS-23.
- **OQ-8** `window_open{cluster}` khi cửa sổ có cluster đó đang minimized. **Default: unminimize + focus**; nhiều cửa sổ cùng cluster ⇒ focus cửa sổ đăng ký sớm nhất.
- **OQ-9** Title cửa sổ do Rust đặt (`k8x — <context>`, cắt 80, bỏ ký tự điều khiển) vs UI `document.title`. **Default: Rust đặt khi bind** (không cần permission `set-title`); UI không đặt title.
- **OQ-10** keepTabs: terminal/exec/port-forward của tab cũ khi rebind. **Default: dừng hết của cluster cũ** (nguyên tử, không cluster-giả); tab stale chỉ còn nội dung đã render. (Giữ session cũ sống cần `SessionManager` đa-cluster → ngoài phạm vi.)

## Evidence plan (docs/agent/04-evidence.md)

- EVD-cs23-1: video ≤ 90s 2 cửa sổ thật (`kind` 2 cluster hoặc 2 context) — mỗi cửa sổ banner/accent riêng; đóng một cửa sổ không dừng watch của cửa sổ còn lại. (Lần review gộp CS-23.)
- EVD-cs23-2: ảnh web demo setting `newWindow` vs `keepTabs` (tab stale).
- EVD-cs23-3: output `window_manager` test + guard test F1 (xanh) + bảng checklist F1.
- Capture: web demo `VITE_K8X_DEMO=1` (UI) + `just kind-up`/`just it window-binding` (Rust).
