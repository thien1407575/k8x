# CS-08b-1 — Design: Inspector pod — mục Events (`resource_events`)

- **Zone:** **B** (`crates/k8x-kube/src/events.rs`, `crates/k8x-app/src/inspect.rs`; `describe.rs` chỉ 1 dòng visibility do planner làm) + **C** (`ui/**`, docs). **Không Zone A.**
- **Implementer:** **OpenCode** (B + C, theo layer ở tasks.md). Escalate Claude nếu 2 lần CI đỏ hoặc cần Zone A. `security-reviewer` bắt buộc trước merge (IPC mới đọc list object untrusted + đường đọc body có trần tự viết).
- **Base:** `ai/cc/p1-integration` @ `f7bf9e1` (CS-01..06, CS-06b-1, CS-08a + hardening M1, CS-15, CS-18a/b). **Deps mới: không.**
- **Gate (DECISIONS #28):** chạm `ui/` ⇒ `feature.md` + `ui-ux.md` + `design-review.md` `VERDICT: APPROVED` trước khi code. Testid/label/copy đã pin trong test = frozen; ui-ux chỉ tinh chỉnh phần chưa pin (bố cục dòng event, spacing, vị trí mục Events so với Conditions, màu tone). Planner **không** viết 3 file đó.

## Phạm vi (tách CS-08b)

| | **CS-08b-1 (change này)** | **CS-08b-2** (task-planner sau, just-in-time) |
|---|---|---|
| IPC | `resource_events(clusterId, namespace, kind="Pod", name)` | không command mới bắt buộc — xem "Mâu thuẫn spec" dưới |
| Inspector | mục **Events** (type/reason/age `(xN over …)`/source/message), trạng thái loading/error+Retry riêng/empty/truncated | volumes, volumeMounts (theo container), probes liveness/readiness/startup, tolerations, nodeSelector, copy-name/"Copy as kubectl" (UXR-16), hiện `message` của state/condition (follow-up design-review 08a ruling 1) |
| Hardening | `sanitize_event_text` bỏ zero-width (L3 cho đường events) | L3 cho `describe::sanitize_text` + `sanitizeLogText` (đổi hành vi frozen 08a/15 — cần ruling) |

**Lý do tách:** events là một lát dọc trọn vẹn (Rust list có trần + IPC + adapter + section UI, 58 acceptance test) — đủ cho một lượt worker tầm trung. Volumes/probes là phần mở rộng DTO describe, khác hẳn về rủi ro (secret trong probe exec/httpGet headers) và vướng mâu thuẫn spec dưới đây ⇒ cần quyết định kiến trúc trước khi plan.

### Mâu thuẫn spec phát hiện (chặn CS-08b-2, không chặn 08b-1)

`PodDescribe` (08a) **không mở rộng additive được** mà không sửa acceptance test READ-ONLY:
1. `crates/k8x-core/tests/wire_describe.rs::sample()` dựng `PodDescribe { … }` / `ContainerDescribe { … }` bằng struct literal ⇒ thêm field = lỗi compile.
2. `pod_describe_wire_shape` so `assert_eq!` **toàn bộ** JSON ⇒ thêm key = đỏ.
3. specta sinh field `Option` thành `T | null` **bắt buộc** trong `*_Serialize` ⇒ `MOCK_POD_DESCRIBE` (READ-ONLY, `mock-data.ts`) và literal mock trong `api.describePod` (đã pin bởi `api.describe.test.ts` `toEqual`) sẽ lỗi `tsc`/đỏ.

Phương án cho 08b-2 (architect chọn — Q9): **(a)** DTO + command riêng `resource_describe_pod_spec` → `PodSpecDescribe { volumes, containers: [{ name, mounts, probes }], tolerations, nodeSelector }` (không đụng test 08a; thêm 1 `GET pod` — chấp nhận được vì snapshot); **(b)** ruling của spec owner cho phép sửa `wire_describe.rs` + `MOCK_POD_DESCRIBE` + `api.describe.test.ts` để thêm field additive (như ruling `4fe93ec` của 08a). **Khuyến nghị: (a)** — không phá tính bất biến của acceptance test, giữ cùng một nhịp Refresh.

### Quy tắc bảo mật đã chốt trước cho CS-08b-2 (để không thất lạc)

- **Volumes:** `secret` → **chỉ tên Secret** (+ `optional`, `items[].key→path` là tên khoá, không giá trị); `projected` → chỉ danh sách **loại nguồn** (`serviceAccountToken`, `configMap <name>`, `secret <name>`, `downwardAPI`) — `serviceAccountToken` chỉ hiện loại (+ `expirationSeconds`, không audience nếu không cần); `configMap`/`pvc`/`emptyDir`/`hostPath` (path, có cờ cảnh báo)/`csi` (driver; `volumeAttributes` **không** hiện — có thể chứa secret); `nodePublishSecretRef` / `secretRef` của mọi driver → chỉ tên. **Không bao giờ** đọc object Secret.
- **Probes:** loại + tham số thời gian (`initialDelay/period/timeout/success/failureThreshold`). `httpGet` → scheme/port/**path đã bỏ query** (`?…` → bỏ, vì token hay nằm ở query) + host qua `mask_url_userinfo`; `httpHeaders` → **chỉ tên header**, không giá trị (header `Authorization` thường mang token). `exec.command` → mặc định **chỉ hiện `exec` + basename của argv[0]** (vd `exec (sh)`), không argv — Q10. `tcpSocket`/`grpc` → port (+ service grpc). Mọi chuỗi qua sanitize (control/bidi/zero-width) + cap byte.
- Cùng quy tắc chung 08a: text-only, cap danh sách + `truncated`, không log, `describe_of` không tái dùng cho MCP/LLM khi chưa review riêng.

## Sự thật đã kiểm (planner, mã nguồn thật)

1. `kube-client 5.0.0` `Client::request` / `Api::list` log **toàn bộ body** ở `warn` khi decode lỗi (`client/mod.rs:290`); `Client::request_stream` trả `impl AsyncBufRead` sau `handle_api_errors` (body lỗi 4xx/5xx vẫn đọc không trần + log `debug` trong kube — rủi ro tồn dư M2/L1 của 08a, **không** đóng ở đây).
2. `kube::core::Request::new(path).list(&ListParams)` dựng `path?fieldSelector=…&limit=…` bằng `form_urlencoded` (`=`→`%3D`, `,`→`%2C`); test giải mã query thay vì so chuỗi encode.
3. `k8s_openapi::List<Event>` deserialize: `apiVersion`/`kind` tuỳ chọn nhưng nếu có phải là `v1` / `EventList` (sai `kind` ⇒ lỗi decode ⇒ lỗi tĩnh); `metadata.continue_`, `remaining_item_count` có sẵn. `k8x-kube` **không** có `serde_json` trong `[dependencies]` ⇒ dùng `k8s_openapi::serde_json` (như CS-17).
4. `Event` core/v1: `type`, `reason`, `message`, `count: i32`, `firstTimestamp`/`lastTimestamp: Time`, `eventTime: MicroTime`, `series {count, lastObservedTime}`, `source {component, host}`, `reportingComponent`, `reportingInstance`, `involvedObject {kind,name,namespace,fieldPath}`.
5. specta cấm `u64`/`i64` (BigInt) ⇒ tuổi = `u32` bão hoà; `count: u32`.
6. `is_dns1123_label/subdomain` là `pub(crate)` trong `k8x-kube::logs` ⇒ `events.rs` dùng lại; `inspect.rs` (k8x-app) đã có bản private của 08a ⇒ dùng lại cho `validate_events_args`.
7. App truyền `<InspectorView key activity loadDescribe={describePod} focusToken />`; mọi test App mock `./lib/api` bằng `...actual` ⇒ `podEvents` thật (mock mode) được dùng nếu InspectorView mặc định `loadEvents = podEvents` ⇒ **không cần sửa `App.tsx`**. Đã kiểm khả thi bằng **spike bỏ đi** (planner viết bản tối thiểu `events.ts` + `podEvents` + `InspectorEvents` + default/render trong `InspectorView`, đặt sau Annotations, rồi `git checkout` — không commit): `vitest run` **453/453** (mọi test 08a/App + 24 test mới xanh cùng lúc, kể cả App test có pod không thuộc `MOCK_PODS` ⇒ khung lỗi events thứ hai không làm vỡ query nào), `tsc` sạch. Với stub: UI 430/453 xanh, 23 đỏ đều là test mới.
8. `PodsTable.formatAge` (component) có đúng quy tắc tuổi kubectl; helper thuần `ageText` trong `lib/inspect/events.ts` lặp lại quy tắc (không để lib thuần import component).

## Lệch có chủ đích

1. **Tên/args IPC:** `resource_events(clusterId, namespace, kind, name)` — giữ tên ipc-contract §6.3 và shape "generic-ready", nhưng CS-08b-1 **chỉ nhận `kind = "Pod"`** (validate, `Invalid` chứa `kind`). Thêm kind sau = nới validate, không đổi chữ ký. `kind` là `String` (không enum) để lỗi luôn là `IpcError::Invalid` có field (enum lạ sẽ thành lỗi deserialize của Tauri, không theo contract). **Không** có `uid` → Q2.
2. **core/v1 `Event`**, không `events.k8s.io/v1` (cùng dữ liệu, field selector `involvedObject.*` có sẵn ở core/v1; kubectl describe cũng đọc core/v1).
3. **Mới nhất trước** (kubectl describe: cũ nhất trước) — inspector hẹp, điều quan trọng nhất ở đầu → Q3. Cap giữ **N mới nhất**.
4. **Snapshot, không watch;** Events tải **sau** khi describe hiện lần đầu (tuần tự, không song song) — tránh 2 khung lỗi khi cluster chưa kết nối/RBAC; Refresh tải lại cả hai; Retry của Events chỉ tải lại events → Q4.
5. **Message events đi qua `mask_url_userinfo`** (vd lỗi pull image `https://user:pass@registry/...`) — lệch kubectl (kubectl in nguyên), cùng tinh thần M1 của 08a.
6. **Zero-width/separator** (L3) xử lý ở đường events (`sanitize_event_text`), **không** sửa `describe::sanitize_text` / `sanitizeLogText` (hành vi frozen 08a/CS-15) → CS-08b-2 hoặc ruling riêng.

## Frozen interfaces

### Rust — `crates/k8x-kube/src/events.rs` (mới; stub đã commit — đọc doc comment module = contract đầy đủ)

Hằng số (test `frozen_constants`): `EVENTS_TIMEOUT = 10 s`, `MAX_EVENTS_FETCH: u32 = 500` (`limit`), `MAX_EVENTS_LIST_BYTES = 2 MiB`, `MAX_EVENTS = 100`, byte cap `MAX_EVENT_REASON_BYTES = 128`, `MAX_EVENT_MESSAGE_BYTES = 1024`, `MAX_EVENT_SOURCE_BYTES = 512`, `MAX_FIELD_PATH_BYTES = 253`.

```rust
pub fn sanitize_event_text(s: &str, max_bytes: usize) -> String;
pub fn events_of(list: &k8s_openapi::List<Event>, namespace: &str, pod: &str, now: Timestamp) -> ResourceEvents; // pure
pub async fn pod_events(conn: &ClusterConnection, namespace: &str, pod: &str, timeout: Duration)
    -> Result<ResourceEvents, K8xError>;

// Wire (Serialize + specta::Type, camelCase):
pub enum KubeEventType { Normal, Warning, Other }                 // wire PascalCase (kube vocabulary)
pub struct KubeEvent { #[serde(rename = "type")] type_: KubeEventType, reason, message: Option<String>,
    count: u32, source, field_path, first_seen, last_seen: Option<String>,
    age_secs, first_age_secs: Option<u32> }
pub struct ResourceEvents { events: Vec<KubeEvent> /* newest first, ≤ MAX_EVENTS */, truncated: bool }
```

Quy tắc (frozen, test `crates/k8x-kube/tests/pod_events.rs` + `crates/k8x-core/tests/wire_events.rs`):
- `sanitize_event_text`: U+00AD, U+180E, U+200B–U+200D, U+2060–U+2064, U+FEFF → U+FFFD; U+2028/U+2029 → space; rồi `describe::mask_url_userinfo` (đã `pub(crate)`); rồi `describe::sanitize_text(…, max_bytes)`. Tuyến tính.
- `events_of`: lọc `involvedObject.kind == "Pod" && name == pod && (namespace vắng || == namespace)`; `type` lạ/vắng → `Other`; chuỗi rỗng → `None`; `source` = `component[, host]` → fallback `reportingComponent[, reportingInstance]` (chuỗi ghép rồi mới sanitize/cap); `count` = `series.count` nếu có `series`, else `count`; vắng/`< 1` → 1; `last_seen` = `series.lastObservedTime → lastTimestamp → eventTime → firstTimestamp → metadata.creationTimestamp`; `first_seen` = `firstTimestamp → eventTime → metadata.creationTimestamp`; chuỗi = Display `jiff`; `age_secs`/`first_age_secs` = `now − ts` giây, âm → 0, bão hoà `u32::MAX`; sort **giảm dần theo `Timestamp`** (không theo chuỗi — MicroTime có phần lẻ), không có `last_seen` xếp cuối, hoà giữ thứ tự server (stable); giữ `MAX_EVENTS` đầu; `truncated` = khớp > `MAX_EVENTS` **hoặc** `metadata.continue` không rỗng **hoặc** `remainingItemCount > 0`.
- `pod_events`: validate ns (label) rồi pod (subdomain) **trước mọi request** → `IpcValidation` message **bắt đầu** bằng `namespace`/`pod` (pod hợp lệ DNS-1123 ⇒ không thể chứa `,`/`=` — chặn tiêm field selector); 1 request `GET /api/v1/namespaces/<ns>/events` với `fieldSelector` = `involvedObject.kind=Pod,involvedObject.name=<pod>` và `limit=500` (`kube::core::Request::list`), gửi bằng `Client::request_stream` — **cấm** `Api::list`/`Client::request`/`request_text`; đọc body `take(MAX_EVENTS_LIST_BYTES + 1)` — vượt ⇒ `K8s{Unknown,"response too large"}`; decode `k8s_openapi::serde_json::from_slice::<List<Event>>` — lỗi (hoặc lỗi I/O khi đọc) ⇒ `K8s{Unknown,"invalid events response"}`; **một** `tokio::time::timeout(timeout, …)` bao **gửi + đọc body** ⇒ `K8s{Unknown,"timeout"}`; lỗi API/transport ⇒ `map_kube_error(&e, "list", "events", Some(ns))`. Hint tĩnh, không chuỗi server. Không log.

### Rust — `crates/k8x-app/src/inspect.rs` (thêm; stub đã commit, bindings đã regen)

```rust
pub const EVENTS_KIND_POD: &str = "Pod";
pub fn validate_events_args(cluster_id: &str, namespace: &str, kind: &str, name: &str) -> Result<(), IpcError>; // pure
#[tauri::command] #[specta::specta]
pub async fn resource_events(state: tauri::State<'_, AppState>, cluster_id: String, namespace: String,
                             kind: String, name: String) -> Result<ResourceEvents, IpcError>;
