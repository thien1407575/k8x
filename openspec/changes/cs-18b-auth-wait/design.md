# CS-18b — Design: Connecting sub-state `auth-wait` (exec plugin / MFA) + Cancel + timeout

- **Zone:** **A** (`crates/k8x-kube/src/auth/**` mới; `crates/k8x-kube/src/client.rs` luồng connect — Zone A theo chính sách) + **B** (`crates/k8x-core/src/pending.rs`, `crates/k8x-app/src/**`) + **C** (`ui/**`, docs).
- **Implementer:** **Claude** (không OpenCode — Zone A). Bắt buộc `security-reviewer` trước khi đề xuất merge.
- **Base:** `ai/cc/p1-integration` @ `f4b2c29` (CS-01..06 + CS-18a). **Deps mới: không** (`tokio::task::spawn_blocking` / `time::timeout` / `sync::oneshot` / `select!` đã có qua workspace `tokio` `rt-multi-thread`+`macros`).
- **Gate (DECISIONS #28):** chạm `ui/` ⇒ `feature.md` + `ui-ux.md` + `design-review.md` `VERDICT: APPROVED` trước khi code. Copy/testid đã pin trong test là frozen; ui-ux chỉ được tinh chỉnh phần chưa pin.

## Sự thật đã kiểm (kube-client 5.0.0, Claude xác nhận + probe chạy thật trên Windows)

1. Exec chạy **đồng bộ** trong `kube::Client::try_from(config)`: `auth_layer` → `Auth::try_from` → `auth_exec` → `Command::output()`; `rustls_client_config` gọi `exec_identity_pem` → exec **lần nữa** (lỗi bị nuốt). `Config::from_custom_kubeconfig` **không** exec. Probe: `try_from` trong `spawn_blocking` dựng client OK (tower `Buffer` spawn được từ blocking pool).
2. Không có handle tiến trình con ⇒ Cancel/timeout = **ngừng chờ**; plugin sống tới khi tự thoát.
3. **Lỗ rò có sẵn (fix trong change này):** `AuthError::AuthExecRun` Display = `auth exec command '{cmd:?}' failed …: {out:?}` — `Command` Debug chứa **argv + env** (gồm `env` trong kubeconfig, `KUBERNETES_EXEC_INFO`) và `Output` chứa **stdout/stderr** của plugin. `client.rs` hiện `format!("…{e}…")` thẳng vào `K8xError::Auth` → lên UI/CLI. Probe xác nhận marker stdout xuất hiện trong lỗi.
4. Refresh token (`RefreshableToken::Exec::to_header`) chạy exec trong `spawn_blocking` của kube lúc request — **ngoài phạm vi** (xem Lệch #2).
5. Windows GUI không console: plugin hỏi stdin (interactive) treo tới timeout; plugin mở trình duyệt chạy được.

## Lệch có chủ đích

1. **Cancel = bỏ chờ, không kill plugin** (sự thật #2). Kết quả về muộn bị bỏ, **không bao giờ** vào `AppState`. Tài nguyên chặn bằng `BuildLimiter` (trần toàn cục thread blocking còn sống, kể cả đã bỏ).
2. **`auth-wait` chỉ lúc connect.** Login bật lại khi refresh token (giữa `/version`/list/watch) không hiện `auth-wait`; vẫn bị chặn bởi timeout sẵn có (10 s / 30 s) với hint "pending exec-plugin login". → câu hỏi mở Q1.
3. **`/version` vẫn KHÔNG gate `Connected`** (giữ CS-18a Lệch #1): connect vẫn không I/O mạng; gộp probe vào connect làm đổi hành vi frozen CS-05 và có thể bật login lần 2. → Q3.
4. **Timeout do Rust quyết** (120 s). Countdown UI chỉ hiển thị; UI **không** tự timeout (về 0:00 thì chờ Rust trả `auth`).
5. **Limiter đếm mọi lần dựng client** (không chỉ context exec) — đơn giản, dựng client không-exec xong tức thì.
6. **Progress chỉ có 1 phase** `awaitingCredentials`, chỉ phát khi context dùng plugin (không `readingConfig`/`ready` — `ready` trùng với invoke resolve). Enum additive.
7. **`cluster_connect` TS không đổi chữ ký** (`window` inject); `clusterConnect(context)` trong `bindings.ts` byte-identical (đã kiểm khi regen).

## Frozen interfaces

### Rust — `crates/k8x-kube/src/auth/mod.rs` (Zone A, mới; stub đã commit)

```rust
pub const DEFAULT_CONNECT_TIMEOUT: Duration = Duration::from_secs(120);
pub const MAX_PENDING_CLIENT_BUILDS: usize = 4;
pub const MAX_PLUGIN_NAME_LEN: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ConnectPhase { AwaitingCredentials }                 // wire: "awaitingCredentials"

#[derive(Debug, Clone)]                                       // Clone shares the counter
pub struct BuildLimiter { /* Arc<AtomicUsize>, cap */ }
impl BuildLimiter {
    pub fn new(cap: usize) -> Self;
    pub fn cap(&self) -> usize;
    pub fn in_flight(&self) -> usize;                         // alive blocking builds, incl. abandoned
}

#[derive(Debug, Clone)]
pub struct ConnectOptions { pub timeout: Duration, pub limiter: BuildLimiter }
impl Default for ConnectOptions { /* DEFAULT_CONNECT_TIMEOUT, BuildLimiter::new(MAX_PENDING_CLIENT_BUILDS) */ }

pub fn credential_plugin(kc: &Kubeconfig, context: &str) -> Option<String>;
pub async fn connect_kubeconfig<F>(kc: Kubeconfig, context: Option<&str>, opts: &ConnectOptions, on_phase: F)
    -> Result<ClusterConnection, K8xError>
where F: FnMut(ConnectPhase) + Send;
```

**`credential_plugin`:** context → `user` → `exec.command`, hoặc `auth-provider` `name == "gcp"` có `config["cmd-path"]`. Basename (tách theo `/` **và** `\`), giữ `char::is_ascii_graphic`, ≤ 64 ký tự; rỗng / không plugin / context lạ → `None`. Thuần, không I/O.

**`connect_kubeconfig` (thứ tự frozen):**
1. Resolve context (`None` → `current_context`; thiếu → `Auth` như `client.rs` hiện tại); context không tồn tại → `Auth` "context `<x>` not found in kubeconfig — available: [...]" (**trước** khi lấy permit).
2. `kube::Config::from_custom_kubeconfig(kc, &opts{context})` (async, không exec) → lỗi qua `map_config_error` hiện có.
3. `plugin = credential_plugin(&kc, ctx)` (tính trước bước 2 vì `kc` bị move).
4. Lấy permit: `in_flight < cap` (CAS) → guard RAII; đầy → `Auth` chứa **`pending`**, không spawn gì.
5. `if plugin.is_some() { on_phase(AwaitingCredentials) }` — đúng 1 lần.
6. `tokio::time::timeout(opts.timeout, spawn_blocking(move || { let _permit = guard; kube::Client::try_from(config) }))` — **permit move vào closure** (nhả khi `try_from` trả về, không phải khi waiter bỏ).
7. Elapsed → `Auth` (bảng lỗi); `JoinError` → `Auth` tĩnh; `Ok(Err(e))` → `map_client_build_error`; `Ok(Ok(client))` → `ClusterConnection::from_client(client, ctx)`.
8. Cancel-safe: drop future ở bất kỳ `.await` nào không để lại connection; permit vẫn theo thread blocking.

**Bảng lỗi (`K8xError::Auth`; chuỗi in đậm = frozen, test kiểm; phần còn lại theo D7):**

| Trường hợp | Thông điệp |
|---|---|
| limiter đầy | `too many credential logins still **pending** (max <cap>) — finish or close the open browser login, then retry` |
| timeout | `**timed out after <N>s** waiting for credentials from exec plugin \`<plugin>\` — finish the browser/MFA login, then Reconnect; plugins that prompt in a terminal cannot be answered by k8x: log in once in a terminal first` (`<N>` = giây làm tròn lên; context không plugin: `…building the client for context \`<ctx>\``) |
| `AuthError::AuthExecStart` (`NotFound`) | `exec plugin \`<plugin>\` not found — install it and make sure it is on **PATH** for k8x (apps started from the desktop may not see your shell PATH), then Reconnect` (io khác: `…could not be started…`, không kèm io message) |
| `AuthError::AuthExecRun` | `exec plugin \`<plugin>\` failed (**exit code <n>**) — run it in a terminal to see its output, then Reconnect` (`code()` = `None` → `exit code unknown`) |
| `AuthError::AuthExecParse` / `ExecPluginFailed` | `exec plugin \`<plugin>\` returned no usable credentials — check the plugin version and its apiVersion` |
| `kube::Error::Auth(_)` khác | `credential setup failed for context \`<ctx>\` — check the user entry in kubeconfig, then Reconnect` (tĩnh) |
| `kube::Error` khác (TLS/URL) | giữ thông điệp hiện tại của `client.rs`, **cắt 160 ký tự** |

**Bất biến:** không thông điệp nào chứa argv, env, stdout/stderr của plugin, token, hay `Display`/`Debug` của `AuthError`. Chỉ được chứa: tên plugin đã sanitize, exit code, tên context, timeout, cap.

### Rust — `crates/k8x-kube/src/client.rs` (Zone A; stub đã commit)

```rust
impl ClusterConnection {
    pub async fn connect(context: Option<&str>) -> Result<Self, K8xError>;          // giữ chữ ký (CLI)
    pub async fn connect_with<F>(context: Option<&str>, opts: &auth::ConnectOptions, on_phase: F)
        -> Result<Self, K8xError> where F: FnMut(auth::ConnectPhase) + Send;
}
```
`connect_with` = `Kubeconfig::read()` (`map_read_error`) → `auth::connect_kubeconfig`. Implementer chuyển `connect` thành `connect_with(context, &ConnectOptions::default(), |_| {})` và **xoá** đường `try_from` + `format!("{e}")` cũ (fix rò rỉ cho CLI). `k8x-cli` không đổi.

### Rust — `crates/k8x-core/src/pending.rs` (Zone B, mới; stub đã commit)

```rust
pub type ConnectTicket = u64;
pub struct PendingConnects<H> { /* HashMap<(window_label, context_key), (ticket, H)>, next_ticket */ }
impl<H> PendingConnects<H> {
    pub fn new() -> Self;
    pub fn begin(&mut self, window_label: &str, context_key: &str, handle: H) -> (ConnectTicket, Option<H>);
    pub fn cancel(&mut self, window_label: &str, context_key: &str) -> Option<H>;
    pub fn finish(&mut self, window_label: &str, context_key: &str, ticket: ConnectTicket) -> bool;
    pub fn remove_window(&mut self, window_label: &str) -> Vec<H>;
    pub fn len(&self) -> usize;  pub fn is_empty(&self) -> bool;
}
```
`context_key` = tên context yêu cầu, `""` = current-context. Tối đa 1 attempt/khoá (begin trên khoá bận trả handle bị thay). Ticket đơn điệu, không tái dùng. `finish` chỉ xoá khi ticket còn là ticket đang đăng ký.

### Rust — `crates/k8x-app` (Zone B; stub đã commit, bindings đã regen)

```rust
// ipc_error.rs — additive
IpcError::Cancelled { message: String }                       // wire: { kind: "cancelled", message }

// connect.rs (mới)
#[derive(Debug, Clone, Serialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct ClusterConnectProgress { pub context: Option<String>, pub phase: ConnectPhase, pub timeout_secs: u32 }
pub const CLUSTER_CONNECT_PROGRESS_EVENT: &str = "cluster-connect-progress";   // = <… as Event>::NAME
pub async fn stop_window_connects(app: &tauri::AppHandle, window_label: &str);

// commands.rs
pub async fn cluster_connect(window: WebviewWindow, state: State<'_, AppState>, context: Option<String>)
    -> Result<ClusterDto, IpcError>;                          // TS: clusterConnect(context) — unchanged
pub async fn cluster_connect_cancel(window: WebviewWindow, state: State<'_, AppState>, context: Option<String>)
    -> Result<(), IpcError>;                                  // TS: clusterConnectCancel(context)

// state.rs — implementer thêm
pub connect_limiter: k8x_kube::auth::BuildLimiter,            // BuildLimiter::new(MAX_PENDING_CLIENT_BUILDS)
pub pending_connects: tokio::sync::Mutex<k8x_core::PendingConnects<tokio::sync::oneshot::Sender<()>>>,
```

**Command rules `cluster_connect`:**
1. `validate_arg(context)` như cũ. `key = context.as_deref().unwrap_or("")`, `label = window.label()`.
2. `(tx, rx) = oneshot::channel::<()>()`; lock `pending_connects` → `begin(label, key, tx)`; `drop(superseded)` (attempt cũ nhận `rx` lỗi → `Cancelled`).
3. `on_phase` = emit `ClusterConnectProgress { context: context.clone(), phase, timeout_secs }` **`emit_to(label)`**, best-effort (bỏ qua lỗi emit). `timeout_secs = u32::try_from(DEFAULT_CONNECT_TIMEOUT.as_secs())` (fallback `u32::MAX`).
4. `tokio::select! { biased; _ = rx => Cancelled, r = ClusterConnection::connect_with(context, &ConnectOptions { timeout: DEFAULT_CONNECT_TIMEOUT, limiter: state.connect_limiter.clone() }, on_phase) => r }` — `rx` `Ok` hoặc `Err` đều = huỷ.
5. Lock `pending_connects`; `current = finish(label, key, ticket)`. `!current` → drop connection (nếu có), trả `Cancelled`. Lỗi → `IpcError::from`. Thành công **và** `current` → **vẫn giữ lock `pending_connects`**, insert vào `connections` (logic replace + dọn watch như cũ).
6. **Thứ tự lock:** `pending_connects` → `connections` → (nhả) → `watches`. Không path nào lấy `pending_connects` khi đang giữ lock khác.
7. Không bao giờ log `context` kèm lỗi auth chi tiết; không log gì từ plugin.

Thông điệp `Cancelled`: ``connect to `<ctx>` was cancelled`` / `connect to the current context was cancelled`.

**`cluster_connect_cancel`:** validate (`Some` → `validate_arg`); lock → `cancel(label, key)`; drop handle; luôn `Ok(())` (idempotent). Chỉ huỷ attempt **của chính window gọi**.

**Dọn theo window:** `lib.rs` gọi `connect::stop_window_connects(&app, &label)` ở **cả** `PageLoadEvent::Started` và `WindowEvent::Destroyed` (cạnh `stop_window_watches`): `remove_window(label)` → drop mọi sender.

### TypeScript — `ui/src/lib/api.ts` (stub đã commit)

```ts
export type ConnectProgress = ClusterConnectProgress_Serialize;   // { context: string|null, phase: ConnectPhase, timeoutSecs: number }
export async function connect(context?: string, onProgress?: (p: ConnectProgress) => void): Promise<ClusterDto>;
export async function cancelConnect(context?: string): Promise<void>;   // NEVER rejects
```
Tauri: có `onProgress` ⇒ `events.clusterConnectProgress.listen` **trước**, rồi `commands.clusterConnect`; chỉ chuyển payload có `context === (context ?? null)`; unlisten khi settle (resolve/reject). Lỗi rethrow nguyên `IpcError`. `cancelConnect` → `commands.clusterConnectCancel(context ?? null)`, nuốt mọi lỗi. Mock: `connect` như cũ (không progress), `cancelConnect` resolve ngay.

### TypeScript — `ui/src/lib/shell/authWait.ts` (stub đã commit)

```ts
export const AUTH_WAIT_GRACE_MS = 800;
export function formatCountdown(remainingMs: number): string;   // "m:ss", giây làm tròn LÊN; ≤0/NaN → "0:00"
```

### App wiring — `ui/src/App.tsx` (test: `App.authwait.test.tsx`; mọi test App cũ giữ xanh **không sửa**)

1. `connectAnd` gọi `connect(name, onProgress)`. Progress hợp lệ = cùng attempt (seq token) **và** `p.context === name` **và** `p.phase === "awaitingCredentials"`; khác → bỏ qua (forward-compat).
2. Nhận progress → ghi `{ since: Date.now(), timeoutSecs }`; sau **800 ms** (nếu vẫn đang connecting attempt đó) banner chuyển auth-wait. Connect xong trước 800 ms → không bao giờ hiện.
3. Banner auth-wait (trong `data-testid="banner-pill"`, `role="status"`): text **`Waiting for browser login… (exec plugin/MFA)`** + tên context + `<span data-testid="auth-wait-countdown">` = `formatCountdown(since + timeoutSecs*1000 − now)` cập nhật mỗi giây + `<button data-testid="connect-cancel">Cancel</button>` (tên accessible đúng "Cancel").
4. **Cancel:** `void cancelConnect(name)`; bump seq (bỏ kết quả về muộn); `connecting=null`, auth-wait=null, `selected=""` (picker về placeholder để chọn lại được); banner **`No cluster`**; không `Disconnected`, không error frame.
5. Reject `{ kind: "cancelled" }` (không do user bấm — superseded/reload) → như (4) trừ việc gọi `cancelConnect`. `describeViewError` thêm nhánh `cancelled` (không render frame).
6. Reject `auth` (gồm timeout Rust) → đường `Disconnected` + Reconnect hiện có (CS-18a) — auth-wait biến mất.
7. Chọn context **khác** khi đang connecting → `void cancelConnect(prev)` **trước** `connect(new)`. Cùng tên → **không** gọi cancel (Rust supersede theo khoá; tránh race cancel đến sau connect mới).
8. Statusbar khi auth-wait: `● waiting for login…` (không pin test).
9. Không persist gì; không ghi kubeconfig/current-context (DECISIONS #29).

## Threat model (Zone A/B)

| Nguồn | Tin cậy | Rủi ro | Biện pháp |
|---|---|---|---|
| kubeconfig (`exec.command/args/env`, gcp `cmd-path`) | user-owned, có thể chứa secret trong args/env | rò argv/env/stdout qua lỗi (lỗ có sẵn #3) | bảng lỗi tĩnh, chỉ basename sanitize + exit code; test marker argv/env/stdout/stderr/token |
| stdout/stderr plugin | không tin | token / output lẫn vào lỗi/log | không bao giờ format `AuthError`; không log; token chỉ trong `kube::Client` (SecretString của kube) |
| tên plugin hiển thị | từ file user | bidi/control/ANSI trên banner | `is_ascii_graphic`, ≤ 64 |
| IPC `context` (connect/cancel) | webview, không tin | chuỗi dài/rỗng, huỷ attempt window khác | `validate_arg ≤ 253`; khoá theo `window.label()` do Tauri cấp (không từ payload) |
| thread blocking bị bỏ | — | cạn blocking pool / mở nhiều trình duyệt | `BuildLimiter` cap 4 toàn cục, permit nhả khi plugin thoát; Cancel/Retry không vượt cap |
| reload/đóng window giữa lúc chờ | — | connection mồ côi trong `AppState` | `stop_window_connects` + `finish(ticket)` dưới lock trước khi insert |
| race cancel ↔ hoàn tất | — | connection bị huỷ vẫn được đăng ký | `finish` + insert trong cùng lock `pending_connects` |
| event `cluster-connect-progress` | Rust → UI | lộ thông tin sang window khác | `emit_to(label)`; payload chỉ tên context/phase/số giây |
| kubeconfig | — | ghi/đổi current-context | chỉ đọc (DECISIONS #29) |

Không shell-out mới (exec do kube chạy theo kubeconfig như kubectl). Không dependency mới.

## Test strategy (đã commit `[red]`)

- **Fake plugin, không Python:** test viết script vào `env!("CARGO_TARGET_TMPDIR")/cs18b-plugins/`: Windows `.cmd` (`@echo off` + `echo <json>` / `ping -n 3 127.0.0.1 >nul` / `exit /b 7`; Rust std chạy `.cmd` qua `cmd.exe`, args chỉ chữ-số-gạch nên an toàn với kiểm tra batch-arg), Unix `.sh` + `chmod 755`. Kubeconfig = YAML trong bộ nhớ (`Kubeconfig::from_yaml`), `interactiveMode: Never`, server `https://127.0.0.1:1` (không bao giờ dial). Không `~/.kube`, không env var (`set_var` là `unsafe` ở edition 2024).
- Mỗi test tự dựng runtime + `shutdown_background()` (drop runtime chờ blocking task). Đo thời gian tại chỗ `await` trả về.
- UI: `App.authwait.test.tsx` mock `connect` (promise điều khiển + bắt `onProgress`) và `cancelConnect`; fake timers bật **sau** render đầu. `api.connect.test.ts` mô phỏng Tauri (`__TAURI_INTERNALS__` + mock `./bindings`).

## Evidence plan (04-evidence.md)

- EVD-cs-18b-1: kind (`just kind-up`) + user exec fake (script `ping`/`sleep` 30 s) trong **bản sao** `.tmp/kubeconfig` → banner auth-wait + countdown + Cancel → `No cluster` (screenshot).
- EVD-cs-18b-2: cùng setup, timeout rút ngắn **chỉ trong build debug thủ công không commit** hoặc chờ đủ 120 s → `Disconnected` + Reconnect + thông điệp không chứa argv (screenshot).
- EVD-cs-18b-3: log `just check` / `just ui-check` / `just guard` thật.

## Câu hỏi mở cho architect (không chặn — mặc định = phương án đã freeze)

- **Q1** Hiện `auth-wait` cả khi refresh token bật login lại (giữa watch/list)? Mặc định: **không** ở CS-18b; cần hook vào `RefreshableToken` của kube (không có API) ⇒ change riêng.
- **Q2** Ép `interactive_mode = Never` (chỉ trong bộ nhớ, không ghi file) cho app GUI để plugin cần stdin fail nhanh thay vì treo 120 s? Đổi hành vi kubelogin (mất `stderr` inherit). Mặc định: **không**; set `KUBE_RS_UNSTABLE_CREATE_NO_WINDOW` cũng không (cần `set_var` = `unsafe`).
- **Q3** Gộp `/version` vào connect làm probe reachability? Mặc định: **không** (Lệch #3).
- **Q4** Cancel phạm vi window gọi (mặc định) hay toàn cục theo context?
- **Q5** Timeout 120 s đọc từ settings (CS-07) — giữ hằng số tới khi CS-07 có engine.
- **Q6** `map_config_error` / `map_read_error` vẫn `Display` `KubeconfigError` (đường file/parse, không phải output plugin) — rà lại cùng follow-up L1/L2 của CS-18a trước CS-10.
