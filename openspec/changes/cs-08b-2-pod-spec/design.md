# CS-08b-2 — Design: Inspector pod — Volumes / Mounts / Probes / Scheduling + copy-name (`resource_describe_pod_spec`)

- **Zone:** **B** (`crates/k8x-kube/src/pod_spec.rs`, `crates/k8x-app/src/inspect.rs`; `k8x-kube/src/lib.rs` + `k8x-app/src/lib.rs` chỉ 1 dòng wire do planner làm) + **C** (`ui/**`, docs). **Không Zone A.**
- **Implementer:** **OpenCode** (B + C, theo layer ở tasks.md). Escalate Claude nếu 2 lần CI đỏ hoặc cần Zone A. `security-reviewer` **bắt buộc** trước merge (IPC mới đọc pod object untrusted chứa nhiều vị trí secret: probe exec argv / httpGet headers + query, `csi.volumeAttributes`, `flexVolume.options`, token audience).
- **Base:** `ai/cc/p1-integration` @ `26c8a77` (CS-01..06, 06b-1, 08a, 08b-1, 13a-1/2, 15, 16a/b, 17 A+B, 18a/b, H1/H1c). **Deps mới: không.**
- **Gate (DECISIONS #28):** chạm `ui/` ⇒ `feature.md` + `ui-ux.md` + `design-review.md` `VERDICT: APPROVED` trước khi code. Testid/label/copy đã pin trong test = frozen; ui-ux chỉ tinh chỉnh phần chưa pin (vị trí mục "Pod spec", spacing, nhóm con/tiêu đề phụ, tone, cách hiển thị nút copy-name). Planner **không** viết 3 file đó.

## Phạm vi

| Trong CS-08b-2 | Ngoài (để sau) |
|---|---|
| Volumes (loại + **tên** tham chiếu), volumeMounts theo container, probes liveness/readiness/startup (handler + thời gian), tolerations, nodeSelector, **tóm tắt affinity (chỉ đếm)**, nút **copy-name** (UXR-16) | "Copy as kubectl" trong inspector (CS-16 `cliEquivalent` / CS-20); `message` của container state/condition (follow-up ruling 1 của 08a — cần đổi `PodDescribe` frozen); lifecycle hooks, securityContext, imagePullSecrets, topologySpreadConstraints, nội dung term affinity; secret/configMap `items` (key→path) |

## Sự thật đã kiểm (planner, mã nguồn thật)

1. **`PodDescribe` không mở rộng được** mà không sửa test READ-ONLY (design 08b-1 §"Mâu thuẫn spec": struct literal + `assert_eq!` toàn JSON ở `wire_describe.rs`; `T | null` bắt buộc trong `MOCK_POD_DESCRIBE`/`api.describe.test.ts`) ⇒ DTO + command riêng (08b-1 Q9 mặc định (a)).
2. **`describe::describe_pod` dùng `Api::get`** — không trần byte của k8x, kube log toàn body ở `warn` khi decode lỗi (tồn dư CS-08a M2, ghi trong module doc). CS-08b-2 **không** tái dùng đường này: dùng `crate::discovery::fetch_capped` (`pub(crate)`, CS-H1c 6A — `Client::send` + đọc frame có trần; 2xx ≤ `cap`, 4xx/5xx ≤ 64 KiB, phân loại theo HTTP status; kube không thấy/log body) với `CappedGet::Get(pod)`.
3. **kube-core 5.0.0 `Request::get(name, &GetParams::default())`** dựng `"<url_path>/<name>"` **không** có `?` khi không có `resourceVersion` (`kube-core-5.0.0/src/request.rs:82–95`) ⇒ test `gets_the_pod_once_and_reduces_it` so khớp target chính xác `/api/v1/namespaces/<ns>/pods/<pod>`.
4. **Pattern decode có trần** (CS-H1 item 2 / H1c): `metrics.rs`/`table.rs` mỗi file có `BoundedVec<T, CAP>` private (Visitor `SeqAccess`, phần tử quá trần drain bằng `IgnoredAny`, cờ `overflow`); `events.rs` có `RawEvent` hẹp (`#[serde(default)]`, field không khai báo bị serde bỏ qua). Không có helper dùng chung ⇒ `pod_spec.rs` có bản private riêng (tiền lệ: mỗi module một bản; **không** refactor file khác).
5. **specta rc.26 + serde internally-tagged enum:** `rename_all = "camelCase"` trên enum chỉ đổi tên **variant**; field nhiều từ trong struct-variant cần `#[serde(rename = "…")]` từng field (đã kiểm bằng `just gen-types`: `secretName`, `claimName`, `readOnly`, `sizeLimit`, `hostPathType`, `nodePublishSecretName`, `storageClass`, `expirationSeconds` sinh đúng). Unit variant ⇒ `{ type: "downwardApi" }`. specta cấm `i64/u64` ⇒ `expirationSeconds`/`tolerationSeconds` = `u32` bão hoà (âm → 0). `KeyValue`/`ContainerKind` dùng lại, không sinh trùng tên. Tên type mới không đụng tên sẵn có trong `bindings.ts` (đã grep).
6. **Không cần capability/permission (không Zone A):** `crates/k8x-app/capabilities/default.json` chỉ có `core:default`, `build.rs` = `tauri_build::build()` (không app manifest) ⇒ app command không bị permission-gate; CS-08b-1 `resource_events` / CS-17 `resource_pod_usage` đã ship không đổi capability. `resource_describe_pod_spec` đã wire vào `collect_commands!` + `bindings.ts` regen ở `[red]`.
7. **`copyText`** (`ui/src/lib/clipboard.ts`, CS-06b-1) — web `navigator.clipboard`, không plugin/capability; reject (không throw đồng bộ) khi lỗi; không log text.
8. **Spike UI bỏ đi** (planner viết bản tối thiểu `podSpec.ts` + `describePodSpec` + `InspectorPodSpec` (copy nguyên vòng đời của `InspectorEvents`) + default prop/render/copy-name trong `InspectorView`, đặt section trước khối Containers, rồi khôi phục stub — **không commit**): `vitest run` **1001/1001** (961 cũ + 40 mới, gồm `InspectorView.test.tsx`, `App.inspector.test.tsx`, events/usage/in-flight/StrictMode — không test cũ nào vỡ vì thêm section thứ 4, nút thứ 3 ở header, `role="status"` mới), `tsc` sạch. Với stub: **962/1001**, 39 đỏ đều là test mới.
9. **Rust với stub** (`cargo nextest run -E 'binary(pod_spec) | binary(wire_pod_spec)' --no-fail-fast`): `pod_spec` 31 test — **đỏ 26**, xanh 5 guard (`frozen_constants`, `empty_spec_is_empty_not_truncated`, `missing_spec_is_an_empty_payload`, `invalid_names_make_zero_requests` — stub đã validate trước mọi request —, `e2e_pod_spec_of_coredns` bỏ qua khi không có `K8X_E2E`); `wire_pod_spec` 1 xanh (chống drift shape); `pod_spec_amplification` 8 — **đỏ 8** (stub trả rỗng ⇒ thiếu nội dung/`truncated`; bản cài đặt đúng phải decode được body hợp lệ ~100k phần tử với đỉnh bộ nhớ < 1 MiB). Rust cũ **434/434** xanh (`cargo nextest run --workspace --no-fail-fast`: 474 test, 34 đỏ đều là test mới).
10. **etcd** giới hạn ~1.5 MiB/object (protobuf); bản JSON của apiserver lớn hơn (managedFields, last-applied) ⇒ trần body **4 MiB** (events: 2 MiB cho cả list có `limit=500`).
11. **`just guard` / test-integrity:** `BASE_REF=26c8a77 just guard` ⇒ `zoneA=0 zoneB=7`; test-integrity báo **10 finding** = các dòng `unsafe` (allocator đếm byte, mỗi khối có `// SAFETY:`) trong `crates/k8x-kube/tests/pod_spec_amplification.rs` — **dự kiến**, được phép theo DECISIONS #31 (chỉ file test); Claude gắn `integrity-ack` (tiền lệ CS-H1c design-review mục 4). Guard chạy trên `BASE...HEAD` nên chỉ đo được sau commit.

## Lệch có chủ đích

1. **Hàm thuần nhận bytes** (`pod_spec_of(&[u8])` = decode + rút gọn), không nhận `&Pod` như `describe_of` / `List<Event>` như `events_of`: tính chất bảo mật chính nằm **trong decode** (giá trị secret không bao giờ thành `String`, mảng bị cắt ngay khi deserialize) ⇒ test thuần phải chạm được decode (test `poison_pod_never_leaks_secret_material`, `huge_unread_fields_are_skipped`, `list_caps_*`).
2. **Trần 4 MiB** (≠ 2 MiB của events) — §Sự thật 10.
3. **`exec`** = basename của `argv[0]` **chỉ khi** khớp `[A-Za-z0-9._+-]{1,64}`, ngược lại `None` (chặt hơn 08b-1 Q10 "basename argv[0]": `TOKEN=…`, `user@host:…`, chuỗi có khoảng trắng bị loại). Không bao giờ argv[1..]; không đếm argc.
4. **httpGet path** cắt tại `?` **hoặc** `#` đầu tiên trên chuỗi **thô** (trước sanitize); rỗng/vắng ⇒ `/`. `host` qua `sanitize_event_text` (mask userinfo). Header: **chỉ tên**; giá trị **không bao giờ được decode**.
5. **Probe của ephemeral container** luôn `None` (API cấm; không decode).
6. **nodeSelector không redact** theo tên khoá (khác labels/annotations của 08a): là nhãn lập lịch, kubectl hiện nguyên — Q3.
7. **Secret/configMap `items` không hiện** (08b-1 cho phép "tên khoá → path"): kubectl describe cũng không hiện; bớt bề mặt — Q8.
8. **Copy-name** copy tên lấy từ `activity.target` (`podOfInspectorTarget`, đã đi qua route/validate), **không** từ `data.name` (chuỗi cluster đã sanitize — có thể chứa U+FFFD/marker cắt).
9. **Trần đếm affinity** = 64/nhóm (vượt ⇒ báo 64 + `truncated`) để decode không cấp phát theo số term.

## Frozen interfaces

### Rust — `crates/k8x-kube/src/pod_spec.rs` (mới; stub đã commit — module doc = contract đầy đủ, đọc trước khi code)

Hằng số (test `frozen_constants`): `POD_SPEC_TIMEOUT = 10 s`, `MAX_POD_SPEC_BYTES = 4 MiB`, `MAX_VOLUMES = 128`, `MAX_MOUNTS_PER_CONTAINER = 64`, `MAX_PROJECTED_SOURCES = 16`, `MAX_PROBE_HEADERS = 16`, `MAX_TOLERATIONS = 64`, `MAX_NODE_SELECTOR = 32`, `MAX_AFFINITY_TERMS: u32 = 64`, `MAX_PATH_BYTES = 512`, `MAX_EXEC_NAME_BYTES = 64`, `MAX_TOKEN_BYTES = 64`, `OTHER_VOLUME_SOURCES` (20 tên tĩnh, thứ tự cố định). Dùng lại: `describe::{MAX_DESCRIBE_CONTAINERS (64, chung main+init+ephemeral), MAX_NAME_BYTES (253), MAX_QUANTITY_BYTES (64), TRUNCATION_MARKER, KeyValue, sanitize_text}`, `events::sanitize_event_text`, `log_stream::ContainerKind`.

```rust
pub fn pod_spec_of(body: &[u8]) -> Result<PodSpecDescribe, K8xError>;            // pure: narrow bounded decode + reduce
pub async fn describe_pod_spec(conn: &ClusterConnection, namespace: &str, pod: &str, timeout: Duration)
    -> Result<PodSpecDescribe, K8xError>;

// Wire (Serialize + specta::Type, camelCase; enums internally tagged `type`, variants camelCase):
pub struct PodSpecDescribe { volumes: Vec<VolumeInfo>, containers: Vec<ContainerSpecInfo>,
    tolerations: Vec<TolerationInfo>, node_selector: Vec<KeyValue>, affinity: Option<AffinitySummary>, truncated: bool }
pub struct VolumeInfo { name: String, source: VolumeSourceInfo }
pub enum VolumeSourceInfo {
    Secret { secret_name: Option<String>, optional: bool }, ConfigMap { name: Option<String>, optional: bool },
    Projected { sources: Vec<ProjectedSourceInfo> }, PersistentVolumeClaim { claim_name: String, read_only: bool },
    EmptyDir { medium: Option<String>, size_limit: Option<String> }, HostPath { path: String, host_path_type: Option<String> },
    DownwardApi, Csi { driver: String, read_only: bool, node_publish_secret_name: Option<String> },
    Ephemeral { storage_class: Option<String> }, Nfs { server: String, path: String, read_only: bool },
    Other { kind: String /* one of OTHER_VOLUME_SOURCES */ }, Unknown }
pub enum ProjectedSourceInfo { ServiceAccountToken { expiration_seconds: Option<u32> },
    Secret { name: Option<String>, optional: bool }, ConfigMap { name: Option<String>, optional: bool },
    DownwardApi, Other { kind: String /* clusterTrustBundle | podCertificate */ }, Unknown }
pub struct ContainerSpecInfo { name: String, kind: ContainerKind, mounts: Vec<VolumeMountInfo>,
    liveness: Option<ProbeInfo>, readiness: Option<ProbeInfo>, startup: Option<ProbeInfo> }
pub struct VolumeMountInfo { name: String, mount_path: String, sub_path: Option<String>, read_only: bool }
pub struct ProbeInfo { handler: ProbeHandler, initial_delay_secs: u32, timeout_secs: u32, period_secs: u32,
    success_threshold: u32, failure_threshold: u32 }
pub enum ProbeHandler { Exec { command: Option<String> },
    HttpGet { scheme: String, host: Option<String>, port: String, path: String, headers: Vec<String> },
    TcpSocket { host: Option<String>, port: String }, Grpc { port: i32, service: Option<String> }, Unknown }
pub struct TolerationInfo { key, operator, value, effect: Option<String>, toleration_seconds: Option<u32> }
pub struct AffinitySummary { node_required_terms, node_preferred_terms, pod_affinity_required,
    pod_affinity_preferred, pod_anti_affinity_required, pod_anti_affinity_preferred: u32 }
```

Quy tắc (frozen — module doc + test `crates/k8x-kube/tests/pod_spec.rs`, shape `crates/k8x-core/tests/wire_pod_spec.rs`):
- **Decode:** `k8s_openapi::serde_json::from_slice` vào struct `Raw*` **private, hẹp** — chỉ khai báo field DTO đọc; **cấm** `serde_json::Value` và `k8s_openapi::api::core::v1::Pod` toàn phần; mọi mảng là `BoundedVec`-style (cắt khi deserialize, drain `IgnoredAny`, set `truncated`); nodeSelector = map có trần, trả **`MAX_NODE_SELECTOR` khoá nhỏ nhất** theo thứ tự byte (thứ tự khoá trong JSON không xác định ⇒ phải xem hết khoá): Visitor `MapAccess` giữ `BTreeMap` tối đa `MAX_NODE_SELECTOR + 1` mục, vượt thì bỏ khoá lớn nhất (bộ nhớ bị chặn, `O(n log 32)`), `truncated` khi tổng số khoá > `MAX_NODE_SELECTOR` (test `list_caps_*`: 33 khoá ⇒ 32, đầu là `k000`; `pod_spec_amplification::node_selector_is_capped_while_decoding`: 100k khoá thứ tự **giảm dần** ⇒ giữ `k000000`…); `exec.command` decode **chỉ phần tử đầu**, phần còn lại drain; affinity decode **chỉ đếm** (drain `IgnoredAny`, bão hoà ở `MAX_AFFINITY_TERMS`). `kind`/`apiVersion` có mặt phải là `Pod`/`v1`. Field được đọc mà sai kiểu ⇒ lỗi (`invalid pod response`); field không đọc ⇒ bỏ qua dù sai kiểu/khổng lồ.
- **Thứ tự chọn nguồn volume:** `secret` → `configMap` → `projected` → `persistentVolumeClaim` → `emptyDir` → `hostPath` → `downwardAPI` → `csi` → `ephemeral` → `nfs` → `OTHER_VOLUME_SOURCES` (thứ tự hằng) → `Unknown`. Probe handler: `exec` → `httpGet` → `tcpSocket` → `grpc` → `Unknown`.
- **Cap byte:** tên (volume, secret, configMap, claim, driver, csi secret, storageClass, nfs server, container, mount name, header, toleration key/value, nodeSelector key/value, grpc service, tcp/http host) = `MAX_NAME_BYTES`; path (mountPath, subPath, hostPath, nfs path, http path) = `MAX_PATH_BYTES`; token (scheme, port, medium, hostPathType, operator, effect) = `MAX_TOKEN_BYTES`; `sizeLimit` = `MAX_QUANTITY_BYTES`. Mọi chuỗi qua `describe::sanitize_text` (host qua `events::sanitize_event_text`). `Option` rỗng ⇒ `None`.
- **Thời gian probe:** vắng ⇒ mặc định k8s (0/1/10/1/3); âm ⇒ 0. `tolerationSeconds`/`expirationSeconds`: âm ⇒ 0, > `u32::MAX` ⇒ `u32::MAX`.
- **`describe_pod_spec`:** validate ns (label) rồi pod (subdomain) **trước mọi request** → `IpcValidation` bắt đầu bằng `namespace`/`pod`; **một** `GET /api/v1/namespaces/<ns>/pods/<pod>` (không query) qua `fetch_capped(conn.client(), "/api/v1/namespaces/<ns>/pods", CappedGet::Get(pod), None, MAX_POD_SPEC_BYTES)`; **một** `tokio::time::timeout(timeout, …)` bao gửi + đọc body + decode. Ánh xạ lỗi: `FetchError::Kube(BuildRequest)` / `FetchError::Read` / decode ⇒ `K8s{Unknown,"invalid pod response"}`; `FetchError::TooLarge` ⇒ `K8s{Unknown,"response too large"}`; `FetchError::Kube(e)` ⇒ `map_kube_error(&e, "get", "pods", Some(ns))`; hết giờ ⇒ `K8s{Unknown,"timeout"}`. Hint tĩnh. **Cấm** `Api::get` / `Client::request*` / `describe::describe_pod`. Không log.

### Rust — `crates/k8x-app/src/inspect.rs` (thêm; stub đã commit, wire + bindings đã regen)

```rust
#[tauri::command] #[specta::specta]
pub async fn resource_describe_pod_spec(state: tauri::State<'_, AppState>, cluster_id: String,
    namespace: String, pod: String) -> Result<k8x_kube::pod_spec::PodSpecDescribe, IpcError>;
```
Thân = y hệt `resource_describe_pod`: `validate_describe_args` (CS-08a, đã test ở `wire_describe.rs`) → clone `Arc<ClusterConnection>` rồi **nhả lock** (`NotFound`, không auto-connect) → `describe_pod_spec(.., POD_SPEC_TIMEOUT)` → `IpcError::from`. Không task/event/state.

### TypeScript — pure (`ui/src/lib/inspect/podSpec.ts`, stub đã commit — header file = contract)

`volumeSourceText`, `projectedSourceText`, `isHostPathVolume`, `mountText`, `probeHandlerText`, `probeText`, `tolerationText`, `nodeSelectorText`, `affinityText`, `hasPodSpecDetails` (chuỗi chính xác pin ở `podSpec.test.ts`; mọi chuỗi cluster qua `displayText`).

### TypeScript — `ui/src/lib/api.ts` (stub đã commit, khối cuối file)

Type: `PodSpecDescribe`, `VolumeInfo`, `VolumeSourceInfo`, `ProjectedSourceInfo`, `ContainerSpecInfo`, `VolumeMountInfo`, `ProbeInfo`, `ProbeHandler`, `TolerationInfo` (= `*_Serialize`), `AffinitySummary`. `describePodSpec(clusterId, namespace, pod): Promise<PodSpecDescribe>` — Tauri: `commands.resourceDescribePodSpec(clusterId, namespace, pod)`, `IpcError` reject nguyên dạng; mock: `MOCK_POD_SPEC[pod]` (`Object.hasOwn`, deep copy) → pod thuộc `MOCK_PODS` ⇒ deep copy `EMPTY_POD_SPEC` → 404 như `describePod` (test `api.podSpec.test.ts`). Fixture: `ui/src/lib/inspect/podSpec.fixtures.ts` (READ-ONLY).

### TypeScript — `ui/src/components/inspector/InspectorPodSpec.tsx` (mới; stub = props/type, header = contract)

Props `{ clusterId, namespace, pod, loadPodSpec: LoadPodSpec, reloadToken: number }`; `LoadPodSpec = (clusterId, namespace, pod) => Promise<PodSpecDescribe>`. **Vòng đời = `InspectorEvents` y hệt** (layout effects, in-flight cap CS-H1 §5, reset StrictMode CS-H1c L3 — test `InspectorPodSpec.loading.test.tsx`).

| Phần tử | Định danh | Hành vi |
|---|---|---|
| root | `<section data-testid="inspector-podspec" aria-label="Pod spec">` + heading đầu tiên `Pod spec` | chỉ mount khi describe đã hiện |
| loading | `inspector-podspec-loading` "Loading pod spec…" | chỉ lần tải đầu; Refresh giữ nội dung cũ |
| lỗi | `inspector-podspec-error` (`role="alert"`, `errorText`) + `inspector-podspec-retry` "Retry" | Retry chỉ tải lại pod spec; describe vẫn hiện |
| rỗng | `inspector-podspec-empty` | `No volumes, probes or scheduling constraints.` (khi `!hasPodSpecDetails`) |
| volumes | `<ul data-testid="inspector-volumes">` · `<li data-testid="inspector-volume-<i>">` | `⟨name⟩: volumeSourceText`; hostPath: `⚠` aria-hidden + tone warn (D3) |
| container | `inspector-podspec-container-<name>` (chỉ khi có mount/probe) | tên + ` (init)`/` (ephemeral)`; `<ul data-testid="inspector-mounts-<name>">` (`mountText`); `inspector-probe-<name>-liveness|readiness|startup` = `Liveness: `/`Readiness: `/`Startup: ` + `probeText` |
| scheduling | `<ul data-testid="inspector-tolerations">`, `<ul data-testid="inspector-node-selector">`, `inspector-affinity` (`Affinity: ` + `affinityText`) | mỗi phần chỉ khi có dữ liệu |
| cắt | `inspector-podspec-truncated` | `Pod spec truncated — some entries were cut to fit the inspector bounds.` |

### TypeScript — `ui/src/components/inspector/InspectorView.tsx` (prop additive; stub = chỉ type)

- `loadPodSpec?: LoadPodSpec` — vắng ⇒ `describePodSpec`. Render `<InspectorPodSpec … reloadToken={loadTick} />` **bên trong** nội dung describe (vị trí do ui-ux chốt; spike đặt trước khối Containers). Refresh ⇒ describe + usage + events + pod spec.
- `copyName?: CopyName` (`(text) => Promise<void>`, export type) — vắng ⇒ `copyText`. Nút `<button data-testid="inspector-copy-name">Copy name</button>` ở header nội dung; click ⇒ `copyName(podOfInspectorTarget(target))`; trạng thái `inspector-copy-status` (`role="status"`) `Copied` / `Copy failed` chỉ sau click đầu tiên; không throw.
- Mọi testid/hành vi 08a/08b-1/17 giữ nguyên (`InspectorView.test.tsx`, `App.inspector.test.tsx`, events/usage tests xanh **không sửa** — đã chứng minh bằng spike).

## Threat model (Zone B)

| Nguồn | Tin cậy | Rủi ro | Biện pháp |
|---|---|---|---|
| Arg IPC (`clusterId`, `namespace`, `pod`) | untrusted | tiêm path/query (`p?watch=true`, `../secrets`, `p/exec`) đọc object khác/subresource | `validate_describe_args` (biên) + `describe_pod_spec` validate DNS-1123 **trước** mọi request (test 0 request); URL dựng từ tên đã validate; chỉ `GET` một pod — không verb ghi, không subresource, không đọc Secret |
| Body pod (2xx) | untrusted, có thể độc/khổng lồ | phình RAM (mảng `{}` lớn → struct to), log body | `fetch_capped` 4 MiB (kube không thấy body); decode hẹp + mảng cắt khi deserialize + đếm affinity bão hoà; không `Value`/`Pod` toàn phần |
| Body lỗi (4xx/5xx) | untrusted | echo `Status.message`, đọc không trần | `fetch_capped` ≤ 64 KiB, phân loại theo HTTP status, `Status.reason` chỉ token (CS-H1 M3); lỗi tĩnh (test marker 403/404/body hỏng/quá lớn) |
| **Secret trong pod spec**: env value/valueFrom, `command`/`args`, probe `exec` argv, httpGet header values + query/fragment, `csi.volumeAttributes`, `flexVolume.options`/`secretRef`, SA token `audience`, `gitRepo.repository` (userinfo), `azureFile.secretName`, `imagePullSecrets`, annotations/last-applied, managedFields | **bí mật** | lộ qua IPC/DOM/clipboard | **allow-list**: các field này **không được khai báo** trong `Raw*` ⇒ không bao giờ thành `String`; exec chỉ basename argv[0] allow-list; path cắt `?`/`#` trên chuỗi thô; header chỉ tên; volume lạ ⇒ chỉ tên loại tĩnh. Test `poison_pod_never_leaks_secret_material` (marker ở mọi vị trí trên, kiểm JSON DTO) |
| Chuỗi hiển thị (tên, path, toleration, nodeSelector) | untrusted | control/bidi/zero-width spoof, markup vào DOM, chuỗi dài | `sanitize_text` (chính sách ký tự chung CS-H1) + cap byte + marker; host qua `sanitize_event_text` (mask userinfo); UI `displayText` lần 2 + text node (test `<img>`/`<marquee>`) |
| apiserver treo (trước header **hoặc** giữa body) | — | command treo | 1 timeout bao gửi + đọc body (test `hung_server` + `stalled_body`) |
| Clipboard (copy-name) | — | copy chuỗi cluster đã bị spoof | copy tên từ `activity.target` (đã đi qua route), không từ DTO; `copyText` không log |

Không secret/token qua IPC; không ghi kubeconfig (DECISIONS #29); không shell-out; không dependency; không capability mới; không `tracing` tên/payload.

## Zone A follow-up cho Claude

**Không có.** (Command thường không cần capability — §Sự thật 6. Không đụng `client.rs`, `*redact*`, auth/kubeconfig.)

## Điểm nóng merge

| File | CS-08b-2 | Cách giảm |
|---|---|---|
| `crates/k8x-kube/src/lib.rs`, `crates/k8x-app/src/lib.rs` | `pub mod pod_spec;` · `inspect::resource_describe_pod_spec` cuối `collect_commands!` | giữ mọi dòng |
| `ui/src/lib/bindings.ts` | regen | **không** merge tay: lấy bản base rồi `just gen-types` |
| `ui/src/lib/api.ts` | khối cuối file (import riêng trong khối) | khối cuối giữ cả hai |
| `ui/src/components/inspector/InspectorView.tsx` | 2 prop + render section + nút copy | resolve tay vài dòng |
| `docs/vi/design/ipc-contract.md` / `ui-shell.md` | §24 / §23 cuối file | đánh lại số theo thứ tự merge nếu trùng |
| `docs/vi/TASKS.md` | chỉ dòng CS-08 | — |

## Test strategy (đã commit `[red]`)

- Rust — **bộ nhớ khi decode** (`crates/k8x-kube/tests/pod_spec_amplification.rs`, allocator đếm byte như CS-H1c `alloc_amplification.rs`, `unsafe` chỉ trong file test — DECISIONS #31): body hợp lệ < 4 MiB với ~100k phần tử ở từng danh sách (volumes, mounts, tolerations, nodeSelector **theo thứ tự khoá giảm dần**, argv exec, headers, term affinity, projected sources) ⇒ decode thành công, đỉnh < 1 MiB, `truncated`, đúng trần. Đây là test duy nhất phân biệt "cắt khi deserialize" với "decode hết rồi cắt".
- Rust (không cần cluster): `crates/k8x-kube/tests/pod_spec.rs` — thuần (JSON fixture → `pod_spec_of`: từng loại volume/projected/csi, mounts main/init/ephemeral, httpGet/exec/tcp/grpc/timing, tolerations, nodeSelector, affinity, caps + `truncated`, sanitize/cap, **poison**, field khổng lồ không đọc, body hỏng) + fake apiserver loopback `std::net` (0 request khi tên sai, đúng 1 GET đúng path, 403/404/body hỏng/quá trần/đúng trần, treo trước header, treo giữa body) + 1 e2e `K8X_E2E` (CoreDNS trên kind: configMap volume, projected SA token, httpGet liveness/readiness, tolerations). `crates/k8x-core/tests/wire_pod_spec.rs` (shape JSON toàn phần).
- UI (vitest): `lib/inspect/podSpec.test.ts`, `lib/api.podSpec.test.ts`, `components/inspector/InspectorView.podSpec.test.tsx` (section + copy-name), `components/inspector/InspectorPodSpec.loading.test.tsx` (in-flight + StrictMode, cả hai chế độ).
- `k8x-app` không có test target (tauri#14580) ⇒ thân command kiểm bằng review + EVD.

## Evidence plan (04-evidence.md; DECISIONS #32)

- **EVD-cs-08b-2-1** (ảnh, GUI): inspector pod CoreDNS / pod fixture có mục Pod spec (volumes kèm projected token chỉ loại, mounts, probes kiểu kubectl, tolerations, nodeSelector) + nút Copy name → `Copied`. — **`deferred (pre-demo)`** (DECISIONS #32).
- **EVD-cs-08b-2-2** (ảnh, GUI): volume hostPath (⚠ + chữ) và khung lỗi riêng của mục Pod spec + Retry trong khi describe vẫn hiện (describe cũng cần `get pods` nên không tái tạo bằng RBAC thật — chụp từ một lần chạy với loader lỗi giả, ghi rõ cách tái tạo trong EVD) — **`deferred (pre-demo)`**.
- **EVD-cs-08b-2-3** (log thật, **bắt buộc**): `just check` + `just ui-check` + `BASE_REF=26c8a77 just guard` + `just kind-up && just it "-E 'binary(pod_spec)'"` (kèm e2e CoreDNS).
- Mask: chỉ cluster kind/fixture.

## Câu hỏi mở (không chặn — mặc định = phương án đã freeze)

1. **Probe `exec`:** ẩn hẳn / basename argv[0] / argv đã mask? → **Mặc định: basename argv[0] chỉ khi khớp `[A-Za-z0-9._+-]{1,64}`**, không argv khác, không argc. Lý do: argv thường chứa token/password (`curl -H "Authorization: Bearer …"`, `--password=…`); tên chương trình đủ để nhận ra loại kiểm tra.
2. **Affinity:** đếm / hiện biểu thức? → **Mặc định: chỉ đếm** (required/preferred × node/pod/podAnti); biểu thức = follow-up nếu cần (giá trị label có thể dài/nhiều).
3. **nodeSelector redact theo tên khoá nhạy cảm** (như labels 08a)? → **Mặc định: không** (nhãn lập lịch, kubectl hiện nguyên; `is_sensitive_name` là private trong `describe.rs` — không sửa file đó).
4. **Trần body 4 MiB** đủ? → **Mặc định: có** (etcd ~1.5 MiB protobuf).
5. **Tải pod spec khi nào?** → **Mặc định: sau khi describe hiện, song song với Usage/Events** (mỗi section độc lập, mỗi section ≤ 1 request in-flight); thêm 1 `GET pod` mỗi Refresh — chấp nhận (snapshot).
6. **Vị trí mục Pod spec** → **Mặc định: ui-ux chốt** (đề xuất: sau khối Containers, trước Conditions; spike đặt trước Containers — test không pin vị trí).
7. **"Copy as kubectl" trong inspector** → **Mặc định: hoãn** sang CS-16 (`cliEquivalent`) / CS-20.
8. **Secret/configMap `items` (key→path)** → **Mặc định: không hiện**.
9. **`message` của state/condition** (follow-up 08a ruling 1) → **Mặc định: ngoài phạm vi** (cần ruling sửa `PodDescribe` frozen).
10. **Lifecycle hooks / securityContext / imagePullSecrets / topologySpreadConstraints** → **Mặc định: ngoài phạm vi** (hooks có argv như exec probe — cần quy tắc riêng).
