# Design: IPC Contract — catalog command/event Rust (`k8x-app`) ↔ UI

> **Trạng thái:** **v1.0 — APPROVED (Claude review 2026-11-11, §11 chốt các câu hỏi §10)** · **Ngày:** 2026-11-11 · **Tác giả:** designer agent (OpenCode) theo design gate (DECISIONS #28)
> **Vai trò:** doc **nền dùng chung** — catalog duy nhất về bề mặt IPC cho mọi change UI/IPC từ CS-05. Doc per-change chỉ được **trích dẫn** catalog này; thêm command/event mới = sửa doc này trong cùng PR (O10).
> **Nguồn:** code THẬT tại commit hiện hành — `crates/k8x-app/src/lib.rs`, `ui/src/lib/bindings.ts`, `crates/k8x-core/src/{error,id,risk,redact}.rs`, `crates/k8x-kube/src/{resources.rs,kubeconfig/mod.rs}`, `crates/k8x-app/capabilities/default.json`, `crates/k8x-app/tauri.conf.json` · interface **frozen**: `openspec/changes/cs-05-ipc-ui-pods/{design,proposal,tasks}.md` · quyết định: [`reviews/2026-11-11-foundation-review.md`](./reviews/2026-11-11-foundation-review.md) §5 (doc này đáp ứng từng gạch đầu dòng) · [`ARCHITECTURE.md`](../ARCHITECTURE.md) §5/§8/§9 · [`PLAN.md`](../PLAN.md) ADR-003/007/008/009/010 · [`TASKS.md`](../TASKS.md) CS-05..CS-14 · [`windowing-panels.md`](./windowing-panels.md) · [`terminal-ui-mapping.md`](./terminal-ui-mapping.md).
> **Liên quan:** command ID phía UI (palette/keybinding) định nghĩa trong [`ui-shell.md`](./ui-shell.md) §6 — **không** phải tên IPC.

**Chú giải trạng thái:**

| Nhãn | Nghĩa |
|---|---|
| ✅ **ĐÃ CÓ** | đã nằm trong code tại thời điểm viết (đường dẫn file kèm theo) |
| 🧊 **FROZEN (CS-05)** | interface đã đóng băng trong `openspec/changes/cs-05-ipc-ui-pods/design.md` — **chưa implement**, không được đổi tên/shape |
| 🔜 **DỰ KIẾN (CS-nn)** | khung catalog theo foundation-review §5 "Catalog theo CS"; tên/shape chính xác do design.md của từng CS chốt, nhưng phải tuân quy ước doc này |

---

## 1. Bề mặt hiện tại (sự thật trong code)

- ✅ Command duy nhất: `app_info() -> AppInfo` (`crates/k8x-app/src/lib.rs`; binding `commands.appInfo()` trong `ui/src/lib/bindings.ts`).
- ✅ Event duy nhất: `app-ready`, payload `AppReady { version }` — tauri-specta sinh tên event **kebab-case từ tên struct** (`AppReady` → `app-ready`, xem `bindings.ts` dòng 13).
- ✅ Wire types đã derive `specta::Type`: `ContextInfo` (`crates/k8x-kube/src/kubeconfig/mod.rs` — commit `dca2162`, Zone A). **Chưa** derive: `PodRow` (`crates/k8x-kube/src/resources.rs` — CS-05 bước 2).
- ❌ Chưa tồn tại: `ui/src/lib/api.ts`, `mock-data.ts`, `components/` (CS-05 bước 5); `AppState`, `IpcError`, `commands.rs`, `state.rs` trong `k8x-app` (CS-05 bước 3); crate `k8x-term`/`k8x-intent`; PTY/portable-pty/alacritty trong workspace.
- Capability: `core:default`, chỉ window label `main` (`crates/k8x-app/capabilities/default.json` — Zone A). CSP: `connect-src 'self' ipc: http://ipc.localhost` (`tauri.conf.json`).

## 2. Quy ước đặt tên — 3 namespace tách bạch

(chốt theo foundation-review §5; **cấm** lẫn lộn)

| Namespace | Dạng | Ví dụ | Nơi dùng |
|---|---|---|---|
| **IPC command** | snake_case `domain_verb[_object]` = tên fn Rust `#[tauri::command]` | `cluster_list_contexts`, `resource_list_pods` | chuỗi `invoke`; TS gọi `commands.clusterListContexts()` do tauri-specta sinh |
| **Command registry ID** (UI) | `domain.verb` camelCase | `workbench.popOut`, `workload.restart` | palette/keybinding/plugin (C2) — map tới ≥1 IPC command; **không bao giờ** dùng làm tên `invoke` — `ui-shell.md` §6 |
| **Event** | ký tự hợp lệ Tauri 2: `[A-Za-z0-9-/:_]` — **không có `.`** | `watch-batch`, `app-ready` | `emit`/`listen`; tên do tauri-specta sinh |

- **Cấm** `invoke("cluster.connect")` kiểu dotted; **cấm** import `@tauri-apps/api` ngoài `ui/src/lib/api.ts` — adapter duy nhất (DECISIONS #14; CS-05 design.md mục TypeScript).
- Tên command đã ship là **frozen** (C2): không rename, không đổi shape breaking (§3).
- **Event naming — chốt dạng chính:** dùng **default của tauri-specta: kebab-case theo tên struct** (`WatchBatch` → `watch-batch`, `ClusterChanged` → `cluster-changed`, `ConfigChanged` → `config-changed`, `WindowState` → `window-state`). Cơ sở: `app-ready` đang hoạt động đúng như vậy (✅ code thật). Dạng prefix `k8x://watch-batch` (đề xuất thay thế trong foundation-review §2/§5) **chỉ dùng nếu** spike nhỏ xác nhận tauri-specta rc.26 hỗ trợ override tên event bằng attribute — xem §10 câu 1. Mọi tên event chứa `.` kiểu `k8x://watch.batch` (ARCHITECTURE §5.1/§5.3, windowing §3 hiện tại) là **không hợp lệ trong Tauri 2** và phải được sửa trong các doc đó (foundation-review §2 BLOCKER; việc sửa ARCHITECTURE do Claude làm — ngoài phạm vi file của doc này).

## 3. Versioning & tiến hoá

(chốt theo foundation-review §5)

1. **Bỏ envelope `{v, ...}`** của ARCHITECTURE §5.1 — CS-05 frozen không có field `v`; không thêm version field vào payload.
2. Chỉ thay đổi **additive**: field mới phải là `Option` (Rust) / optional (TS); enum variant mới được thêm.
3. Breaking change = command **mới** hậu tố `_v2` (command cũ giữ nguyên cho đến khi bỏ theo deprecation policy); event breaking = event mới.
4. **CI drift `bindings.ts` là trọng tài:** `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` (CS-05 tasks.md §Verification); cấm viết type TS tay cho payload IPC (ARCHITECTURE §5.1).
5. UI xử lý union `IpcError` với **nhánh default** — variant mới từ Rust không được làm vỡ UI (foundation-review §5).

## 4. Kiểu & casing

| Quy tắc | Chi tiết | Nguồn |
|---|---|---|
| Struct wire | `#[serde(rename_all = "camelCase")]` + `specta::Type` | `ContextInfo`, `PodRow`, `AppInfo` (✅ code); CS-05 design |
| Enum tag | **camelCase** cho mọi enum wire mới (`#[serde(tag = "kind", rename_all = "camelCase")]`) | `IpcError` frozen: `"k8s"`, `"notFound"` |
| **Ngoại lệ tường minh** | `Risk` serialize **kebab-case** (`"read-only"`, `"mutating"`, `"destructive"`) — đã có test (`crates/k8x-core/src/risk.rs`), giữ nguyên, không "sửa cho đều" | foundation-review §5 |
| `clusterId` | wire là **`string` = context name** (CS-05 frozen dùng `String`). Newtype `ClusterId` (`crates/k8x-core/src/id.rs`) **chưa derive specta**; sau này derive transparent thì wire không đổi | foundation-review §5 |
| Thời gian | wire dùng **RFC3339 string** (`createdAt`) — thêm additive vào `PodRow` ở CS-06; `ageSecs` (frozen) giữ, UI tính age từ `createdAt` khi có để bảng live không stale | foundation-review §5; `resources.rs` (hiện `age_secs` tính từ `Timestamp::now()`) |
| `PodRow` identity | thiếu `uid`/`resourceVersion` — cần cho patch theo UID trong `watch-batch` (ARCHITECTURE §4.2) → thêm **additive ở CS-06** | foundation-review §5 |
| Nơi đặt wire types | **Mặc định cho type mới:** DTO + enum lỗi đặt ở crate **không link tauri** (`k8x-core`/`k8x-kube`), `k8x-app` chỉ re-export — vì `k8x-app` không có test target (tauri#14580). **CS-05 (frozen) giữ nguyên** `IpcError` ở `crates/k8x-app/src/ipc_error.rs`: test `crates/k8x-core/tests/wire.rs` import `k8x_app_lib` qua dev-dependency và đã chạy được trên Windows (probe `probe_link_k8x_app` pass) — *không* phải lỗi spec (Claude kiểm chứng 2026-11-11, bác bỏ foundation-review §5 điểm này). Chuyển chỗ = refactor riêng sau CS-05 | Claude review §11 |

## 5. Type catalog

### 5.1 Types đã có / frozen

| Type | Shape (wire camelCase) | Trạng thái | Nguồn |
|---|---|---|---|
| `AppInfo` | `{ name: string, version: string, scaffold: boolean }` | ✅ ĐÃ CÓ | `crates/k8x-app/src/lib.rs`; `bindings.ts` |
| `AppReady` | `{ version: string }` (event `app-ready`) | ✅ ĐÃ CÓ | như trên |
| `ContextInfo` | `{ name, current: boolean, cluster, server?: string, namespace?: string, user?: string }` — **không bao giờ** chứa token/client-key/CA (chỉ tên tham chiếu) | ✅ ĐÃ CÓ (derive specta ✅; chưa expose qua IPC — CS-05) | `crates/k8x-kube/src/kubeconfig/mod.rs` (doc comment: "the ONLY shape that leaves this module") |
| `PodRow` | `{ name, namespace, ready: "n/m", status, restarts: u32, ageSecs?: i64, ip?: string, node?: string }` | ✅ ĐÃ CÓ trong `k8x-kube` (derive specta 🔜 CS-05 bước 2); **không đổi ở CS-06** — `uid`/`resourceVersion`/`createdAt` nằm trong envelope `PodUpsert` của `watch-batch` (test CS-05 dựng `PodRow` literal — §12) | `crates/k8x-kube/src/resources.rs`; foundation-review §5 |
| `IpcError` | union tag `kind`: `{kind:"auth", message}` · `{kind:"config", path, message}` · `{kind:"k8s", code: u16, reason, hint}` · `{kind:"notFound", message}` · `{kind:"invalid", message}` | 🧊 FROZEN (CS-05) — placement xem §4 | CS-05 design.md; mã HTTP từ `K8sErrorCode` (`crates/k8x-core/src/error.rs`, serialize số: 401/403/404/409/410/429/500/0) |
| `ClusterDto` | `{ id: string, contextName: string, defaultNamespace: string }` — `id` = context name | 🧊 FROZEN (CS-05) | CS-05 design.md |

`IpcError` map 1-1 từ `K8xError` (`crates/k8x-core/src/error.rs`) qua `impl From` (CS-05 design): `K8s{code,reason,hint}` → `k8s`; `Auth(_)` → `auth`; `Config{path,message}` → `config`; `IpcValidation(_)` → `invalid`; mapping của `PolicyDenied` **chưa định nghĩa** trong CS-05 — §10 câu 2.

**Lộ trình variant `IpcError`** (🔜 — additive, UI luôn có nhánh default): `policyDenied`, `forbidden { verb, resource }` (D6 — hiển thị quyền thiếu), `cancelled`, `timeout`, `unsupported`; `invalid` thêm `field?` (D7). **Không bao giờ** mang body request/token trong lỗi (foundation-review §5; `docs/agent/00-rules.md`).

### 5.2 Types dự kiến (khung — từng CS chốt shape)

| Type | Shape dự kiến | CS | Nguồn |
|---|---|---|---|
| `PodDelta` / `WatchBatch` / `WatchStatus` | event `watch-batch` `{ clusterId, subscriptionId, gvr: "v1/pods", seq, deltas: PodDelta[], status: WatchStatus \| null }`; `PodDelta` tag `op`: `resyncStart` · `upsert {uid, resourceVersion, createdAt, row: PodRow}` · `delete {uid}` · `resyncDone`; `WatchStatus` tag `state`: `syncing` · `live` · `reconnecting {attempt}` · `tooLarge {count, limit}` · `failed {error: IpcError}` · `stopped` | 🧊 FROZEN (CS-06) | `openspec/changes/cs-06-live-table/design.md`; `crates/k8x-core/tests/wire_watch.rs` |
| `ServerVersion` | `{ gitVersion: string }` — đã sanitize ở Rust (chỉ ASCII graphic, ≤ 64 ký tự); mọi field build khác của `/version` bị bỏ | 🧊 FROZEN (CS-18a) | `openspec/changes/cs-18a-shell-foundation/design.md`; `crates/k8x-core/tests/wire_version.rs` |
| `LogsStartRequest` / `LogsHandle` / `LogEvent` / `LogStatus` / `LogLine` / `PodContainers` | request `{clusterId, namespace, pod, container, previous, follow, tailLines?, sinceSeconds?}`; handle `{sessionId: "l-<n>"}`; Channel payload tag `kind`: `lines {seq, lines: {ts?, text}[], bytes}` · `status {seq, status}`; `LogStatus` tag `state`: `live` · `ended {reason: "eof"\|"stopped"}` · `failed {error: IpcError}`; `PodContainers {containers: {name, kind: "main"\|"init"\|"ephemeral", restartCount}[], defaultContainer?}` | 🧊 FROZEN (CS-15) | `openspec/changes/cs-15-logs-viewer/design.md`; `crates/k8x-core/tests/wire_logs.rs` |
| `PodUsage` / `PodUsageList` / `PodUsageSummary` / `UsageFigures` / `ResourceAmounts` / `Percentages` / `MetricsSample` / `MetricsListState` / `UnavailableReason` / `PodUsageListRequest` | `PodUsage {namespace, name, source: "metricsServer", sample, containers: {name, role: "main"\|"sidecar", figures}[], total: UsageFigures, truncated}`; `UsageFigures {usage, requests, limits: {cpuMillis, memoryBytes}, pctOfRequest, pctOfLimit: {cpu, memory}}` (mọi số `number \| null`, không bao giờ 0 giả); `MetricsSample` tag `state`: `available {timestamp, windowSecs?, ageSecs}` · `unavailable {reason, hint}`; `UnavailableReason`: `metricsApiUnavailable`·`forbidden`·`podTooNew`·`podNotRunning`·`noSample`·`stale`·`timeout`·`tooLarge`·`invalidResponse`·`error` (additive); `PodUsageList {source, state: available \| unavailable{reason,hint}, items: {namespace, name, usage, sample}[], truncated}`; request `{clusterId, namespace?, allNamespaces, labelSelector?}` | 🧊 FROZEN (CS-17) | `openspec/changes/cs-17-pod-metrics/design.md`; `crates/k8x-core/tests/wire_metrics.rs` |
| `SessionInfo` | `{ sessionId, kind: "localShell"\|"podExec"\|…, clusterId?, state: live\|reconnecting\|ended\|detached, inputOwner? }` | 🔜 CS-10/11 (logs CS-15 dùng `LogsHandle` — §15) | foundation-review §5 + §3 BLOCKER (`SessionKind::{LocalShell, PodExec}`); ui-shell §4.2 |
| Config types | `SettingsSnapshot {values, modified, warnings, writable}`, `SettingsPatch`, `SettingKey` (3 key) | 🧊 FROZEN (CS-07, §31) | foundation-review §5; ARCHITECTURE §7 |

## 6. Command catalog theo CS

> Cột "TS": tên binding tauri-specta sinh (`commands.<camelCase>`). Mọi command: args validate tại biên Rust (untrusted — CS-05 threat model); trả `Result<T, IpcError>` trừ khi ghi chú khác.

### 6.1 ✅ ĐÃ CÓ (P0 spike)

| IPC command | TS | Args → Return | Nguồn |
|---|---|---|---|
| `app_info` | `appInfo()` | — → `AppInfo` (không `Result`) | `crates/k8x-app/src/lib.rs` |

### 6.2 🧊 FROZEN — CS-05 (IPC + UI pods)

| IPC command | TS | Args → Return | Ghi chú |
|---|---|---|---|
| `cluster_list_contexts` | `clusterListContexts()` | — → `ContextInfo[]` | không kubeconfig → list rỗng (kubectl parity — `kubeconfig/mod.rs`) |
| `cluster_connect` | `clusterConnect({ context? })` | `context: string?` → `ClusterDto` | `None` = current-context |
| `cluster_disconnect` | `clusterDisconnect({ clusterId })` | `clusterId: string` → `()` | |
| `cluster_list` | `clusterList()` | — → `ClusterDto[]` (không lỗi) | connections đang sống |
| `resource_list_pods` | `resourceListPods({ clusterId, namespace?, labelSelector? })` | → `PodRow[]` | `clusterId` rỗng → `invalid`; không tồn tại → `notFound`, **không tự connect** (CS-05 threat model) |

Không domain logic trong command — chỉ validate + delegate `k8x-kube` (CS-05 design, ARCHITECTURE §5.1).

### 6.3 🔜 DỰ KIẾN — CS-06..CS-13 (khung theo foundation-review §5)

| CS | IPC command | Args → Return (dự kiến) | Ghi chú |
|---|---|---|---|
| CS-06 | `resource_watch_pods` | `request: WatchPodsRequest {clusterId, namespace?, allNamespaces, labelSelector?, fieldSelector?, allowLarge}` → `WatchHandle {subscriptionId}` | 🧊 FROZEN (CS-06); ngưỡng UXR-10 2000 → `status: tooLarge`; cap 8 watch/cluster |
| CS-06 | `resource_unwatch` | `subscriptionId: string` → `()` | 🧊 FROZEN (CS-06); idempotent; `cluster_disconnect` cũng dừng mọi watch của cluster |
| CS-18a | `cluster_server_version` | `clusterId: string` → `ServerVersion` | 🧊 FROZEN (CS-18a); `GET /version` qua client có sẵn, timeout 10 s, lỗi qua `map_kube_error` (không body), `notFound` không tự connect; request/response — không task/event |
| CS-18b | `cluster_connect_cancel` | `context: string?` → `null` | 🧊 FROZEN (CS-18b); huỷ attempt `cluster_connect` đang chờ **của chính window gọi** (khoá `window.label()` + context, `null` = current-context); idempotent; attempt bị huỷ reject `cancelled`; plugin exec không bị kill (kube không có handle) — kết quả bỏ |
| CS-07 | `config_get` / `config_set` / `config_reset` | `()` → `SettingsSnapshot`; `patch: SettingsPatch` → `SettingsSnapshot`; `keys: SettingKey[]` → `SettingsSnapshot` | 🧊 FROZEN (CS-07) — §31; `config_source_of`/`config_schema` hoãn (design §9) |
| CS-08a | `resource_describe_pod` | `clusterId, namespace, pod` → `PodDescribe` | 🧊 FROZEN (CS-08a); riêng pods (generic `resource_describe {gvr}` = command mới ở CS-13a); validate DNS-1123 trước mọi request; `GET pod` timeout 10 s; Secret chỉ tham chiếu; lỗi qua `map_kube_error`, body lạ → lỗi tĩnh — §16 |
| CS-08b | `resource_events` | dự kiến `{clusterId, namespace, kind, name, uid?}` → events đã bound/sanitize | Inspector mục Events; chốt ở design CS-08b. `resource_get` (YAML đầy đủ) chuyển sang CS-09 |
| CS-09 | `resource_dry_run` · `resource_diff` · `resource_apply` | SSA, `fieldManager = "k8x"`, `force=false` mặc định | luồng dry-run→diff→SSA→verify (ARCHITECTURE §4.3); conflict → danh sách field manager, "Force apply" = risk Destructive |
| CS-12 | `resource_delete` · `workload_scale` · `workload_restart` · `auth_can_i` | `auth_can_i` = batch SelfSubjectAccessReview → quyền per verb/resource | D5/D6; confirm theo risk |
| CS-15 | `logs_start` | `request: LogsStartRequest, onEvent: Channel<LogEvent>` → `LogsHandle {sessionId}` | 🧊 FROZEN (CS-15); validate DNS-1123 trước mọi request; cap 8/cluster + 16/window → `invalid`; `notFound` không auto-connect; lỗi API đến qua `status failed`; timestamps luôn bật (UI toggle hiển thị) — §15 |
| CS-15 | `logs_ack` | `sessionId: string, bytes: u32` → `null` | 🧊 FROZEN (CS-15); credit 256 KiB, `bytes` clamp ≤ outstanding; id lạ/đã kết thúc/window khác → no-op |
| CS-15 | `logs_stop` | `sessionId: string` → `null` | 🧊 FROZEN (CS-15); idempotent, chỉ session của window gọi; best-effort `status ended {stopped}` |
| CS-15 | `resource_pod_containers` | `clusterId, namespace, pod` → `PodContainers` | 🧊 FROZEN (CS-15); `GET pod` timeout 10 s; chỉ name/kind/restartCount (lọc DNS-1123, ≤ 64) |
| CS-17 | `resource_pod_usage` | `clusterId, namespace, pod` → `PodUsage` | 🧊 FROZEN (CS-17); `GET pod` + `GET metrics.k8s.io/v1beta1 podmetrics` song song, timeout 10 s mỗi request; lỗi metrics = `sample unavailable` (không phải `Err`); body ≤ 256 KiB; request/response — không task/event (§17) |
| CS-17 | `resource_pod_usage_list` | `request: PodUsageListRequest` → `PodUsageList` | 🧊 FROZEN (CS-17); LIST `podmetrics` theo ns/all-ns (+ `labelSelector`), body ≤ 8 MiB, ≤ 2000 item; chỉ `Err` khi validate/`notFound` (§17) |
| CS-10 | `exec_start(kind: localShell\|podExec, …, channel)` → `SessionInfo` | `kind` bắt buộc — không tiêm shell-integration vào pod exec (foundation-review §3 BLOCKER) | |
| CS-10 | `session_attach(sessionId, channel)` · `session_input` · `session_resize` · `session_detach` · `session_stop` · `session_list` | attach/detach theo `sessionId`, không theo window (W5) | single writer + Take control có audit (windowing §2/§4.4) |
| CS-11 | `portforward_start` / `portforward_stop` | **bind `127.0.0.1` bắt buộc** | windowing §7; PLAN §9.1 |
| CS-24 | `secret_reveal(clusterId, ResourceRef, key)` → `SecretReveal` (`text{value,byteLen}` \| `binary{byteLen}` \| `tooLarge{byteLen}`) | trả **từng key**, có audit không chứa value: mỗi lần gọi không bị throttle ghi đúng 1 dòng JSON vào sink file JSONL bền vững owner-only `secret-reveal.jsonl` trong thư mục audit per-user (`%LOCALAPPDATA%\k8x\audit` trên Windows, `<settings dir>/audit` nơi khác; giới hạn 4 MiB, xoay vòng sang `.1`; field ts/event/window/cluster/namespace/name/key/outcome/byteLen/suppressed; `cluster` rỗng tới khi `resolve_cluster` thành công); ghi audit lỗi → reveal fail closed (lỗi tĩnh, không value) (R-24-0-f/i; `tracing` target `k8x::audit` chỉ là tín hiệu phụ và chỉ phát khi dòng bền vững đã ghi được); field do renderer cung cấp (namespace, name, key) chỉ được ghi nguyên văn khi có dạng hợp lệ của một Secret target, ngược lại ghi hằng `<invalid>` (R-24-0-j) — dòng lớn nhất renderer ép được là 1.020 byte + xuống dòng khi tên context ASCII, 3.550 byte + xuống dòng khi tên context 253 ký tự của chính người dùng là non-ASCII (cả hai có test; dòng có field target sai dạng ≤ 256 byte); rủi ro còn lại được chấp nhận (R-24-0-j): audit có 2 thế hệ 4 MiB nên một record sống qua ít nhất 4 MiB (nhiều nhất 8 MiB) dữ liệu ghi sau nó — với 30 reveal + 1 dòng throttled/window/phút toàn dòng tối đa là ít nhất ~2 giờ 12 phút (nhiều nhất ~4 giờ 25 phút) mỗi window khi tên context ASCII, ít nhất ~38 phút (nhiều nhất ~76 phút) trường hợp xấu nhất non-ASCII; với 16 window đồng thời (R-24-0-g) ít nhất ~8 phút (ASCII) / ~2,4 phút (xấu nhất); 16 chỉ là trần đồng thời — mỗi window mới có nhãn `cw-N` mới và bucket throttle mới, nên renderer mở/đóng window liên tục chỉ bị giới hạn bởi tốc độ mở window cho tới khi có trần toàn tiến trình (CS-H2; audit lớn hơn/ngoài máy là lựa chọn thêm); tên file audit phải là đúng 1 thành phần đường dẫn (L-8); command không lộ qua MCP/ACP nào, descriptor registry khi có phải `agentAllowed:false`, tool list MCP/ACP deny-by-default + test vắng `secret_reveal` (chuyển CS-19/20); cần `window` (CS-23: `resolve_cluster` trước mọi lookup); chỉ nhận `ResourceRef` core `v1` `secrets` có namespace + key `[-._a-zA-Z0-9]{1,253}` (sai → `invalid`, 0 request); value > 64 KiB → `tooLarge`, không phải UTF-8 → `binary`; throttle 30 lần/window/phút chạy **trước** validate (mọi lần gọi đều tính) → `k8s{code:429, reason:"RevealThrottled"}`; mỗi lần gọi đúng 1 audit, riêng window đã bị throttle chỉ 1 dòng `throttled`/window/phút kèm `suppressed` = số lần bị chặn chưa ghi (R-24-0-c); GET 1 lần qua `fetch_capped` (`k8x_kube::secret_reveal::read_secret_key`, cap body 2 MiB, timeout 10 s, lỗi tĩnh không chứa `Status.message`); key không có → `k8s{404}`; 403/404 → `k8s{403|404}`; sau GET khoá lại `connections`, yêu cầu `Arc::ptr_eq` connection + `window_is_bound` trước khi trả value (L-2); đổi chữ ký từ `resourceId` (đề xuất, DECISIONS #44; rulings R-24-0-a..i tạm thời, maintainer phê duyệt theo CS). Trạng thái 24-0: command xong, đã sửa theo Fable review (gồm sink file H-1, R-24-0-i); descriptor registry `secret.reveal` chờ planner (test registry đóng băng) | `openspec/changes/cs-24-config-secret-data/`; thay dòng P1 cũ bên dưới |
| ~~P1~~ | ~~`secret_reveal(resourceId, key)`~~ | không command nào trả `Secret.data` thô trong P1 (foundation-review §5; redaction `crates/k8x-core/src/redact.rs`) |
| P2/P3 | `window_open {cluster?}` (**async**) · `window_layout_get` / `window_layout_set` | multi-window | command tạo window phải async — deadlock Tauri/Windows (foundation-review §2 MAJOR); label/capability = Zone A (§10 câu 4) |

### 6.4 Event catalog

| Event (tên tauri-specta) | Payload | Trạng thái | Phát cho |
|---|---|---|---|
| `app-ready` | `AppReady {version}` | ✅ ĐÃ CÓ | broadcast lúc mount (`lib.rs`) |
| `watch-batch` | `WatchBatch` (§5.2) | 🧊 FROZEN (CS-06) | `emit_to(label window gọi)`; payload luôn có `clusterId` + `subscriptionId`, UI bỏ batch lệch (routing, không phải ranh giới bảo mật — §8.4); ≤ 1 batch/50 ms, ≤ 500 delta |
| `cluster-connect-progress` | `ClusterConnectProgress {context: string?, phase: "awaitingCredentials", timeoutSecs}` | 🧊 FROZEN (CS-18b) | `emit_to(label window gọi)`, ≤ 1 lần/attempt, chỉ khi context dùng exec plugin / gcp `cmd-path`; `context` = tham số `cluster_connect` nguyên văn; `phase` additive (UI bỏ qua giá trị lạ) |
| `cluster-changed` | `{clusterId, state}` (connected/reconnecting/disconnected) | 🔜 CS-06+ | window liên quan; thay `k8x://cluster.changed` của ARCHITECTURE §5.3 |
| `config-changed` | `ConfigChanged {keys: SettingKey[], snapshot: SettingsSnapshot}` | 🧊 FROZEN (CS-07) | broadcast mọi window sau mỗi ghi thành công — §31; không hot reload |
| `window-state` | `{windowId, clusterId?, layout…}` | 🔜 P2/P3 | broadcast đồng bộ multi-window |

Events chỉ cho dữ liệu **nhỏ/thưa** (ARCHITECTURE §5.1); logs/terminal/exec bytes đi qua **Channel** (§7). Các event `agent.*`, `cli.executed`, `audit.written`, `update.available` (ARCHITECTURE §5.3) = P3+, chưa chốt — sẽ vào catalog khi có CS tương ứng.

## 7. Streaming & lifecycle (watch / logs / exec)

### 7.1 Watch (subscribe/unsubscribe)

```mermaid
sequenceDiagram
  participant UI as UI (view mở)
  participant CMD as k8x-app (IPC)
  participant W as Watcher+Reflector (k8x-kube)
  participant C as Coalescer 50ms
  participant API as K8s API

  UI->>CMD: resource_list_pods(clusterId, ns, sel)  %% snapshot ban đầu
  CMD->>API: LIST (limit/continue)
  API-->>UI: PodRow[] (kèm resourceVersion — additive CS-06)
  UI->>CMD: resource_watch_pods(clusterId, ns, sel)
  CMD->>W: bật watcher (demand-driven, LRU — ADR-003)
  CMD-->>UI: {subscriptionId}
  W->>API: WATCH từ rv của LIST (không double-fetch)
  API-->>W: Added/Modified/Deleted
  W->>C: ResourceDelta
  C-->>UI: event watch-batch {clusterId, gvr, subscriptionId, deltas[]}
  UI->>UI: patch cache theo uid (TanStack Query)
  Note over W,API: 410 Gone → relist rv="" · 429 → backoff + Retry-After
  UI->>CMD: resource_unwatch(subscriptionId)  %% đóng view
  CMD->>W: tắt/LRU evict
```

(Nguồn: ARCHITECTURE §4.2 — tên command/event đã đổi sang quy ước §2 doc này.)

Quy tắc lifecycle (**chốt ở CS-06 — thay sơ đồ trên**): **mở view → `resource_watch_pods` (snapshot = resync đầu tiên của watcher, không LIST riêng) → delta → đóng view/đổi filter server → `resource_unwatch`** (R5: chỉ watch view đang mở). UI giữ `subscriptionId` theo view; unwatch idempotent. Relist sau 410 được bọc `resyncStart`/`resyncDone` để UI thay cả tập (§12).

### 7.2 Logs/exec (Channel + credit)

- Mỗi view attach session nhận **một `tauri::ipc::Channel` riêng** — không đi qua event bus (ARCHITECTURE §5.1; `docs/agent/02-conventions.md`; windowing §3).
- `tauri::ipc::Channel` **không có backpressure/credit sẵn** (foundation-review §2 MINOR) → chốt cơ chế ack: UI gọi **`session_ack { sessionId, bytes }`** sau khi tiêu thụ; cửa sổ credit đề xuất **256 KB** — Rust dừng đọc PTY/stream khi hết credit (windowing/ARCHITECTURE gọi là "backpressure theo credit").
- Log stream: **drop-oldest** theo setting `logs.bufferLines` khi UI chậm (ARCHITECTURE §3: "không drop cho audit/approval" — logs được drop); scrollback ring 4MB/session ở Rust, replay khi re-attach (windowing §5).
- Vòng đời: `logs_start`/`exec_start` → `SessionInfo` → `session_attach` (view khác) → `session_input`/`session_resize` (chỉ view giữ quyền nhập — single writer, windowing §2) → `session_detach` (đóng tab, session **vẫn sống** — W5) → `session_stop` (có confirm; audit).
- State machine session: `live | reconnecting | ended(reason) | detached` (ui-shell §4.2); log/pf tự reconnect backoff; exec đứt = `ended`.
- **Logs — chốt ở CS-15 (§15, thay các gạch trên cho logs):** ack = `logs_ack {sessionId, bytes}` (không `session_ack`), credit **256 KiB** (= `LOG_CREDIT_WINDOW_BYTES`); Rust **không drop, không ring** — hết credit thì ngừng đọc (backpressure tới apiserver); drop-oldest chỉ ở ring UI 50 000 dòng (đếm + hiển thị); không attach/detach/replay; không tự reconnect (đứt = `failed` + Restart). Exec/pf (CS-10/11) vẫn theo các gạch trên.

## 8. Quy tắc bảo mật (bắt buộc cho mọi command/event)

1. **Không secret/token qua IPC:** không command nào trả `Secret.data` thô, token, client-key, CA trong P1 (`secret_reveal` per-key + audit là ngoại lệ duy nhất, §6.3). `ContextInfo` chỉ mang tên/URL (`kubeconfig/mod.rs` — Zone A). Redaction helpers: `crates/k8x-core/src/redact.rs` (`REDACTED = "***REDACTED***"`, `redact_secret_object`) — Zone A.
2. **`IpcError` không bao giờ mang body request / auth header / token** (foundation-review §5; `docs/agent/00-rules.md`; comment `lib.rs`: "no secret ever crosses IPC unredacted").
3. **Validate + giới hạn kích thước tại biên Rust** (mọi arg từ webview = untrusted — CS-05 threat model; ARCHITECTURE §5.1 "size limit mọi command"):
   - context name / namespace / resource name: ≤ **253** ký tự (giới hạn DNS-1123 của K8s);
   - label selector: ≤ **4 KB**;
   - chuỗi rỗng ở field bắt buộc → `invalid` (kèm field — D7);
   - `clusterId` không tồn tại trong `AppState` → `notFound` — **không tự connect** (CS-05 threat model).
4. **Event routing không phải ranh giới bảo mật:** `emit_to` theo label window chỉ để giảm nhiễu; payload event dữ liệu cluster **luôn mang `clusterId`**; UI nghe qua `events.x(getCurrentWebviewWindow())` (biến thể per-window trong `bindings.ts`) + **drop event sai `clusterId`**; có contract test (foundation-review §2 MAJOR).
5. **Capability tối thiểu:** hiện chỉ `core:default` cho window `main` (`capabilities/default.json` — Zone A). Window thứ 2 (P2/P3) cần sơ đồ label + capability glob — Zone A, Claude + security-reviewer (foundation-review §2 BLOCKER).
6. **Dữ liệu cluster = untrusted khi render:** xem `ui-shell.md` §9 (text-only, không remote image, strip ANSI/bidi ngoài terminal, secret mask mặc định).
7. **Mock mode** (`VITE_K8X_MOCK` / `!isTauri()`, CS-05 design): fixture không chứa secret thật, không bao giờ gọi network (CS-05 threat model).
8. Audit: mọi mutate/reveal/take-control ghi audit record (PLAN §5.6; windowing §4.4) — actor `user` / `system:*` / `user:cli` / `user:terminal-map`.

## 9. Quy ước implement (checklist cho change IPC)

- Command mới: đặt tên theo §2 → khai báo `#[tauri::command] #[specta::specta]` → thêm vào `collect_commands!` (`lib.rs`) → `just gen-types` → commit `bindings.ts` diff → cập nhật catalog doc này (§6) trong cùng PR.
- Struct wire mới: `camelCase` + `specta::Type`; enum wire mới: tag camelCase (§4).
- Event mới: struct derive `Event`; tên = kebab-case tên struct (§2); thêm vào `collect_events!`; payload nhỏ/thưa, có `clusterId` nếu là dữ liệu cluster.
- Stream mới: Channel + credit/ack (§7.2); không bao giờ đẩy bytes qua event bus.
- Test wire đặt ở crate **không link tauri** (`k8x-core`/`k8x-kube`) — `k8x-app` không có test target (tauri#14580; `docs/agent/02-conventions.md`).

## 10. Spec conflicts / open questions

Không tự chọn khi nguồn mâu thuẫn/thiếu — chờ Claude review chốt:

1. **Dạng tên event:** default kebab-case struct-name (chốt chính, có bằng chứng `app-ready`) vs prefix `k8x://…` (đề xuất của foundation-review §2/§5) — cần **spike nhỏ** xác nhận tauri-specta `=2.0.0-rc.26` có hỗ trợ override tên event không, trước CS-06 (foundation-review §5; §6 action #1). Nếu chọn prefix, phải sửa lại catalog §6.4.
2. **Mapping `K8xError::PolicyDenied` → `IpcError`:** CS-05 frozen chưa có variant `policyDenied` (lộ trình mới có — foundation-review §5); CS-05 `impl From` phải map tạm về đâu (`invalid`? `auth`?) chưa được ghi — chờ Claude sửa CS-05 design (action #2).
3. **CS-05 proposal.md vs design.md:** proposal ghi tên command dotted `cluster.list_contexts` / `cluster.connect` / `resource.list_pods`; design.md frozen ghi snake_case `cluster_list_contexts`…; foundation-review §5 chốt snake_case — proposal + ARCHITECTURE §5.1/§5.2 cần sửa cho khớp (việc của Claude, ngoài phạm vi file doc này).
4. **Window labels + capability glob** (`cw-<n>`/`pop-<n>`/`fleet-<n>`): thay đổi Zone A + spike verify Tauri 2 chấp nhận glob trong `capabilities.windows` — chưa có kết quả (foundation-review §2 BLOCKER, §6 action #6).
5. **ARCHITECTURE §5.1 còn mâu thuẫn doc này:** envelope `{v,…}`, command `domain.verb`, event `k8x://<domain>.<name>` (chứa `.`) — foundation-review yêu cầu sửa ARCHITECTURE §5 "trong cùng PR với ipc-contract"; PR đó do Claude mở (doc này không được phép sửa ARCHITECTURE theo phân công file hiện tại).
6. **`resource_watch_pods` (CS-06, foundation-review §5) vs `resource_watch` generic theo GVR** (ARCHITECTURE §5.2/§4.2): giữ tên riêng cho pods ở CS-06 rồi tổng quát hoá (`resource_watch {gvr}`) ở CS-08/CS-13, hay generic ngay từ đầu? Chưa chốt — ảnh hưởng quy tắc frozen name (§3 quy tắc 3).
7. **Cửa sổ credit 256 KB và `session_ack`:** con số là ví dụ trong foundation-review §5 ("vd 256 KB") — chốt giá trị + setting schema (`logs.bufferLines`…) ở CS-10 (`settings-schema.md` chưa viết).
8. **Deep link `k8x://`** trùng prefix với phương án tên event `k8x://…` — foundation-review §2 MAJOR yêu cầu tách tên; ngoài ra deep link cần `tauri-plugin-deep-link` (**dependency mới, O6**) + capability (Zone A) — chưa được duyệt, chỉ relevant P2+.
9. **`ageSecs` vs `createdAt`:** `PodRow` frozen có `ageSecs` (tính tại thời điểm list — `resources.rs`); CS-06 thêm `createdAt` additive; UI ưu tiên `createdAt` khi có (foundation-review §5) — thứ tự fallback chính thức chờ CS-06 design.

## 11. Kết luận review (Claude, 2026-11-11) — chốt §10

1. **Tên event = default tauri-specta (kebab-case theo tên struct), không prefix `k8x://`.** Có bằng chứng chạy (`app-ready`), không cần spike, và giải luôn câu 8 (prefix `k8x://` để dành cho deep link). ARCHITECTURE §5.1/§5.3 đã sửa theo.
2. **`K8xError::PolicyDenied` → `IpcError::Invalid { message }`** cho tới khi có variant `policyDenied` (additive, CS-12). CS-05 không sinh lỗi này trên đường đi thật; mapping hiện tại trong code CS-05 đã đúng như vậy.
3. **Đã sửa:** CS-05 `proposal.md` và ARCHITECTURE §5.1/§5.3 dùng tên snake_case / event kebab-case theo §2.
4. **Window label + capability glob:** hoãn tới change đầu tiên mở window thứ 2 (P2). Đó là change Zone A, có spike riêng. Không chặn CS-05..CS-14 P1.
5. Như 3.
6. **CS-06 dùng `resource_watch_pods` (riêng pods).** Generic `resource_watch { gvr }` là command **mới** ở CS-08/CS-13; `resource_watch_pods` giữ nguyên (frozen sau khi ship), có thể chỉ là wrapper.
7. **Credit window + `session_ack`:** con số chốt ở design.md của change stream đầu tiên dùng Channel trong UI (CS-10); CS-04 là CLI nên không bị ảnh hưởng. **→ Đã chốt ở CS-15** (change Channel UI đầu tiên): 256 KiB + `logs_ack` — §15.
8. Giải bởi câu 1. Deep link (dependency mới + Zone A) ngoài phạm vi P1.
9. **Fallback age:** `createdAt` (nếu có) → `ageSecs` + thời điểm nhận snapshot. Chốt chi tiết ở CS-06 design.

Thêm: `ageSecs` là `i64` trong Rust nhưng xuất TS là `number | null` qua override specta (BigInt bị cấm) — wire JSON không đổi; giá trị tuổi pod không vượt 2^53 nên an toàn. Ghi vào checklist §9 cho mọi field `i64/u64` mới: override sang `number` chỉ khi chứng minh được biên < 2^53, nếu không dùng `string`.

**Verdict:** APPROVED — doc này là nguồn chuẩn cho IPC từ CS-05. Thay đổi bề mặt IPC sau này = sửa doc này trong cùng PR.

## 12. Cập nhật CS-06 (task-planner, 2026-11-12)

Chốt bề mặt watch theo `openspec/changes/cs-06-live-table/design.md` §"Lệch có chủ đích" (bảng §5.2/§6.3/§6.4/§7.1 đã sửa tương ứng):

1. `PodRow` giữ nguyên (CS-05 frozen; `crates/k8x-core/tests/wire.rs` dựng literal) — identity + thời điểm tạo nằm trong `PodUpsert {uid, resourceVersion, createdAt, row}`. Fallback age (§11.9): `createdAt` → `row.ageSecs` + thời điểm nhận batch.
2. Không LIST riêng trước watch: resync đầu tiên của `kube_runtime::watcher` là snapshot → 1 LIST thay vì 2.
3. Op set `resyncStart | upsert | delete | resyncDone` (kube-runtime 5 không có `Update`; marker cần để xoá row biến mất khi relist sau 410).
4. `resource_watch_pods` nhận 1 struct `WatchPodsRequest` (additive về sau).
5. Watch đi qua **event** (dữ liệu thưa đã coalesce, không cần credit); Channel + credit vẫn dành cho logs/exec (§7.2).

## 13. Cập nhật CS-18a (task-planner, 2026-11-12)

Chốt theo `openspec/changes/cs-18a-shell-foundation/design.md` (bảng §5.2/§6.3 đã thêm `ServerVersion` + `cluster_server_version`):

1. **Server version = command riêng `cluster_server_version`**, không gộp vào `cluster_connect` (frozen CS-05, không network I/O) và **không** thêm field vào `ClusterDto`. UI gọi sau connect; lỗi chỉ làm đoạn version của banner hiện `—` + lý do — **không** đổi trạng thái kết nối (lệch có chủ đích với ui-shell §4.2 "Connected = ClusterDto + /version OK"; xem lại ở CS-18b).
2. `/version` là dữ liệu cluster **untrusted**: Rust chỉ trả `gitVersion` đã lọc ASCII graphic ≤ 64 ký tự (fallback `v<major>.<minor>`); timeout 10 s; lỗi qua `map_kube_error` (không body).
3. Command request/response thuần — không task nền, không event, không state ⇒ không cần dọn khi window reload/destroy.
4. CS-18b (auth-wait, Zone A) dự kiến thêm: event progress per-window cho connect, command `cluster_connect_cancel`, variant `IpcError` `cancelled` — chốt ở design của CS-18b.

## 14. Cập nhật CS-18b (Claude planner, 2026-11-12)

Chốt theo `openspec/changes/cs-18b-auth-wait/design.md` (bảng §6.3/§6.4 đã thêm `cluster_connect_cancel` + `cluster-connect-progress`):

1. **`cluster_connect` giữ nguyên chữ ký TS** (`clusterConnect(context)` byte-identical sau regen) — `WebviewWindow` được inject phía Rust. Hành vi thêm: dựng client trong `spawn_blocking`, timeout 120 s (lỗi `auth` "timed out after …"), trần 4 lần dựng client còn sống toàn cục (kể cả bị bỏ), 1 attempt chờ / (window, context) — attempt mới cùng khoá thay attempt cũ (cũ reject `cancelled`).
2. **`IpcError` thêm `{ kind: "cancelled", message }`** (additive, §3) — UI coi là "về No cluster", không render error frame; nhánh default giữ nguyên cho kind lạ.
3. Dọn theo window: reload (`PageLoadEvent::Started`) / `Destroyed` huỷ mọi connect đang chờ của label đó (như `stop_window_watches` CS-06); hoàn tất chỉ đăng ký connection khi ticket còn hiệu lực (kiểm dưới lock).
4. Lỗi dựng client **không bao giờ** chứa argv/env/stdout/stderr của plugin (sửa lỗ rò sẵn có: `AuthExecRun` của kube Display cả `Command` Debug lẫn `Output`).
5. `/version` vẫn không gate `Connected` (giữ §13.1). Login bật lại lúc refresh token **không** phát `cluster-connect-progress` (ngoài phạm vi CS-18b).

## 15. Cập nhật CS-15 (Claude planner, 2026-11-12)

Chốt theo `openspec/changes/cs-15-logs-viewer/design.md` (bảng §5.2/§6.3 + gạch cuối §7.2 đã sửa). CS-15 là change **đầu tiên dùng `Channel` ở UI** ⇒ §11.7 (credit + ack) chốt tại đây, không chờ CS-10:

1. **4 command:** `logs_start(request, onEvent: Channel<LogEvent>) → LogsHandle {sessionId: "l-<n>"}`, `logs_ack(sessionId, bytes)`, `logs_stop(sessionId)`, `resource_pod_containers(clusterId, namespace, pod) → PodContainers`. Tên logs-scoped có chủ đích: logs CS-15 không attach/detach/input; `session_*` generic để CS-10 chốt (có thể bọc `logs_*`).
2. **Channel per session, giao theo window bằng cấu tạo:** Tauri gắn Channel vào webview gọi lệnh; hàng đợi dữ liệu channel scoped theo webview sở hữu; `plugin:__TAURI_CHANNEL__|fetch` được Tauri miễn ACL ⇒ **không** cần sửa capability (Zone A). Không listener toàn cục (CS-18b LOW-3 không áp cho logs).
3. **Payload:** `lines {seq, lines: LogLine[], bytes}` (≤ 500 dòng / 64 KiB + 1 dòng vượt; `bytes` = Σ `ts.len + text.len` UTF-8, là đơn vị credit) · `status {seq, status: live | ended{eof|stopped} | failed{error}}`; `seq` từ 1, +1 mỗi event. Dòng > 16 KiB thành chunk có hậu tố ` …[truncated]` (không drop). bindings sinh `Channel<LogEvent_Deserialize>` — adapter coi payload là `LogEvent_Serialize` (wire thật do Rust serialize).
4. **Credit:** 256 KiB/session; gửi khi `outstanding < window`; `logs_ack` clamp (input untrusted); queue reader→pump 256 dòng ⇒ trần bộ nhớ ≈ 4 MiB + 1 batch/session. Cap 8 session/cluster, 16/window.
5. **Vòng đời:** `logs_stop` / `cluster_disconnect` / reconnect-replace ⇒ best-effort `ended {stopped}`; window reload/destroy ⇒ dừng im lặng (`stop_window_logs`, như watch). Không ring Rust, không replay, không auto-reconnect (câu hỏi mở Q2 của CS-15).
6. `api.ts` import `Channel` từ `@tauri-apps/api/core` (DECISIONS #14 giữ: vẫn là module duy nhất chạm Tauri ngoài `bindings.ts`).

## 16. Cập nhật CS-08a (Claude planner, 2026-11-12)

Chốt theo `openspec/changes/cs-08a-row-keys-describe/design.md` (bảng §6.3 đã sửa: CS-08 tách 08a/08b):

1. **`resource_describe_pod(clusterId, namespace, pod) → PodDescribe`** — riêng pods như tiền lệ `resource_watch_pods` / `resource_pod_containers` (§11.6); generic `resource_describe {gvr}` là command **mới** khi có discovery (CS-13a), command này giữ nguyên. `resource_get` không làm ở CS-08 (YAML = CS-09).
2. **Biên Rust:** `clusterId` (≤ 253, không rỗng) → ns DNS-1123 label → pod DNS-1123 subdomain, `invalid` nêu field, **trước** mọi request; `notFound` không auto-connect; 1 `GET pod`, timeout 10 s (`reason: "timeout"`); body 200 không decode được → `k8s {reason: "invalid pod response"}` tĩnh; lỗi API qua `map_kube_error` (không body). Request/response — không task/event/state ⇒ không cần dọn theo window.
3. **Payload (bounded, sanitized):** mọi chuỗi qua `sanitize_text` (control/bidi → U+FFFD, cap byte + ` …[truncated]`); cap danh sách (labels/annotations 64, conditions 16, containers 64, env 128/container…) + cờ `truncated`. Wire camelCase; `EnvSource` tag nội `source` (`value | secretKeyRef | configMapKeyRef | fieldRef | resourceFieldRef | unknown`); `QosClass` PascalCase theo từ vựng kube; `ContainerKind` dùng lại CS-15.
4. **Secret (§8.1 áp dụng):** `secretKeyRef`/`envFrom.secretRef` chỉ mang **tham chiếu** (không có field chứa giá trị); env literal / label / annotation có tên-khoá nhạy cảm (`is_sensitive_key`) → `***REDACTED***`; `kubectl.kubernetes.io/last-applied-configuration` không trả (chỉ `lastAppliedBytes`); `command`/`args` không có trong DTO. Không đọc object Secret.
5. Số requests/limits là **chuỗi Quantity thô** từ spec (nguồn: kube API, UI ghi nhãn `source: kube API` + thời điểm fetch — DECISIONS #30); thiếu → UI `—`, không bao giờ `0`. Usage (metrics-server) = CS-17, additive.

## 17. Cập nhật CS-17 (Claude planner, 2026-11-12)

Chốt theo `openspec/changes/cs-17-pod-metrics/design.md` (bảng §5.2/§6.3). Đánh số §17 để không đụng §16 của CS-08a (đang làm song song):

1. **2 command request/response:** `resource_pod_usage(clusterId, namespace, pod) → PodUsage` (inspector) và `resource_pod_usage_list(request) → PodUsageList` (cột bảng). Không task, không event, không state Rust ⇒ không hook dọn theo window/cluster (như `cluster_server_version`). Nhịp refresh là việc của UI (`RefreshGate`: tự động ≥ 15 s, thủ công ≥ 1 s, ≤ 1 request đang bay, `dispose` khi unmount/disconnect).
2. **Nguồn tách bạch (DECISIONS #30, UXR-30):** `usage` = metrics-server (working set cho memory); `requests`/`limits` = pod spec cùng snapshot; `pctOfRequest`/`pctOfLimit` là 2 figure riêng do Rust tính (`round_half_up`, có thể > 100). `null` = không có số ⇒ UI `—` / "no request" / "no limit" — **không bao giờ `0`**. `source: "metricsServer"` để mở đường cho Prometheus (P2) mà không trộn nguồn.
3. **Lỗi metrics không phải `IpcError`:** thiếu metrics-server / 403 / chưa có mẫu / mẫu cũ (> 300 s) / timeout / body quá trần ⇒ `sample` (hoặc list `state`) `unavailable {reason, hint}`; `hint` tĩnh, không chứa text server. `IpcError` chỉ cho validate (`invalid`, field camelCase), cluster chưa connect (`notFound`, không auto-connect) và lỗi `GET pod` (`k8s`).
4. **Số lớn:** `cpuMillis`/`memoryBytes` là JSON number nguyên (specta override `Option<f64>` ⇒ TS `number | null`; chính xác tới 2^53) — không theo precedent `Option<i32>` của `PodRow.ageSecs` vì memory > 2 GiB.
5. **Đọc body có trần:** metrics đi qua `Client::request_stream` + `take` (256 KiB / 8 MiB) + `k8s_openapi::serde_json` — **không** qua `Api::get`/`Client::request` (kube log body ở `warn` khi decode lỗi). Rủi ro tồn dư: `handle_api_errors` của kube đọc body lỗi không trần (log `debug`) — câu hỏi mở Q5 của CS-17.

## 18. Cập nhật CS-13a-1 (Claude planner, 2026-11-12)

Chốt theo `openspec/changes/cs-13a-discovery-generic-table/design.md` (CS-13a tách: **13a-1** = discovery + Table API + lib UI; **13a-2** = view `ResourceTable` + nối App). Mục này là phần bổ sung cho bảng §5.2/§6.3 (không sửa bảng để tránh xung đột với change song song):

1. **2 command request/response** (không task, không event ⇒ không dọn theo window):
   - `resource_discover(clusterId: string, refresh: boolean) → ClusterDiscovery` — 🧊 FROZEN (CS-13a-1). Aggregated discovery v2 (`/api` + `/apis`, 2 GET), cache theo connection 300 s (`refresh` bỏ qua cache; reconnect = miss); server legacy ⇒ `k8s {reason: "aggregated discovery unsupported"}`.
   - `resource_list_table(request: TableListRequest) → ResourceTablePage` — 🧊 FROZEN (CS-13a-1). Một trang Table server-side (`Accept: application/json;as=Table;v=v1;g=meta.k8s.io`, không fallback); GVR phải có trong discovery + verb `list`, scope lấy từ discovery; tự refresh discovery 1 lần khi "resource type not found" trên dữ liệu cache.
2. **Types (wire camelCase):**
   - `ApiResourceInfo {group ("" = core), version, resource, kind, singular, namespaced, verbs (⊆ get/list/watch/create/update/patch/delete/deletecollection), shortNames, categories, preferred}`; `ClusterDiscovery {resources, staleGroupVersions, skipped, truncated, fetchedAt}`.
   - `TableListRequest {clusterId, group, version, resource, namespace?, allNamespaces, labelSelector?, fieldSelector?, limit? (1..=500, mặc định 500), continueToken?}`.
   - `ResourceTablePage {clusterId, gvr, namespaced, namespace, columns: TableColumn[], rows: TableRow[], continueToken, resourceVersion, remainingItemCount (u32 bão hoà), truncatedRows, truncatedColumns}`; `TableColumn {name, type, format, priority, description}`; `TableRow {uid, name, namespace, resourceVersion, createdAt, cells: (string | null)[]}`.
   - `gvr` = `"<group>/<version>/<resource>"`, core `"<version>/<resource>"` — cùng dạng `WatchBatch.gvr` (`"v1/pods"`); UI dùng làm `target` của activity `resources` (13a-2).
3. **Dữ liệu cluster untrusted:** body đọc có trần (16 MiB/document hoặc trang) qua `request_stream` — không `Client::request`/`Api::list` (kube log body không trần); metadata hàng qua struct hẹp (uid/name/namespace/resourceVersion/creationTimestamp — **không** labels/annotations/managedFields); ô/tên/cột đã sanitize (control/bidi → U+FFFD) + cắt (ô 256 ký tự, `…`); cột ≤ 32; lỗi chỉ reason/hint tĩnh.
4. **Validate tại biên** (§8.3 mở rộng): `group` DNS-1123 subdomain hoặc `""`, `version` DNS-1035 label, `resource`/`namespace` DNS-1123 label, selector ≤ 4 KB không control, `continueToken` ASCII graphic ≤ 8 KiB, `allNamespaces` + `namespace` ⇒ `invalid`. Lỗi mới: `k8s {404, "resource type not found"}`, `k8s {0, "table not supported"}` (406), `k8s {410, "Expired"}` (continue hết hạn), `k8s {0, "response too large"}`.
5. Câu hỏi mở (design.md Q1–Q8): fallback legacy discovery, watch CRD refresh nền, bảng generic live, single-flight, `k8x-registry` vs `k8x-kube`, sort ô chuỗi, `selectableFields` CRD.

## 19. Cập nhật CS-08b-1 (Claude planner, 2026-11-13)

> Đánh số: §17 = CS-17 (metrics), §18 = CS-13a-1 (discovery) — đang làm song song trên branch khác; mục này lấy §19. Nếu thứ tự merge khác, đánh lại số khi rebase (giữ nội dung).

Chốt theo `openspec/changes/cs-08b-inspector-events/design.md` (dòng CS-08b của bảng §6.3 được hiện thực như sau; CS-08 tách tiếp 08b-1 events / 08b-2 volumes-probes):

1. **`resource_events(clusterId, namespace, kind, name) → ResourceEvents`** — giữ tên §6.3, shape generic-ready nhưng CS-08b-1 **chỉ nhận `kind = "Pod"`** (`kind` là chuỗi, lạ ⇒ `invalid` nêu field `kind`). Không `uid` (câu hỏi mở Q2 của change). Thêm kind = nới validate, không đổi chữ ký.
2. **Biên Rust:** `clusterId` (≤ 253, không rỗng) → ns DNS-1123 label → `kind` (`Pod`) → `name` DNS-1123 subdomain, **trước** mọi request (tên hợp lệ ⇒ không thể tiêm `,`/`=` vào field selector); `notFound` không auto-connect; 1 `GET /api/v1/namespaces/<ns>/events?fieldSelector=involvedObject.kind=Pod,involvedObject.name=<pod>&limit=500` qua `Client::request_stream` (**cấm** `Api::list`/`Client::request` — kube log body khi decode lỗi); body đọc có trần **2 MiB** (`take(cap+1)`); **một** timeout 10 s bao gửi + đọc body. Lỗi tĩnh: `k8s {reason: "timeout" | "response too large" | "invalid events response"}`; lỗi API qua `map_kube_error(…, "list", "events", ns)` (không body). Request/response — không task/event/state.
3. **Payload (bounded, sanitized):** `{ events: KubeEvent[] /* mới nhất trước, ≤ 100 */, truncated }`; `KubeEvent { type: "Normal" | "Warning" | "Other", reason, message, count /* ≥ 1 */, source, fieldPath, firstSeen, lastSeen, ageSecs, firstAgeSecs }` (camelCase, tuổi `u32` tính lúc fetch). Mọi chuỗi qua `sanitize_event_text` = zero-width/separator → U+FFFD/space, **mask URL userinfo**, control/bidi → U+FFFD, cap byte + ` …[truncated]` (reason 128, message 1024, source 512, fieldPath 253). Item có `involvedObject` không phải pod đó bị loại (không tin field selector phía server). `truncated` = > 100 khớp hoặc server còn trang (`continue`/`remainingItemCount`).
4. **Tồn dư đã ghi nhận:** body lỗi 4xx/5xx vẫn do `handle_api_errors` của kube đọc không trần + log `debug` (M2/L1 của CS-08a) — đóng chung khi có subscriber tracing / helper GET có trần dùng chung (CS-17 Q5).
5. **CS-08b-2 (chưa plan):** `PodDescribe` không mở rộng additive được (struct literal + so JSON toàn phần trong `wire_describe.rs`, `T | null` bắt buộc trong fixture TS READ-ONLY) ⇒ đề xuất DTO + command riêng `resource_describe_pod_spec` (volumes/mounts/probes/tolerations/nodeSelector) — quy tắc Secret/probe đã chốt trước trong design.md của CS-08b-1.

## 20. Cập nhật CS-H1 — response hardening (Claude planner, 2026-11-13)

Chốt theo `openspec/changes/cs-h1-response-hardening/design.md`. **Không đổi wire shape** (không field/type mới trong `bindings.ts`); chỉ siết *nội dung* chuỗi. Áp dụng cho mọi command hiện có (CS-02..CS-17) — phải land trước CS-17 Bước B / CS-13a-2.

1. **`k8s.reason` từ server** chỉ khi khớp `^[A-Za-z]{1,64}$` (`Forbidden`, `NotFound`, `BadRequest`, `Expired`…); ngược lại `http <code>`. Riêng 410 (continue token hết hạn, bảng generic) ⇒ token hợp lệ hoặc `Expired`. Body không decode được ⇒ `reason: "invalid response"` tĩnh — không bao giờ trích thông điệp serde (nó chứa giá trị trong body). `message` của `Status` vẫn không bao giờ được dùng (như §8).
2. **Echo input của caller** (`notFound` "cluster \`<id>\` is not connected", `invalid` của metrics/inspect): ≤ 64 ký tự đầu, mỗi ký tự `char::escape_default` (`k8x_core::echo`). Id thường (chữ/số/`-._`) hiển thị y hệt trước đây.
3. **Giới hạn đọc body (sự thật, không phải mục tiêu)** — theo đường đọc:
   - **`Client::request_stream` + trần byte** (metrics sample/list, discovery, bảng generic, events): body **2xx** đọc có trần (`take(cap+1)`) và decode có trần phần tử (phần tử vượt trần bị bỏ qua không decode). Body **4xx/5xx** do kube-client (`handle_api_errors`) đọc **trước** khi k8x thấy — không trần byte, chỉ bị chặn bởi timeout của lệnh (10 s metrics/events, 15 s discovery, 30 s table); kube log `Status`/text lỗi ở mức `debug`.
   - **`Api::get` / `Api::list` / `log_stream` của kube** (pod GET của describe `resource_describe_pod`, pod GET trong `resource_pod_usage`, `resource_pod_containers`, `k8x get pods`, log stream): **không** có trần byte của k8x cho cả 2xx lẫn lỗi — chỉ timeout; khi decode 2xx lỗi, kube log **toàn bộ body ở mức `warn`** (CS-08a M2). k8x chỉ báo `invalid response` tĩnh (§20.1).
   - k8x chưa có subscriber tracing; khi thêm, PHẢI lọc `kube_client` về `error`/`off` (có test). Đọc body lỗi có trần = biến thể 6A, chờ maintainer duyệt dependency trực tiếp `http-body`; đưa các đường `Api::get` sang helper có trần = follow-up riêng (CS-17 Q5).
4. **Ký tự hiển thị:** mọi chuỗi từ dữ liệu cluster (describe, bảng generic, events) và log (UI) dùng một chính sách: control/bidi/zero-width/format vô hình/variation selector/tag U+E0000–E007F ⇒ U+FFFD; `\t \n \r` U+2028/2029 ⇒ space (Rust) — UI log đổi các ký tự ngắt dòng này thành U+FFFD như trước. Emoji có VS16/ZWJ hiển thị U+FFFD (chấp nhận).
5. **Metrics (`resource_pod_usage[_list]`):** `sample.timestamp` (khi `available`) là RFC 3339 UTC đã chuẩn hoá (`…Z`, phần lẻ giây không có số 0 thừa) thay vì chuỗi thô; mẫu ở tương lai > 300 s ⇒ `unavailable {invalidResponse}`; container trong mẫu có figure vắng/không parse ⇒ tổng figure đó `null`; mẫu > 256 container ⇒ `invalidResponse`.
6. **Nhịp request:** `resource_discover(refresh=true)` và retry unknown-GVR của `resource_list_table` chạy discovery ép tối đa 1 lần / 10 s / cluster (bị chặn ⇒ dùng cache nếu có / trả nguyên `notFound`). Inspector: tối đa 1 request `resource_events` in-flight (Refresh trong lúc chờ được gộp thành 1 lần sau). `RefreshGate` (metrics) dùng sàn 15 s khi sàn truyền vào không hữu hạn.
7. **Cập nhật CS-H1c — trần body lỗi (thay §20.3 cho 4 đường dưới; `openspec/changes/cs-h1c-error-body-cap/design.md` §1, DECISIONS #31):** metrics sample/list (`resource_pod_usage[_list]`), discovery (`resource_discover`), bảng generic (`resource_list_table`), events (`resource_events`) đọc body qua `Client::send` + trần ở mức frame của k8x: **2xx** ≤ trần hiện có, **4xx/5xx ≤ 64 KiB** (`MAX_ERROR_BODY_BYTES`, vượt ⇒ dừng đọc, bỏ phần còn lại). Phân loại theo **HTTP status**; `reason` token (§20.1) / `details.group` (metrics `noSample`) chỉ lấy từ body khi cả body ≤ 64 KiB, là `Status` JSON và `code` (nếu có) trùng HTTP status — ngược lại `http <code>` (410 bảng ⇒ `Expired`). `message` không bao giờ được giữ. kube-client không còn đọc/log body của 4 đường này.
8. **Tồn dư sau CS-H1c (chỉ còn các đường này — không trần byte của k8x, chỉ timeout; kube có thể log body lỗi `debug`, body 2xx decode lỗi `warn`):** `Api::get` pod trong `resource_describe_pod` (`describe.rs`), `resource_pod_usage` (`metrics.rs::pod_usage`), `resource_pod_containers` (`log_stream.rs::pod_containers`), log pre-check/stream (`logs.rs::stream_logs`, `log_stream.rs::open_log_stream`); `Api::list` pods (`resources.rs`, `k8x get pods`); watcher pods (`watch.rs`, `pod_table.rs`); `/version` (`version.rs`, `apiserver_version`); pod exec (`exec.rs::open_exec` — `Client::connect` của kube đọc body 4xx **không trần** trước khi upgrade WebSocket, CS-10b design §6 R3; ngoài ra I1: tungstenite mặc định frame 16 MiB / message 64 MiB, kube không có hook hạ; phần `docs/agent/03-security.md` thuộc Zone A, spec owner cập nhật khi merge). Đưa các đường này sang helper có trần = follow-up riêng.
9. **Chuỗi lỗi transport (CS-H1c L1):** lỗi middleware/kết nối (`kube::Error::Service`) ⇒ `k8s.reason = "request failed"`; lỗi auth sau khi đã kết nối (`kube::Error::Auth`) ⇒ `"authentication failed"` (không bao giờ stdout/stderr exec plugin); lỗi transport khác ⇒ tóm tắt ≤ 160 ký tự qua bộ lọc §20.4. Kind vẫn `k8s` (`code: unknown`) — không đổi wire.
10. **Text hiển thị và echo (CS-H1c L2/L5/L6/L8):** `PodRow` (`k8x get pods`, bảng pods, watch) — `name`/`namespace`/`ip`/`node` ≤ 253 ký tự, `status` ≤ 64 ký tự, qua bộ lọc §20.4 (giá trị thường không đổi). `cancelled` của `cluster_connect` và lỗi validate log echo tên theo §20.2 (`connect to \`eks-prod\` was cancelled` giữ nguyên). Cell/tên hàng/cột bảng generic và text events bị cắt **trước** khi lọc (bộ nhớ theo trần hiển thị). `resource_pod_usage_list`: tối đa 16 384 container giải mã trên cả list; vượt ⇒ các mẫu còn lại bị bỏ, `truncated: true`.

## 21. Cập nhật CS-16a — command registry + palette (Claude planner, 2026-11-13)

Chốt theo `openspec/changes/cs-16a-palette-registry/design.md`. **Không đổi IPC** (không command/event/type mới, `bindings.ts` không đổi):

1. **Danh sách namespace** cho switcher `Ctrl+Shift+N` = 1 trang `resource_list_table` (CS-13a-1) với `{group: "", version: "v1", resource: "namespaces", namespace: null, allNamespaces: false, labelSelector: null, fieldSelector: null, limit: 500, continueToken: null}` — chỉ lấy `rows[].name`; còn `continueToken` ⇒ UI ghi "List truncated" và vẫn cho gõ tay. Lỗi (vd 403) ⇒ UI chỉ hiện `reason` của IpcError `k8s` (đã lọc phía Rust — §20.1) và vẫn cho gõ tay tên ns (UXR-3).
2. **Tìm loại resource** (`Ctrl+P`, `:<kind>`) = `resource_discover(clusterId, false)` (cache 300 s của CS-13a-1) + `searchKinds`/`resolveResource` phía UI.
3. **Namespace ID UI ≠ IPC:** ID command registry (`workbench.*`, `view.*`, `resource.*`, `table.*` — ui-shell §6.1/§20) là namespace riêng của UI, không phải tên IPC (§2). CS-20 (DECISIONS #33) sẽ ánh xạ app-control MCP tools vào registry này — khi đó mới có bề mặt IPC/HTTP mới (Zone A/B, change riêng).
4. **Agent gắn window (DECISIONS #34):** phiên agent (MCP app-control CS-20 / cluster tools CS-19 / ACP) gắn với **1 window** và dùng kube context của window đó; không tool/IPC nào cho agent nhận `clusterId`/`context`/`kubeconfig`. Trong registry, `workbench.switchContext` có `agentAllowed: false` ⇒ `agentForbidden`. Hướng CS-20: agent gửi dòng lệnh kiểu kubectl, cùng parser với CLI bar/`:` jump, ánh xạ qua `cliEquivalent`; cờ `--context`/`--kubeconfig`/`--cluster` bị từ chối.

## 22. Cập nhật CS-13a-2 — bảng generic (Claude planner, 2026-11-13)

Chốt theo `openspec/changes/cs-13a-2-generic-table/design.md`. **Không đổi IPC** (không command/event/type mới, `bindings.ts` không đổi):

1. Bảng generic chỉ dùng `resource_list_table` (§18): trang đầu `{namespace, allNamespaces, labelSelector, fieldSelector}` theo pin của activity + filter, `limit: 500`, `continueToken: null`; trang sau cùng tham số + `continueToken` của trang trước. Tối đa 1 request in-flight mỗi bảng; tự phân trang tới 2 000 hàng, sau đó mỗi "Load more" = 1 request.
2. `resource_discover(clusterId, refresh=true)` chỉ được gọi khi `resource_list_table` trả `resource type not found` và user bấm "Refresh resource list" (bị chặn bởi nhịp 1 lần/10 s của §20.6), sau đó tải lại trang đầu đúng 1 lần. Mở bảng **không** gọi discovery.
3. Lỗi hiển thị: `k8s` 403 ⇒ "Forbidden — cannot list <resource>" + `reason`/`hint` nguyên văn; 410 ⇒ giữ hàng + Reload; 400/`BadRequest` ⇒ dưới ô filter; lỗi không phải IpcError ⇒ "request failed" (không bao giờ hiện `Error.message`).
4. Describe/YAML/events cho kind generic **cần IPC mới** (đọc object untrusted, mask Secret — UXR-21) ⇒ **Zone B**, change riêng; chưa có ở CS-13a-2.

## 23. Cập nhật CS-16b — go-to object (Claude planner, 2026-11-13)

Chốt theo `openspec/changes/cs-16b-resource-goto/design.md`. **Không đổi IPC** (không command/event/type mới, `bindings.ts` không đổi):

1. Index object của palette dùng `resource_list_table` (§18) với `{namespace | allNamespaces, labelSelector: null, fieldSelector: null, limit: 200, continueToken: null}` — **đúng 1 trang** mỗi (kind, scope), chỉ khi palette mở và có query; ≤ 3 request song song, ≤ 1/kind, ≤ 18/lần mở palette. Pods lấy từ watch đang chạy (`watch_pods`) khi tab Pods live phủ scope — 0 request.
2. Chỉ dùng `rows[].name`, `rows[].namespace` và 1 ô trạng thái (cột `Status` / `Phase` / `Ready`) đã sanitize ở Rust; với `v1/secrets` **không đọc ô nào**. Trang có `clusterId`/`gvr` lệch bị bỏ.
3. Lỗi hiển thị như §21/§22: chỉ `reason` của IpcError `k8s` hoặc "request failed" — không bao giờ `Error.message`.
4. Registry (UI, không phải IPC — §21.3): `view.showResource` thêm `select` (chỉ so với tên hàng đã list, không bao giờ vào request); `workbench.showPalette` thêm `namespace`/`gvr`. Không tham số context/cluster/kubeconfig (DECISIONS #34) — chuẩn bị cho CS-20.

## 24. Cập nhật CS-08b-2 — pod spec details (Claude planner, 2026-11-13)

Chốt theo `openspec/changes/cs-08b-2-pod-spec/design.md` (phần còn lại của dòng CS-08b ở §6.3; §19.5 đã dự kiến DTO + command riêng):

1. **`resource_describe_pod_spec(clusterId, namespace, pod) → PodSpecDescribe`** — command **riêng**, `resource_describe_pod` (§16) **không đổi** (payload 08a bị pin bởi test READ-ONLY). Biên = `validate_describe_args` của 08a (cùng args). Request/response — không task/event/state; không capability mới (app command không bị permission-gate).
2. **Đọc có trần, không qua kube decode:** validate ns (DNS-1123 label) + pod (subdomain) **trước** mọi request; **một** `GET /api/v1/namespaces/<ns>/pods/<pod>` (không query) qua `fetch_capped` (CS-H1c: 2xx ≤ **4 MiB**, 4xx/5xx ≤ 64 KiB, kube không thấy/log body — **không** `Api::get` như describe 08a); **một** timeout 10 s bao gửi + đọc body. Lỗi tĩnh: `k8s {reason: "timeout" | "response too large" | "invalid pod response"}`; lỗi API qua `map_kube_error(…, "get", "pods", ns)`.
3. **Decode hẹp + allow-list secret:** struct `Raw*` chỉ khai báo field được hiển thị (không `Value`, không `Pod` toàn phần); mọi mảng cắt khi deserialize. **Không bao giờ** decode/trả: env, `command`/`args`, argv exec ngoài basename `argv[0]` (chỉ khi khớp `[A-Za-z0-9._+-]{1,64}`), giá trị header httpGet, query/fragment của path, `csi.volumeAttributes`, `flexVolume.options`, SA token `audience`, `items` của secret/configMap, annotations.
4. **Payload (camelCase; enum tag `type`):** `{ volumes: [{ name, source: secret{secretName, optional} | configMap{name, optional} | projected{sources: [serviceAccountToken{expirationSeconds} | secret | configMap | downwardApi | other{kind} | unknown]} | persistentVolumeClaim{claimName, readOnly} | emptyDir{medium, sizeLimit} | hostPath{path, hostPathType} | downwardApi | csi{driver, readOnly, nodePublishSecretName} | ephemeral{storageClass} | nfs{server, path, readOnly} | other{kind} | unknown }], containers: [{ name, kind, mounts: [{name, mountPath, subPath, readOnly}], liveness|readiness|startup: { handler: exec{command} | httpGet{scheme, host, port, path, headers} | tcpSocket{host, port} | grpc{port, service} | unknown, initialDelaySecs, timeoutSecs, periodSecs, successThreshold, failureThreshold } | null }], tolerations: [{key, operator, value, effect, tolerationSeconds}], nodeSelector: KeyValue[], affinity: {nodeRequiredTerms, nodePreferredTerms, podAffinityRequired, podAffinityPreferred, podAntiAffinityRequired, podAntiAffinityPreferred} | null, truncated }`. Số `u32` (giây âm ⇒ 0, bão hoà); `other.kind` là tên tĩnh, không echo khoá thô. Caps: volumes 128, mounts/container 64, containers 64 (chung), projected sources 16, headers 16, tolerations 64, nodeSelector 32 (khoá nhỏ nhất), đếm affinity 64/nhóm; chuỗi qua sanitize chung + cap byte (tên 253, path 512, token 64).
5. Câu hỏi mở (design.md Q1–Q10): argv exec, affinity chỉ đếm, redact nodeSelector, trần 4 MiB, thời điểm tải, vị trí section, "Copy as kubectl" (hoãn CS-16/CS-20), `items`, `message` state/condition (cần ruling 08a), hooks/securityContext.

## 25. Cập nhật CS-06b-2a — label opt-in trong `watch-batch` (Claude planner, 2026-11-13)

Chốt theo `openspec/changes/cs-06b-2a-ns-subset-labels/design.md`:

1. **`WatchPodsRequest.includeLabels: bool`** — additive, `#[serde(default)]` (thiếu ⇒ `false`; client CS-06 không đổi). Không command/event mới. Tập con namespace (UXR-12) **không** cần IPC mới: UI mở N `resource_watch_pods` (mỗi namespace 1, ≤ 6, cap per-cluster 8 không đổi) và gộp phía UI (§6.4 `watch-batch` giữ nguyên, mỗi batch vẫn mang `subscriptionId` riêng).
2. **`PodUpsert.labels?: PodLabels`** — chỉ có trên subscription đã yêu cầu; `None` ⇒ **bỏ khỏi wire** (`skip_serializing_if`), byte CS-06 không đổi. `PodLabels = { items: KeyValue[], truncated }` — sắp theo key thô; key `sanitize_capped` ≤ 317 ký tự, value ≤ 63; ≤ 32 label và ≤ 4096 byte (Σ key+value) mỗi pod, quá ⇒ `truncated`; value của key trông như bí mật (`is_sensitive_key` + chính sách describe) ⇒ `REDACTED`. Không bao giờ log label.
3. Rust: `pod_table::watch_pod_table_with(conn, req, opts, include_labels, out)` (`watch_pod_table` = `…_with(…, false, …)`), `PodTableSync::with_labels`, `pod_labels(&Pod)`.

## 26. Cập nhật CS-10a — terminal local, pin context best-effort (Claude planner, 2026-11-14)

Chốt theo `openspec/changes/cs-10a-local-shell/design.md` §3.3/§4 (DECISIONS #35):

1. **Command mới** (`k8x-app/src/terminal.rs`, owner = window gọi `terminal_open`; window khác ⇒ `notFound`):
   `terminal_open(request: TerminalOpenRequest, onEvent: Channel<TerminalEvent>) -> TerminalHandle`,
   `terminal_write(sessionId, data)`, `terminal_resize(sessionId, cols, rows)`, `terminal_ack(sessionId, bytes)`,
   `terminal_close(sessionId)` (idempotent). Window reload/destroy ⇒ đóng hết terminal của window đó.
2. **Request chỉ mang** `{ contextName, namespace: string | null, cols, rows }` (`deny_unknown_fields`) — **không bao giờ**
   program/argv/env/cwd/cluster/user/kubeconfig. Shell do Rust chọn; kubeconfig đọc trong Rust; overlay chỉ chứa
   1 context copy nguyên văn (không clusters/users/credential).
3. **`TerminalEvent`** (Channel, `seq` từ 1, +1 mỗi event): `{type:"output", data, bytes}` (UTF-8, `bytes` = đơn vị
   credit), `{type:"pin", status: PinStatus}`, `{type:"exit", code: number|null}`. Credit window 256 KiB (§7.2): reader
   dừng khi hết credit, UI ack mỗi ≥ 64 KiB đã ghi vào xterm.
4. **`PinStatus`** (tag `state`): `applied` | `lost{reason: overlayRemoved|overlayUnreadable|currentContextEmpty|switched{context, namespace}}`
   | `notApplied{reason: wslShell}`. Read-back overlay ≤ 64 KiB, chỉ trích `current-context` + namespace, **không bao giờ**
   thành state app/window/agent, không log.
5. UI adapter: `ui/src/lib/terminal/ipc.ts` (ngoại lệ có ghi của "chỉ `lib/api.ts`", vẫn thuộc lớp adapter DECISIONS #14);
   mock mode ⇒ reject `The terminal needs the k8x desktop app.`, không IPC. Không log output terminal.

## 27. Cập nhật CS-10b-1 — pod exec qua WebSocket (OpenCode implementer, 2026-11-14)

Chốt theo `openspec/changes/cs-10b-pod-exec/design.md` §3.2/§3.3 + design-review R7 (DECISIONS #38):

1. **Command mới** (`k8x-app/src/pod_exec.rs`, owner = window gọi `pod_exec_open`; id của window khác ⇒ `invalid`
   "unknown pod exec session `<id>`" — cùng text với id không tồn tại, không bao giờ lộ handle chéo window):
   `pod_exec_open(request: PodExecOpenRequest, onEvent: Channel<PodExecEvent>) -> PodExecHandle { sessionId }`,
   `pod_exec_write(sessionId, data)`, `pod_exec_resize(sessionId, cols, rows)`, `pod_exec_ack(sessionId, bytes)`,
   `pod_exec_close(sessionId)` (idempotent với session đã exit). Window reload/destroy ⇒ đóng hết exec session của
   window đó; `cluster_disconnect` / reconnect-replace ⇒ đóng hết exec session của cluster đó (không event cuối).
2. **Request chỉ mang** `{ clusterId, namespace, pod, container, shell: "sh" | "bash", cols, rows }`
   (`deny_unknown_fields`) — **không bao giờ** command/argv/env/context/kubeconfig. argv cố định từ
   `ExecShell::argv()` (`["/bin/sh"]` / `["/bin/bash"]`, không `sh -c`, không chuỗi ghép từ text user/cluster).
   Cluster phải **đã connect** (`state.connections[clusterId]`, clone `Arc` rồi nhả lock trước mọi await) — không
   auto-connect, không kubeconfig current-context; chưa connect ⇒ `notFound`. Validate trước mọi lock/network:
   `clusterId` ≤ 253 ký tự; namespace/container = RFC 1123 label (≤ 63), pod = RFC 1123 subdomain (≤ 253);
   `cols` 2..=1000, `rows` 1..=500 (`PtySize`).
3. **`PodExecEvent`** (Channel, `seq` từ 1, +1 mỗi event): `{type:"output", seq, data, bytes}` (UTF-8, `bytes` = đơn
   vị credit), `{type:"exit", seq, exit}` — **event cuối** của session. `ExecExit` (tag `kind`):
   `exited{code}` | `shellNotFound` | `failed{reason: string|null}` (reason = token `Status.reason`, không bao giờ
   `message`) | `connectionLost`. Credit window 256 KiB (§7.2) như terminal: pump chỉ đọc khi còn credit (một chunk
   16 KiB có thể vượt nhẹ), UI ack mỗi ≥ 64 KiB đã ghi vào xterm; ack clamp vào outstanding.
4. **Caps & nhịp:** 16 session/process, 8 session/window — kiểm tra **trước** khi connect (reservation dưới 1 lock,
   không TOCTOU); open lỗi/thất bại nhả slot, **đúng 1 lần connect, không retry** (403 ⇒ `k8s` Forbidden + hint
   `pods/exec`, không retry storm). Handshake ≤ 30 s (`EXEC_OPEN_TIMEOUT`); stdin write ≤ 64 KiB
   (`TERMINAL_MAX_WRITE_BYTES`) và write/resize bounded 5 s (`POD_EXEC_WRITE_TIMEOUT`); resize queue 4. stdout EOF ⇒
   chờ status ≤ 5 s (`CLOSE_EXIT_TIMEOUT`), không có ⇒ `connectionLost`. Buffer stdin/stdout của kube 64 KiB
   (back-pressure về socket). Id session `x-<n>` không tái sử dụng (khác terminal `t-<n>`); id đã exit được nhớ
   (bounded 256) để `close` idempotent.
5. **Lỗi/log:** lỗi tĩnh/token-only — không bao giờ exec URL, header, bearer token, `Status.message`, output exec
   plugin; stdin/stdout không bao giờ log; tracing chỉ ids + counts. `pod_exec_*` **không** nối vào MCP/ACP/app-control
   (cổng A1 trước CS-19/CS-20); registry `resource.shell` (10b-2) `agentAllowed:false`, `mutating:true`.
6. **Tồn dư R3 (design §6):** `Client::connect` của kube đọc body 4xx không trần trước khi `open_exec` trả về — đã
   thêm vào danh sách tracked §20.8; phần `docs/agent/03-security.md` (Zone A) do spec owner cập nhật khi merge.
7. **Tồn dư I1 (security review 10b-1, design §6):** tungstenite dùng mặc định frame 16 MiB / message 64 MiB và kube
   không có hook để hạ — server độc hại có thể ép cấp phát tạm thời tới ngưỡng đó cho mỗi message (cùng họ R3);
   ghi kèm R3 trong danh sách tracked §20.8 (`exec.rs::open_exec`).

## 28. Cập nhật CS-11-1 — port-forward native qua WebSocket (OpenCode implementer, 2026-11-15; spec owner chốt khi merge)

> Draft của implementer 11-1 theo design-review CS-11 ("11-1 may draft it"); spec owner chốt khi merge.
> Chốt theo `openspec/changes/cs-11-port-forward/design.md` §3.1–§3.3 + rulings Q1/Q2 (native kube-rs, caps).

1. **Command mới** (`k8x-app/src/port_forward.rs`, owner = window gọi `port_forward_start`; id của window khác ⇒
   `invalid` "unknown port forward `<id>`" — cùng text với id không tồn tại, không lộ handle chéo window):
   `port_forward_start(request: PortForwardStartRequest, onEvent: Channel<PortForwardEvent>) -> PortForwardInfo`,
   `port_forward_stop(forwardId)` (idempotent với forward đã ended), `port_forward_list() -> PortForwardInfo[]`
   (chỉ forward của window gọi, theo thứ tự start). Window reload/destroy ⇒ đóng hết forward của window đó
   (không event); `cluster_disconnect` / reconnect-replace ⇒ đóng hết forward của cluster đó, mỗi forward nhận
   `ended{clusterDisconnected}` **trước khi** hook trả về. Start đang pending (preflight) cũng bị cancel bởi các
   hook này (reservation owner + cờ cancelled + wake-up `Notify`; CS-10b M1).
2. **Request chỉ mang** `{ clusterId, namespace, pod, remotePort, localPort }` (`deny_unknown_fields`) — **không
   bao giờ** bind address/host/context/kubeconfig/container. Listener **luôn** bind `127.0.0.1` (không `0.0.0.0`/`::`);
   `localPort` = 0 (OS chọn, báo lại port thật) hoặc 1024–65535 (privileged bị từ chối); `remotePort` 1–65535
   (kể cả port không khai báo trong spec — `containerPort` chỉ informational, RBAC mới là biên bảo mật).
   Cluster phải **đã connect** (`state.connections[clusterId]`, clone `Arc` rồi nhả lock trước mọi await) — không
   auto-connect, không current-context, không `kubectl`; chưa connect ⇒ `notFound`. Validate trước mọi lock/network:
   `clusterId` ≤ 253 ký tự, namespace = RFC 1123 label, pod = RFC 1123 subdomain ≤ 253. Sau khi `start` trả về,
   re-check `Arc::ptr_eq` của connection — replaced/removed ⇒ stop forward + `invalid` (M1).
3. **`PortForwardInfo`** (camelCase): `forwardId` (`f-<n>`, không tái sử dụng), `clusterId`, `namespace`, `pod`,
   `remotePort`, `localPort` (port thật, khác 0), `localAddress` (`127.0.0.1:<localPort>`), `activeConnections`,
   `totalConnections`, `rejectedConnections`, `connectionErrors`, `bytesToPod`, `bytesFromPod` (TS `number`,
   JSON u64 đầy đủ). **`PortForwardEvent`** (Channel riêng mỗi start, chỉ owner window): event duy nhất
   `{type:"ended", reason:{kind}}` với `kind` ∈ `podNotFound` | `forbidden` | `listenerFailed` | `clusterDisconnected`.
   `stop`/`close_window` không phát event và không phát sau khi trả về.
4. **Preflight (trước khi listener nhận connection):** 1 pod GET có trần (`fetch_capped`, 1 MiB) — 404 ⇒ `notFound`,
   `status.phase != Running` ⇒ `k8s{Unknown, "PodNotRunning"}`; rồi 1 SelfSubjectAccessReview POST
   `create pods/portforward` (response ≤ 64 KiB, helper send/read có trần riêng — không `Client::request`/typed
   `Api::create`): `allowed:false` ⇒ `k8s Forbidden` + hint `pods/portforward` + namespace +
   `kubectl auth can-i create pods/portforward -n <ns>`; SSAR lỗi/không đánh giá được ⇒ **fail open** (handshake
   mới là authoritative). Preflight ≤ 15 s; bind xảy ra **trước** mọi API request (port bận ⇒ `invalid` nêu port,
   không request nào).
5. **Mỗi TCP connection = 1 WebSocket** (`Api::<Pod>::portforward`, đúng 1 request, không retry, ≤ 30 s).
   Caps: 8 forward/window, 16 forward/process, 16 connection/forward, 32 connection/process — slot reserve
   **trước** handshake; quá cap ⇒ đóng socket ngay, `rejectedConnections += 1`, không handshake. Idle 15 phút
   (không byte cả 2 chiều) ⇒ đóng connection + abort stream. Byte đếm live cả 2 chiều. Handshake 404/403 ⇒
   **cả forward kết thúc** (`ended{podNotFound|forbidden}`); lỗi handshake khác hoặc error-channel của kubelet ⇒
   chỉ đóng connection đó, `connectionErrors += 1`. kube `Portforwarder` không abort-on-drop: closure `abort` sở
   hữu nó và được gọi **đúng 1 lần** trên mọi teardown path (slot take-once; stop/close gọi đồng bộ trước khi trả về).
6. **Lỗi/log:** lỗi tĩnh/token-only — không bao giờ `Status.message`, SSAR reason, kubelet error text, URL, header,
   token, byte forward; tracing chỉ ids/ports/counts. `port_forward_*` **không** nối vào MCP/ACP/app-control
   (cổng A1 trước CS-19/CS-20); registry `resource.portForward` (11-2) `agentAllowed:false`, `mutating:true`.
7. **Tồn dư R1–R5 (design §6):** R1 loopback ai cũng connect được (kubectl parity); R2 webview first-party nào cũng
   forward được trên cluster đã connect; R3 handshake qua `Client::connect` đọc body 4xx không trần (bounded 30 s)
   + tungstenite mặc định 16/64 MiB — spec owner thêm dòng tracked vào `docs/agent/03-security.md` (Zone A) khi merge;
   R4 pod bị xoá lúc idle chỉ phát hiện ở connection kế tiếp; R5 cổng A1 trước CS-19/CS-20.

## 29. Cập nhật CS-09 — xem / dry-run / SSA apply manifest (Claude spec owner, 2026-11-15)

> Chốt theo `openspec/changes/cs-09-yaml-apply/design.md` (D1–D8), `design-review.md` (R1–R6, Q3/Q4/Q6) và hai
> security review (Zone B, Zone C — đều APPROVE ở vòng 2).

1. **Command mới** (`k8x-app/src/manifest.rs`): `resource_manifest_view(clusterId, ref) -> ManifestView`,
   `resource_manifest_dry_run(request: ManifestDryRunRequest) -> DryRunOutcome`,
   `resource_manifest_apply(request: ManifestApplyRequest) -> ApplyOutcome`. Cluster phải đã connect
   (`state.connections[clusterId]`), không current-context. Agent không gọi được (`resource.editYaml`
   `agentAllowed:false`, `mutating:true`).
2. **`ResourceRef`** `{group, version, resource, namespace?, name}` được validate trước mọi request (group =
   rỗng hoặc DNS-1123 subdomain; version/resource = DNS-1123 label nên không có subresource; name 1–253 byte,
   ASCII in được, không có `/ % ? # \`, không phải `.`/`..`). Ref sai ⇒ 0 request.
3. **View:** 1 GET có trần 4 MiB (`fetch_capped`), bỏ `managedFields`/`resourceVersion`. Secret (theo path
   hoặc `kind`) bị che toàn bộ `data`/`stringData` và annotation last-applied, `editable:false`. Ký tự
   bidi/vô hình/điều khiển được escape `\uXXXX` (không mất thông tin). Wire là **YAML text** (CS-09b, DECISIONS #39; body PATCH gửi API vẫn là JSON; chuỗi chứa ký tự cần escape luôn được viết double-quoted với `\uXXXX` / `\UXXXXXXXX`).
4. **Dry-run:** text sửa là **YAML** ≤ 1 MiB, độ sâu ≤ 64, ≤ 500.000 node; anchors/aliases, merge keys
   (`<<`), tag lạ và duplicate keys bị từ chối (CS-09b, DECISIONS #39). Body phải trỏ đúng object
   (`metadata.name`, namespace, `apiVersion`/`kind` khớp ref; Secret luôn bị từ chối); body PATCH gửi API
   vẫn là **JSON** compact re-serialize từ giá trị đã parse. PATCH apply-patch với `dryRun=All`,
   `fieldManager=k8x`, `fieldValidation=Strict`, `force` chỉ khi user chọn Override. Kết quả `ready` mang
   ticket dùng **một lần**, gắn với window + cluster + **connection (Weak, `ptr_eq`)** + epoch của
   window/cluster + body + cờ force; sống 10 phút; trần 4/window, 16/process (đuổi cái cũ nhất), mọi thứ
   dưới một lock. Sau `ready`, app kiểm `Arc::ptr_eq` connection lần nữa — khác ⇒ revoke + lỗi tĩnh.
5. **Apply:** chỉ `{clusterId, ticketId}`; gửi đúng body đã diff. Ticket lạ/của window khác/cluster khác/
   connection khác/hết hạn ⇒ cùng lỗi tĩnh, 0 request.
6. **Lỗi:** 409 ⇒ danh sách `{field, manager}` (≤ 64), 422 ⇒ `{field, causeType}` (≤ 64), 403 ⇒ hint RBAC
   tĩnh; không bao giờ echo message của server; body lỗi ≤ 64 KiB. Không log nội dung manifest.
7. **Window reload/destroy, `cluster_disconnect`, reconnect-replace** ⇒ hủy ticket của window/cluster đó
   (tăng epoch nên dry-run đang chạy cũng không cấp được ticket).

## 30. Cập nhật CS-12 — delete / scale / restart có xác nhận (Claude spec owner, 2026-11-15)

> Chốt theo `openspec/changes/cs-12-mutations/` (design, design-review, DECISIONS #40) và hai security review (Zone B
> APPROVE; Zone C APPROVE vòng 2). Thay cho bản nháp `resource_delete`/`workload_*`/`auth_can_i` ở §6.3.

1. **Command:** `resource_mutation_access(clusterId, target, action) -> allowed|denied|unknown` (SSAR, chỉ để
   hiển thị, fail-open), `resource_mutation_prepare(request) -> plan + confirmId`, `resource_mutation_execute({clusterId,
   confirmId})`. Cluster phải đã connect (`state.connections[clusterId]`), không current-context. Agent không gọi được
   (`resource.delete/scale/restart` `agentAllowed:false`, `mutating:true`, không keybinding).
2. **Action:** `delete` (mọi resource có namespace; Background + `preconditions.uid`), `forceDelete` (chỉ core/v1 pod;
   `gracePeriodSeconds: 0` + uid), `scale` (apps/v1 deployments/statefulsets/replicasets, subresource `scale`, 0..1000),
   `restart` (apps/v1 deployments/statefulsets/daemonsets, strategic merge `restartedAt`, deployment paused bị từ chối).
   Object cluster-scoped bị từ chối trước mọi request.
3. **Prepare:** 1 GET có trần 4 MiB (đọc vài field) + server `dryRun=All` của đúng request sẽ gửi ⇒ ticket dùng một
   lần, gắn window + cluster + connection (Weak, `ptr_eq`) + epoch window/cluster + body + loại action (force không
   thể "nâng cấp" từ ticket thường), TTL 120 s, 4/window, 16/process. App kiểm lại `Arc::ptr_eq` sau prepare.
4. **Execute:** gửi đúng bytes đã dry-run (chỉ bỏ cờ dry-run); ticket lạ/khác window/cluster/connection/hết hạn ⇒ lỗi
   tĩnh, 0 request.
5. **Xác nhận ở UI (DECISIONS #40):** delete gõ đúng `delete` (tuỳ chọn `typedDeleteConfirm` cho phép chỉ bấm
   Confirm — CS-07 nối vào setting `confirm.typedDelete`); force delete **luôn** gõ `force delete`; scale/restart
   chỉ Confirm sau dry-run. Dialog tự đóng khi cluster của window đổi hoặc disconnect.
6. **Lỗi:** 409 ⇒ `OBJECT_CHANGED_HINT`, 422 ⇒ `Invalid`, còn lại qua `map_kube_error` với message rỗng; body lỗi
   ≤ 64 KiB, SSAR ≤ 64 KiB. Không log nội dung object. Window reload/destroy, disconnect, reconnect-replace ⇒ huỷ ticket.
7. **Follow-up:** gắn `metadata.uid` vào patch scale/restart (L2 review Zone B) để object bị tạo lại cùng tên trả 409.

## 31. Cập nhật CS-07 — Settings L1 (Claude spec owner, 2026-11-15)

> Chốt theo `openspec/changes/cs-07-settings/` (design, design-review R1–R6, feature) và ba security review
> (Zone A APPROVE vòng 2; Zone B APPROVE; Zone C APPROVE vòng 2). Thay bản nháp `config_source_of`/`config_schema`
> và payload `{paths[]}` ở §5.2/§6.3/§6.4 (deviation D9: chỉ 1 tầng user, không `sourceOf`).

1. **Store (Zone A, `k8x-config`):** `settings.json` JSONC phẳng trong `%LOCALAPPDATA%\k8x` / XDG config; 3 key
   `workbench.theme` (`auto|k8x-dark|k8x-light`), `table.density`, `confirm.typedDelete`. File không tin được
   (quá 256 KiB, sâu > 64, không UTF-8, other-writable trên Unix, reparse/symlink) ⇒ defaults + cảnh báo, ghi bị
   chặn. Ghi: temp `create_new` 0600 + `sync_all` + rename; giữ comment/key lạ; kiểm toàn bộ key không đụng tới trước
   khi ghi (fail-closed `unsafe_layout`). `settingsVersion` mới hơn ⇒ đọc được, chỉ đọc.
2. **Command:** `config_get()`, `config_set(patch)` (patch rỗng ⇒ `Invalid`), `config_reset(keys)` (≤ 12 key). Store
   resolve lười, một lần, trong `spawn_blocking`; không có thư mục ⇒ `config_get` trả defaults `writable:false` +
   `NoDirectory`, ghi ⇒ `IpcError::Config {path:"settings", message:"no per-user settings directory"}`. Ghi tuần tự
   bằng `write_lock`. Log chỉ tên key + kết quả.
3. **Event:** `config-changed` = `{keys, snapshot}` (full snapshot) tới mọi window, kể cả window gọi; emit lỗi chỉ
   `warn`, không làm fail command.
4. **UI:** overlay Settings (`workbench.openSettings`, `mod+,`, `agentAllowed:false`); tắt typed delete cần inline
   confirm. Giá trị hiệu lực `confirmTypedDelete || !writable`, **chụp một lần khi mở dialog** (broadcast không nới
   dialog đang mở); force delete luôn gõ `force delete` (DECISIONS #40). Fetch settings có thứ tự (bỏ kết quả cũ).
   Ghi lỗi khi panel đóng ⇒ statusbar `Settings not saved`. Cảnh báo key lạ chỉ render dạng text.
5. **Follow-up:** `SettingsState::from_env` set ô lazy (L1 Zone B); guard sở hữu trong closure ghi (L3); compile
   `cfg(unix)` trên Linux CI; `layout.json`/cột/recent/views (design §9).

## 32. Cập nhật CS-25 — port-forward từ Service (Claude planner, 2026-11-17; spec owner chốt khi merge)

> Draft theo `openspec/changes/cs-25-service-port-forward/design.md` §1–§3 + design-gate rulings. Pin bởi
> `crates/k8x-kube/tests/service_port_forward.rs` (25-1).

1. **Command mới** (`k8x-app/src/port_forward.rs`): `service_port_forward_start(request: ServicePortForwardRequest,
   onEvent: Channel<PortForwardEvent>) -> PortForwardInfo`. Cùng owner/caps (8 forward/window, 16/process)/events/hook
   cluster-disconnect với `port_forward_start`; `port_forward_stop` / `port_forward_list` không đổi. **Không** nối
   MCP/ACP/app-control; registry id `resource.portForwardService` (`agentAllowed:false`, `mutating:true`) thêm ở 25-2.
2. **Request** `{ clusterId, namespace, service, servicePort, localPort }` (`deny_unknown_fields`) — không pod,
   bind address, host, context, kubeconfig. Validate trước mọi lock/network: `clusterId` ≤ 253 ký tự, namespace =
   RFC 1123 label, service = RFC 1123 subdomain ≤ 253, `servicePort` 1–65535, `localPort` = 0 hoặc 1024–65535.
   Listener luôn bind `127.0.0.1`.
3. **Resolve** (backend, trước preflight CS-11): GET Service có trần 1 MiB; `ExternalName` / không selector ⇒ `invalid`
   ("ExternalName services cannot be port-forwarded" / "Service has no selector, so there are no pods to forward to");
   `servicePort` không khai báo ⇒ `invalid` ("Port N is not declared on this Service"); protocol UDP/SCTP ⇒ `invalid`
   ("Port N is UDP; only TCP can be forwarded"). Chọn pod: EndpointSlice (label `kubernetes.io/service-name`, list có
   trần + `limit`) → fallback list pod theo selector (cũng khi slice list bị RBAC từ chối); chỉ endpoint/pod Ready,
   targetRef kind Pod cùng namespace; `targetPort` số / tên (resolve theo container port của pod được chọn) /
   vắng (= servicePort); chọn xác định (pod name nhỏ nhất). Không có ứng viên ⇒ `invalid` đúng chuỗi `No ready endpoints`.
   Forward pod-direct; pod cố định lúc start (chết ⇒ `ended{podNotFound}`, UI Restart gửi lại request).
4. **`PortForwardInfo`** thêm tùy chọn `service?` / `servicePort?` (vắng với forward theo pod; JSON pod forward không đổi).
   `PortForwardEvent` **không** thêm `podGone` (`podNotFound` đủ biểu đạt pod đã chọn biến mất — quyết định 25-1).
5. **Lỗi/log:** token-only như §28 mục 6; không `Status.message`, không body, không log text từ cluster.
   RBAC: `get services`, `list endpointslices` (tùy chọn, thiếu ⇒ fallback), `list pods`, `create pods/portforward`.