```
- `validate_events_args` (test `wire_events.rs`): thứ tự `clusterId` (rỗng/khoảng trắng/> 253 ký tự) → `namespace` (DNS-1123 label) → `kind` (== `"Pod"` chính xác, phân biệt hoa thường) → `name` (DNS-1123 subdomain); `Invalid` chứa tên field; echo ≤ 64 ký tự `escape_default` (dùng lại `preview` + `is_dns1123_*` private sẵn có trong file).
- `resource_events`: validate → clone `Arc<ClusterConnection>` rồi **nhả lock** (`NotFound`, không auto-connect) → `pod_events(.., EVENTS_TIMEOUT)` → `IpcError::from`. Không task/event/state ⇒ không cần dọn theo window.
- Đã wire: `lib.rs` `collect_commands!` (commit `[red]`). Implementer chỉ viết thân 2 hàm.

### TypeScript — pure (stub đã commit — đọc header file)

`ui/src/lib/inspect/events.ts`: `ageText(secs)`, `eventAgeText(e)` (`2m (x12 over 1h)` khi `count > 1` và có `firstAgeSecs`), `eventTypeText`, `isWarningEvent`, `eventSourceText`/`eventMessageText` (`displayText` ⇒ `—` khi vắng, sanitize lần 2), `eventsHeading` (`Events` / `Events (4)` / `Events (4 · 2 warnings)`).

### TypeScript — `ui/src/lib/api.ts` (stub đã commit, khối cuối file)

`export type ResourceEvents = ResourceEvents_Serialize; KubeEvent; KubeEventType`; `podEvents(clusterId, namespace, pod): Promise<ResourceEvents>` — Tauri: `commands.resourceEvents(clusterId, namespace, "Pod", pod)`, `IpcError` reject nguyên dạng; mock: `MOCK_POD_EVENTS[pod]` (`Object.hasOwn`, deep copy) → pod thuộc `MOCK_PODS` ⇒ `{events: [], truncated: false}` → 404 như `describePod` (test `api.events.test.ts`).

### TypeScript — `ui/src/components/inspector/InspectorEvents.tsx` (mới; stub đã commit; test `InspectorView.events.test.tsx`)

Props `{ clusterId, namespace, pod, loadEvents: LoadEvents, reloadToken: number }`; `LoadEvents = (clusterId, namespace, pod) => Promise<ResourceEvents>`.

| Phần tử | Định danh | Hành vi |
|---|---|---|
| root | `<section data-testid="inspector-events" aria-label="Events">` + 1 heading (`eventsHeading`, `Events` khi chưa có dữ liệu) | chỉ mount khi describe đã hiện |
| loading | `inspector-events-loading` "Loading events…" | chỉ lần tải đầu; Refresh giữ danh sách cũ |
| lỗi | `inspector-events-error` (k8s: `reason — hint`; khác: `message`; else "Unexpected error") + `inspector-events-retry` "Retry" | Retry chỉ tải lại events; describe vẫn hiện (không `inspector-error`) |
| rỗng | `inspector-events-empty` | `No events found — Kubernetes keeps events for about 1 hour by default.` |
| danh sách | `<ul data-testid="inspector-events-list">` · `<li data-testid="inspector-event-<i>">` theo thứ tự wire | type (`Warning` = `⚠` aria-hidden + chữ + tone warn — D3), reason, `eventAgeText`, `from <eventSourceText>`, `eventMessageText` |
| cắt | `inspector-events-truncated` | `Showing <n> events — more exist; the list may be incomplete.` |

### TypeScript — `ui/src/components/inspector/InspectorView.tsx` (prop additive; stub = chỉ type)

`loadEvents?: LoadEvents` — vắng ⇒ `podEvents` (import từ `lib/api`). Render `<InspectorEvents clusterId namespace pod loadEvents reloadToken={loadTick} />` **bên trong** nội dung describe (vị trí do ui-ux chốt, đề xuất: sau Conditions). Refresh (`loadTick`) ⇒ tải lại describe **và** events. Mọi testid/hành vi 08a giữ nguyên (`InspectorView.test.tsx`, `App.inspector.test.tsx` xanh **không sửa**).

## Threat model (Zone B)

| Nguồn | Tin cậy | Rủi ro | Biện pháp |
|---|---|---|---|
| Arg IPC (`clusterId`, `namespace`, `kind`, `name`) | untrusted | tiêm path/query/field selector (`p,involvedObject.kind=Secret`), đọc object khác | `validate_events_args` + `pod_events` validate DNS-1123 **trước** mọi request (test 0 request); `kind` allow-list `Pod`; field selector dựng từ tên đã validate; chỉ `GET list` — không verb ghi, không đọc Secret |
| Body list events | untrusted, có thể độc/khổng lồ | phình RAM/IPC/DOM; kube log body khi decode lỗi | `request_stream` + `take(cap+1)` (2 MiB) + `limit=500` + cap 100 item + cap byte từng field; lỗi tĩnh; không `Api::list`/`Client::request` |
| Nội dung event (`message`, `reason`, `source`, `fieldPath`) | untrusted | escape/bidi/zero-width spoof, markup vào DOM, credential trong URL lỗi pull | `sanitize_event_text` (zero-width + mask userinfo + control/bidi + cap); UI `displayText` lần 2 + text node (test `<img>`/`<b>` không thành element) |
| Event giả mạo `involvedObject` (server bỏ qua selector) | untrusted | hiện event của object khác | lọc lại kind/name/namespace trong `events_of` |
| Lỗi apiserver (`Status.message`) | untrusted | echo body | `map_kube_error` (chỉ token `reason`); test marker 403/404/body hỏng/quá lớn |
| apiserver treo (trước header **hoặc** giữa body) | — | command treo | 1 timeout bao gửi + đọc body (test `hung_server` + `stalled_body`) |
| **Tồn dư (không đóng ở đây):** `handle_api_errors` của kube đọc body lỗi 4xx/5xx không trần + log `debug` (M2/L1 08a) | — | RAM/log khi có tracing subscriber | ghi nhận; khi thêm subscriber phải lọc `kube_client` (follow-up M2 chung với CS-15/17) |

Không secret/token qua IPC; không ghi kubeconfig (DECISIONS #29); không shell-out; không dependency; không capability mới (command thường).

## Điểm nóng merge (song song CS-17 Bước A/B, CS-13a-1)

| File | CS-08b-1 | Khác | Cách giảm |
|---|---|---|---|
| `crates/k8x-kube/src/lib.rs`, `crates/k8x-app/src/lib.rs` | `pub mod events;` · `collect_commands!` thêm `inspect::resource_events` | CS-17 thêm `metrics` + 2 command; CS-13a-1 thêm discovery | giữ cả hai dòng |
| `ui/src/lib/bindings.ts` | regen | CS-17/13a regen | **không** merge tay: lấy bản base rồi `just gen-types` |
| `ui/src/lib/api.ts` | import riêng sau import `mock-data` + khối cuối file | CS-17 sửa import `./bindings` + khối cuối file | hunk import tách; khối cuối giữ cả hai |
| `ui/src/components/inspector/InspectorView.tsx` | prop `loadEvents` + render `InspectorEvents` | **CS-17 Bước B** dự kiến prop `loadUsage` + `UsageSection.tsx` (cùng pattern) | prop/section riêng — xung đột vài dòng, resolve tay |
| `docs/vi/design/ipc-contract.md` / `ui-shell.md` | §19 / §19 cuối file | CS-17 §17/§17; CS-13a-1 §18 (ui-shell đang chờ đánh số lại) | append; nếu số mục trùng khi rebase ⇒ đánh lại số theo thứ tự merge |
| `docs/vi/TASKS.md` | chỉ dòng CS-08 | CS-17/13a dòng riêng | dòng khác nhau |

## Test strategy (đã commit `[red]`)

- Rust (không cần cluster): `crates/k8x-kube/tests/pod_events.rs` (fixture JSON + fake apiserver loopback `std::net`: treo trước header, treo giữa body, body quá trần, body đúng trần, 403/404/body hỏng có marker) + 1 e2e gate `K8X_E2E` (`just it "-E 'binary(pod_events)'"`); `crates/k8x-core/tests/wire_events.rs` (shape JSON + `validate_events_args`).
- UI (vitest): `lib/inspect/events.test.ts`, `lib/api.events.test.ts`, `components/inspector/InspectorView.events.test.tsx`.
- `k8x-app` không có test target (tauri#14580) ⇒ thân command kiểm bằng review + EVD.

## Evidence plan (04-evidence.md)

- **EVD-cs-08b-1-1** (ảnh): inspector pod CrashLoop/OOMKilled trên kind có mục Events: dòng `⚠ Warning BackOff 2m (x12 over 1h) from kubelet, <node>`; heading `Events (N · W warnings)`.
- **EVD-cs-08b-1-2** (ảnh): RBAC thiếu `list events` (user hạn chế trên kind) ⇒ describe vẫn hiện, mục Events báo `Forbidden — …` + Retry; và trạng thái rỗng.
- **EVD-cs-08b-1-3** (log thật): `just check` + `just ui-check` + `BASE_REF=ai/cc/p1-integration just guard` + `just it "-E 'binary(pod_events)'"` trên kind.
- Mask: chỉ cluster kind/fixture.

## Câu hỏi mở cho architect (không chặn — mặc định = phương án đã freeze)

1. **Tách CS-08b → 08b-1 (events) / 08b-2 (volumes/probes/…)?** → **Mặc định: có** (§Phạm vi).
2. **`involvedObject.uid`:** StatefulSet tái dùng tên pod ⇒ có thể hiện event của pod tiền nhiệm cùng tên (trong ~1 h). kubectl lọc thêm `uid`. → **Mặc định: chỉ kind+name** (`PodDescribe` không có `uid`; thêm `uid` = arg optional additive sau, khi 08b-2/CS-13a có uid). Message/age giúp phân biệt.
3. **Thứ tự hiển thị:** mới nhất trước (đã pin test) hay cũ nhất trước như kubectl? → **Mặc định: mới nhất trước.**
4. **Tải events tuần tự sau describe** (không song song)? → **Mặc định: tuần tự** (tránh 2 khung lỗi; chi phí ~1 RTT).
5. **Live events (watch)?** → **Mặc định: không** — snapshot + Refresh như describe; live khi có `resource_watch {gvr}` (CS-13a).
6. **`MAX_EVENTS = 100`, `limit = 500`, 2 MiB** đủ? → **Mặc định: có** (kubectl không giới hạn; pod CrashLoop thường < 20 event nhờ gộp `count`). Khi server còn trang (`continue`), 500 item nhận được theo thứ tự key, **không chắc** là mới nhất ⇒ copy cắt là trung tính ("more exist; the list may be incomplete"), không hứa "newest"; phân trang thêm = follow-up nếu cần.
7. **Mask URL userinfo trong message event** (lệch kubectl)? → **Mặc định: có.**
8. **Zero-width L3 cho `describe::sanitize_text`/`sanitizeLogText`:** → **Mặc định: để CS-08b-2/ruling riêng** (đổi hành vi frozen).
9. **CS-08b-2 shape** (mâu thuẫn spec): → **Mặc định: (a) DTO + command riêng `resource_describe_pod_spec`.**
10. **Probe `exec.command`:** ẩn hẳn / chỉ basename argv[0] / hiện argv đã mask? → **Mặc định: `exec (<basename argv[0]>)`**, không argv; httpGet headers chỉ tên; path bỏ query.
