# CS-08a — Design: chọn row + phím chữ trên row (UXR-5) + Inspector pod (describe, requests/limits/QoS/OOM)

- **Zone:** **B** (`crates/k8x-kube/src/describe.rs`, `crates/k8x-app/src/inspect.rs`) + **C** (`ui/**`, docs). **Không Zone A** (chỉ *gọi* `k8x_core::redact::{is_sensitive_key, REDACTED}` — file `*redact*` không sửa).
- **Implementer:** **OpenCode** (B + C, theo layer ở tasks.md). Escalate Claude nếu 2 lần CI đỏ hoặc cần Zone A. `security-reviewer` bắt buộc trước merge (IPC mới trả object cluster untrusted + quy tắc Secret).
- **Base:** `ai/cc/p1-integration` @ `389acea` (CS-01..06, CS-15, CS-18a, CS-18b). **Deps mới: không.**
- **Gate (DECISIONS #28):** chạm `ui/` ⇒ `feature.md` + `ui-ux.md` + `design-review.md` `VERDICT: APPROVED` trước khi code. Testid/label/copy đã pin trong test = frozen; ui-ux chỉ tinh chỉnh phần chưa pin (layout inspector, spacing, icon OOM, vị trí hint). Planner **không** viết 3 file đó.

## Phạm vi (tách CS-08)

| | CS-08a (change này) | CS-08b (task-planner sau, just-in-time) |
|---|---|---|
| Bảng pods | selection theo key, ↑↓/PgUp/PgDn/Home/End, click chọn, `aria-activedescendant` | — |
| Phím UXR-5 | `Enter` inspector · `d` describe · `l` logs (CS-15) · `s`/`y`/`Shift+F` = hint "not available yet" | — (CS-09/10/11 gắn handler thật vào cùng prop) |
| IPC | `resource_describe_pod` | `resource_events` (field selector `involvedObject`, bounded, có thể watch) |
| Inspector | summary, QoS, containers (state/last state/**OOMKilled**/restarts/image/ports/env/envFrom/**requests/limits**), conditions, labels, annotations | mục **Events**, volumes/mounts, probes, tolerations/nodeSelector, "Copy as kubectl"/copy-name (UXR-16) |

Lý do cắt ở Events (không theo gợi ý "08b = resources/QoS/OOM"): requests/limits/QoS/OOM nằm sẵn trong **cùng `GET pod`**, DTO đóng băng 1 lần, không phải thêm field sau; DECISIONS #30 ghi rõ chúng thuộc CS-08. Events là request khác (list theo field selector, cần cap/sort/có thể watch) ⇒ lát dọc riêng.

## Sự thật đã kiểm (planner, mã nguồn thật)

1. `crates/k8x-kube/src/logs.rs` có `pub(crate) is_dns1123_label/is_dns1123_subdomain` (CS-15) ⇒ `describe.rs` dùng lại trong crate, **không** sửa `logs.rs`.
2. `resources::pod_row(&Pod, now).status` = cột STATUS kubectl ⇒ inspector dùng đúng hàm này (header khớp bảng).
3. `kube::Api::get` trả `kube::Error::SerdeError` khi body 200 không phải `Pod`; message serde **trích byte server** (CS-18a L1) ⇒ map sang lỗi tĩnh.
4. tauri-specta rc.26 sinh `resourceDescribePod(clusterId, namespace, pod) → PodDescribe_Serialize` (bindings đã regen trong `[red]`); enum tag nội (`EnvSource`, tag `source`) sinh union đúng.
5. `shellStore` `open` với `zone: "right"` hiện zone + focus zone đó (`focusCore`) — không đổi `liveId` (tab pods ở main vẫn live; test `App.inspector`).
6. `PodsTable.logs.test.tsx` (READ-ONLY) dùng `getAllByRole("cell")` ⇒ **không** đổi role bảng sang `grid` (td sẽ thành `gridcell`). Selection dùng `tabIndex` + `aria-activedescendant` trên `pods-scroll` + `aria-selected` trên `<tr>` (activedescendant vì row ảo hoá bị unmount — roving tabindex sẽ mất focus).
7. `App.onViewKeyDown` chỉ chạy khi `e.target === e.currentTarget` (vùng `pods-view`) ⇒ khi grid focus, `/` và `r` sẽ **im lặng hỏng** nếu không nới điều kiện (test `App.inspector` "/ and r still work…").

## Lệch có chủ đích (so với ipc-contract §6.3, ui-shell §5.2/§6.3)

1. **Tên IPC riêng pods `resource_describe_pod`**, không `resource_describe {gvr}` generic (ipc-contract §6.3 dự kiến). Lý do: giống tiền lệ `resource_watch_pods` / `resource_pod_containers` (ipc §11.6); không đóng băng shape generic trước khi có discovery (CS-13a). Generic về sau = command **mới**, `resource_describe_pod` giữ nguyên. → Q2.
2. **`resource_get` không làm** ở CS-08a (YAML đầy đủ = CS-09, cần quy tắc redact riêng cho spec).
3. **Describe là snapshot** (nút Refresh + "Fetched HH:MM:SS · source: kube API"), không watch. → Q8.
4. **`Enter` và `d` mở cùng một tab inspector** (dedupe CS-18a; không mã hoá "section" vào `target` vì `target` thuộc dedupe key ⇒ sẽ ra 2 tab). Khác nhau ở focus: `Enter` giữ focus ở bảng (duyệt tiếp bằng ↑↓), `d` chuyển focus vào inspector. → Q3.
5. **Phím của tính năng chưa có** (`s` CS-10, `y` CS-09, `Shift+F` CS-11) = **hint không chặn** `role="status"` "`<Label> (<key>) is not available yet`", 4 s, không gọi gì. Không ẩn/không im lặng (D6: không ẩn âm thầm). CS-09/10/11 chỉ việc thêm handler vào `rowActions`. → Q4.
6. **Command/args của container không có trong DTO** (thường mang credential: `--password=…`); kubectl describe có hiện. Xem đầy đủ = YAML (CS-09, phải tự quyết redact). → Q6.
7. **Literal env value hiển thị** (parity kubectl) trừ khi **tên** env nhạy cảm (`is_sensitive_key`) ⇒ `***REDACTED***` + `redacted: true`. `secretKeyRef`/`envFrom.secretRef` chỉ tham chiếu (name/key) — DTO **không có chỗ** chứa giá trị Secret. → Q5.
8. **Inspector không bám selection** (↑↓ không đổi pod của tab inspector đã mở); mỗi pod 1 tab pinned. → Q7.

## Frozen interfaces

### Rust — `crates/k8x-kube/src/describe.rs` (mới; stub đã commit — đọc doc comment module)

Hằng số (test `frozen_constants`): `DESCRIBE_TIMEOUT = 10 s`, `TRUNCATION_MARKER = " …[truncated]"`, `LAST_APPLIED_ANNOTATION = "kubectl.kubernetes.io/last-applied-configuration"`, `MAX_LABELS = MAX_ANNOTATIONS = 64`, `MAX_CONDITIONS = 16`, `MAX_DESCRIBE_CONTAINERS = 64`, `MAX_ENV_PER_CONTAINER = 128`, `MAX_ENV_FROM_PER_CONTAINER = 32`, `MAX_PORTS_PER_CONTAINER = 32`, `MAX_RESOURCE_ENTRIES = 16`, byte cap `MAX_NAME_BYTES = 253`, `MAX_IMAGE_BYTES = 512`, `MAX_VALUE_BYTES = 1024`, `MAX_ENV_VALUE_BYTES = 256`, `MAX_MESSAGE_BYTES = 1024`, `MAX_QUANTITY_BYTES = 64`.

```rust
pub fn sanitize_text(s: &str, max_bytes: usize) -> String;
pub fn describe_of(pod: &Pod) -> PodDescribe;                     // pure
pub async fn describe_pod(conn: &ClusterConnection, namespace: &str, pod: &str, timeout: Duration)
    -> Result<PodDescribe, K8xError>;

// Wire (Serialize + specta::Type, camelCase):
pub struct PodDescribe { name, namespace, status: String, phase, node, pod_ip, host_ip: Option<String>,
    qos_class: Option<QosClass>, service_account, priority_class: Option<String>,
    controlled_by: Option<OwnerInfo>, created_at: Option<String>, labels, annotations: Vec<KeyValue>,
    last_applied_bytes: Option<u32>, conditions: Vec<ConditionInfo>, containers: Vec<ContainerDescribe>,
    truncated: bool }
pub enum QosClass { Guaranteed, Burstable, BestEffort }            // wire PascalCase (kube vocabulary)
pub struct OwnerInfo { kind, name }      pub struct KeyValue { key, value }
pub struct ConditionInfo { #[serde(rename="type")] type_, status, reason?, message?, last_transition? }
pub struct ContainerDescribe { name, kind: ContainerKind /* CS-15 */, image, ready: bool, restart_count: u32,
    state: ContainerStateInfo, last_state: Option<ContainerStateInfo>, oom_killed: bool,
    resources: ContainerResources, ports: Vec<PortInfo>, env: Vec<EnvVarInfo>, env_from: Vec<EnvFromInfo> }
pub struct ContainerStateInfo { state: ContainerPhase /* waiting|running|terminated|unknown */,
    reason?, message?, exit_code: Option<i32>, started_at?, finished_at? }
pub struct ContainerResources { requests, limits: Vec<ResourceQuantity { resource, value }> }  // raw Quantity
pub struct PortInfo { name?, container_port: i32, protocol? }
#[serde(tag = "source")] pub enum EnvSource { Value { value, redacted: bool }, SecretKeyRef { name, key },
    ConfigMapKeyRef { name, key }, FieldRef { path }, ResourceFieldRef { resource }, Unknown }
pub struct EnvVarInfo { name, from: EnvSource }
pub struct EnvFromInfo { kind: EnvFromKind /* secret|configMap */, name, prefix? }
```

Quy tắc (frozen, test `crates/k8x-kube/tests/describe.rs` + `crates/k8x-core/tests/wire_describe.rs`):
- `sanitize_text`: `\n`/`\r`/`\t` → space; mọi control khác (`char::is_control`) + U+061C, U+200E, U+200F, U+202A–202E, U+2066–2069 → U+FFFD; dài hơn `max_bytes` byte ⇒ giữ prefix nguyên ký tự ≤ `max_bytes` + `TRUNCATION_MARKER`. Tuyến tính.
- `describe_of`: mọi chuỗi ra ngoài đều qua `sanitize_text` với cap tương ứng (tên/khoá/reason/ts/IP/quantity cap nhỏ, value/message 1024, env value 256, image 512). Danh sách: labels/annotations **sort theo key**, giữ N đầu; containers thứ tự main → init → ephemeral; env/ports/envFrom giữ thứ tự spec; requests/limits sort theo tên resource. Chạm bất kỳ cap danh sách nào ⇒ `truncated = true`.
- **Secret (cứng):** `secretKeyRef` → `SecretKeyRef{name,key}`; `envFrom.secretRef` → `{kind: secret, name}`; literal `value` với tên nhạy cảm (`is_sensitive_key(name)`) → `Value{REDACTED, redacted: true}`; label/annotation với key nhạy cảm → value `REDACTED`; `LAST_APPLIED_ANNOTATION` **không bao giờ** trả về, chỉ `last_applied_bytes`; `command`/`args` không có trong DTO. Test marker `no_secret_marker_ever_serialized`.
- `status` = `pod_row(pod, now).status` (sanitized); `qos_class` chuỗi lạ → `None`; container không có status → `state: unknown`, `ready: false`, `restart_count: 0`; `oom_killed` = `state` hoặc `last_state` là `terminated` reason `OOMKilled`; `controlled_by` = ownerReference đầu tiên có `controller: true`; timestamps = Display của `jiff` (`2026-11-12T10:00:00Z`).
- `describe_pod`: validate ns (label) rồi pod (subdomain) **trước mọi request** → `K8xError::IpcValidation` message **bắt đầu** bằng `namespace`/`pod`; 1 request `GET /api/v1/namespaces/<ns>/pods/<pod>` bọc `tokio::time::timeout`; hết giờ → `K8s{Unknown, "timeout", hint}`; `SerdeError` → `K8s{Unknown, "invalid pod response", hint tĩnh}`; lỗi khác → `map_kube_error(&e, "get", "pods", Some(ns))`. Không log.

### Rust — `crates/k8x-app/src/inspect.rs` (mới; stub đã commit, bindings đã regen)

```rust
pub fn validate_describe_args(cluster_id: &str, namespace: &str, pod: &str) -> Result<(), IpcError>;  // pure
#[tauri::command] #[specta::specta]
pub async fn resource_describe_pod(state: tauri::State<'_, AppState>, cluster_id: String, namespace: String,
                                   pod: String) -> Result<PodDescribe, IpcError>;
```
- `validate_describe_args` (test `wire_describe.rs`): theo thứ tự — `clusterId` trống/khoảng trắng/> 253 ký tự → `Invalid` chứa `clusterId`; ns không phải DNS-1123 label (`""`, `"*"`, hoa, `/`, > 63) → `Invalid` chứa `namespace`; pod không phải DNS-1123 subdomain (> 253, `..`, `?`, hoa) → `Invalid` chứa `pod`. Echo input ≤ 64 ký tự, escape (`char::escape_default`).
- `resource_describe_pod`: validate → clone `Arc<ClusterConnection>` rồi **nhả lock** (`NotFound`, không auto-connect) → `describe_pod(.., DESCRIBE_TIMEOUT)` → `IpcError::from`. Không task/event/state ⇒ không cần hook dọn theo window (như `cluster_server_version`).
- Đã wire: `lib.rs` `collect_commands!` + `pub mod inspect` (commit `[red]`). Implementer chỉ viết thân 2 hàm.

### TypeScript — pure modules (stub đã commit — đọc header từng file)

- `ui/src/lib/table/rowKeys.ts`: `RowAction = "inspect"|"describe"|"logs"|"shell"|"yaml"|"portForward"`, `RowMove`, `ROW_ACTIONS`, `ROW_ACTION_LABELS`, `ROW_ACTION_KEYS`, `KeyLike`, `rowActionForKey`, `rowMoveForKey`, `notAvailableHint`. Ctrl/Meta/Alt ⇒ `null`; `g`, `/`, `r`, `Delete`, `Backspace` ⇒ `null`; `Shift+F` (`key === "F"` + Shift) ⇒ `portForward`; chữ thường chính xác, Shift làm chữ khác thành `null`.
- `ui/src/lib/table/selection.ts`: `rowKey({namespace,name}) = "ns/name"`, `moveSelection(keys, current, move, pageSize)`, `reconcileSelection(keys, prevKey, prevIndex)` (mất row ⇒ giữ **chỉ số** con trỏ, clamp — kiểu k9s).
- `ui/src/lib/inspect/inspect.ts`: `INSPECTOR_TARGET_PREFIX = "pod/"`, `inspectorTarget`, `podOfInspectorTarget`, `displayText` (`—` cho rỗng, còn lại `sanitizeLogText` CS-15), `quantityOf` (`—`, **không bao giờ `0`**), `stateText`, `envSourceText` (`secret <name>/<key>`, `configmap <name>/<key>`, `field <path>`, `resource <res>`), `qosText`.

### TypeScript — `ui/src/lib/api.ts` (stub đã commit)

`export type PodDescribe = PodDescribe_Serialize` (+ `ContainerDescribe`, `ContainerStateInfo`, `EnvSource`, `EnvVarInfo`, `KeyValue`, `QosClass`, `ResourceQuantity`); `describePod(clusterId, namespace, pod): Promise<PodDescribe>` — Tauri: `commands.resourceDescribePod`, `IpcError` reject nguyên dạng; mock: `MOCK_POD_DESCRIBE[pod]` (deep copy, `Object.hasOwn`) → describe tối thiểu từ `MOCK_PODS` → 404 (doc comment = frozen; test `api.describe.test.ts`).

### TypeScript — `ui/src/components/PodsTable.tsx` (prop additive; stub = chỉ type)

`rowActions?: PodRowActions` (`Partial<Record<RowAction, (pod: PodRow) => void>>`), `ROW_HINT_MS = 4000`. Hành vi: doc comment prop (frozen; test `PodsTable.select.test.tsx`). Tóm tắt: không prop ⇒ bảng y hệt CS-15; có prop ⇒ `pods-scroll` `tabIndex=0` + `aria-activedescendant`, row có `id` ổn định + `aria-selected`, keydown **chỉ khi target là grid** (Enter trên nút Logs không mở inspector), phím di chuyển `preventDefault` + `scrollToIndex`, phím action không có handler ⇒ `row-action-hint` (`role="status"`), phím không xử lý (`/`, `r`) **không** prevent ⇒ nổi lên `pods-view`; click row ⇒ chọn + focus grid.

### TypeScript — `ui/src/components/inspector/InspectorView.tsx` (stub đã commit; test `InspectorView.test.tsx`)

Props `{ activity: Activity; loadDescribe: LoadDescribe }` (implementer được thêm prop **optional** cho focus, vd `focusToken?: number`, nếu chọn cách đó cho `d`). Testid/label frozen — header file:

| Phần tử | Định danh | Hành vi |
|---|---|---|
| root | `inspector-view`, `role="region"`, `aria-label="Inspector · pod/<name>"`, `tabIndex=-1` | **luôn render từ lúc mount** (skeleton/lỗi/nội dung đều nằm bên trong) — App focus nó khi `d`, kể cả khi đang tải |
| skeleton | `inspector-skeleton` | chỉ lần tải đầu |
| lỗi | `inspector-error` + `inspector-retry` | k8s: reason + hint; khác: message; target không phải `pod/<x>` ⇒ "Unsupported inspector target", 0 call |
| refresh | `inspector-refresh` (disabled khi đang tải) | giữ snapshot cũ trong lúc tải |
| nguồn/thời điểm | `inspector-fetched` | `Fetched HH:MM:SS · source: kube API` (DECISIONS #30) |
| summary | `inspector-status`, `inspector-qos`, `inspector-node`, `inspector-pod-ip`, `inspector-controlled-by` (`Kind/name`), `inspector-service-account` | `—` khi thiếu |
| container | `inspector-container-<name>`; `inspector-oom-<name>` (chữ `OOMKilled`, chỉ khi `oomKilled`); `inspector-req-<name>-cpu|memory`, `inspector-lim-<name>-cpu|memory`; `inspector-env-<name>` (`<ul><li>`) | `stateText`, `Restarts N`, `Last: …`, `(init)`/`(ephemeral)`, envFrom `all keys of secret <name>` |
| khác | `inspector-conditions`, `inspector-labels` (`k=v`), `inspector-annotations` (`k=v`), `inspector-last-applied` (`last-applied-configuration omitted (N bytes)`), `inspector-truncated` | chỉ hiện khi có |

### App wiring — `ui/src/App.tsx` (test `App.inspector.test.tsx`; mọi test App cũ xanh **không sửa**)

1. `PodsTable` của view pods live nhận `rowActions = { inspect, describe, logs: openLogs }` (memo ổn định). **Không** có `shell`/`yaml`/`portForward` ⇒ hint.
2. `openInspector(pod)`: `open { kind: "inspector", clusterId: liveActivity?.clusterId ?? pinned?.id, namespace: pod.namespace, target: inspectorTarget(pod.name), zone: "right" }` (dedupe CS-18a ⇒ mở lại = focus tab cũ). `inspect` giữ DOM focus ở grid; `describe` = cùng open rồi focus `inspector-view` sau khi render.
3. `renderTabBody`: nhánh `inspector` đặt **sau** kiểm tra stale (inspector là data kind ⇒ đổi context window thì tab hiện `stale-tab`, không gọi lại describe). `logs` vẫn đứng trước (session kind). `<InspectorView key={activity.id} activity loadDescribe={describePod} />`.
4. `onViewKeyDown`: nới điều kiện target — chạy khi target là `pods-view` **hoặc** grid `pods-scroll` (giữ: không chạy khi gõ trong input/nút con).
5. Tab pods vẫn ở main và live (không đổi `liveId`, không resubscribe).

## Threat model (Zone B)

| Nguồn | Tin cậy | Rủi ro | Biện pháp |
|---|---|---|---|
| Arg IPC (`clusterId`, `namespace`, `pod`) từ webview | untrusted | path/query injection vào URL (kube-core không encode); đọc object khác pod | `validate_describe_args` + `describe_pod` validate DNS-1123 **trước** mọi request (test 0 request: `default/secrets?`, `../secrets`, `p?watch=1`); chỉ `GET` pod — không verb ghi, không đọc Secret |
| Pod object từ apiserver | untrusted, có thể độc | rò Secret qua env/annotation/last-applied/args; escape/bidi/markup vào DOM; object khổng lồ làm phình IPC/DOM | Secret chỉ tham chiếu (DTO không có field chứa giá trị); tên env/khoá nhạy cảm ⇒ `REDACTED`; drop last-applied + command/args; `sanitize_text` mọi chuỗi + cap byte + cap danh sách + `truncated`; UI `displayText` (sanitize lần 2) + text node, không `dangerouslySetInnerHTML` (eslint), test `<img onerror>` không thành element |
| Lỗi apiserver (`Status.message`) / body 200 lạ | untrusted | echo body/secret | `map_kube_error` (chỉ `reason` token); `SerdeError` → lỗi tĩnh; test marker 403/404/body hỏng |
| apiserver treo | — | command treo, UI chờ mãi | `tokio::time::timeout` 10 s; test hung server |
| Phím trên row | user | thao tác phá huỷ do gõ nhầm | không phím nào là mutate; `Delete`/`Ctrl+D`/`Ctrl+K`/`g` = không làm gì (test); destructive luôn qua dialog D5 (CS-12) |
| Log/tracing | — | rò tên/payload | không `tracing` tên pod/ns/payload trong `inspect.rs`/`describe.rs` |

Không secret/token qua IPC; không ghi kubeconfig (DECISIONS #29); không shell-out; không dependency; không capability (command thường, `core:default` đủ — như mọi command CS-05+).

## Điểm nóng merge với CS-06b (planner khác đang làm song song)

| File | CS-08a đụng | CS-06b có thể đụng | Cách giảm |
|---|---|---|---|
| `ui/src/components/PodsTable.tsx` | `<tr>` (id, `aria-selected`, onClick), container `pods-scroll` (tabIndex/keydown/activedescendant), 1 prop + hint | `<thead>`/cột (resize/ẩn — UXR-11), sort, `-L`/`-o wide` | selection keyed theo `namespace/name` (sort không phá); logic phím ở `lib/table/*` thuần; giữ diff PodsTable nhỏ |
| `ui/src/App.tsx` | `onViewKeyDown` (điều kiện target), block props `<PodsTable …>`, `renderTabBody` (nhánh inspector), callback `openInspector` | filter bar/sort/route params, có thể cùng `onViewKeyDown` và block props `<PodsTable>` | nhánh inspector + callback là code mới riêng; xung đột còn lại = vài dòng, resolve tay |
| `docs/vi/TASKS.md` | chỉ dòng CS-08 (dòng 19) | dòng CS-06b (dòng 17) | dòng khác nhau, gần nhau ⇒ git có thể báo conflict hunk — resolve giữ cả hai |
| `docs/vi/design/ipc-contract.md` / `ui-shell.md` | thêm §16 / §15 ở cuối file + 1 dòng bảng §6.3 | có thể thêm mục cuối file | cả hai append cuối ⇒ resolve giữ cả hai, đánh lại số mục |
| `ui/src/lib/api.ts`, `bindings.ts` | thêm `describePod` + type; regen bindings | nếu 06b thêm field additive vào `WatchPodsRequest` | regen lại bindings sau merge (`just gen-types`) |

## Test strategy (đã commit `[red]`)

- Rust (không cần cluster): `crates/k8x-kube/tests/describe.rs` (fixture JSON thuần + fake apiserver loopback `std::net`, bao timeout 10 s) + 1 test e2e gate `K8X_E2E` (`just it "-E 'binary(describe)'"`); `crates/k8x-core/tests/wire_describe.rs` (shape JSON + `validate_describe_args`).
- UI (vitest): `lib/table/{rowKeys,selection}.test.ts`, `lib/inspect/inspect.test.ts`, `lib/api.describe.test.ts`, `components/PodsTable.select.test.tsx`, `components/inspector/InspectorView.test.tsx`, `App.inspector.test.tsx`.
- `k8x-app` không có test target (tauri#14580) ⇒ thân command kiểm bằng review + EVD (thứ tự validate → NotFound → network).

## Evidence plan (04-evidence.md)

- **EVD-cs-08a-1** (ảnh): bảng pods có row được chọn (↑↓), inspector ở right sidebar của pod CrashLoop/OOMKilled: QoS, requests/limits (cpu limit `—`), badge OOMKilled, env với `secret <name>/<key>`, nhãn "Fetched … · source: kube API".
- **EVD-cs-08a-2** (video ngắn): ↑↓ → Enter (focus ở bảng) → `d` (focus vào inspector) → `l` (logs ở bottom) → `s`/`y`/`Shift+F` (hint) → `/` mở filter.
- **EVD-cs-08a-3** (log thật): `just check` + `just ui-check` + `BASE_REF=ai/cc/p1-integration just guard` + `just it "-E 'binary(describe)'"` trên kind.
- Mask: chỉ cluster kind/fixture; không dữ liệu thật môi trường khác.

## Câu hỏi mở cho architect (không chặn — mặc định = phương án đã freeze)

1. **Tách CS-08 → 08a/08b, cắt ở Events** (requests/limits/QoS/OOM vào 08a)? → **Mặc định: có** (lý do §Phạm vi).
2. **`resource_describe_pod` riêng pods** hay generic `resource_describe {gvr}` ngay? → **Mặc định: riêng pods**; generic = command mới ở CS-13a.
3. **`Enter` vs `d`:** cùng tab, khác focus (Enter giữ bảng, `d` vào inspector)? → **Mặc định: như vậy**. Phương án khác: `d` mở inspector ở **main** (kiểu k9s full-screen describe) — sẽ đổi zone mặc định, không chọn.
4. **Phím chưa có tính năng:** hint "not available yet" (4 s) hay no-op im lặng / ẩn khỏi cheat-sheet? → **Mặc định: hint** (D6 không ẩn âm thầm); CS-16 cheat-sheet chỉ liệt kê binding có handler.
5. **Literal env value:** hiện (parity kubectl, chỉ redact theo tên nhạy cảm) hay che hết mặc định với nút "show"? → **Mặc định: hiện + redact theo tên**; che-mặc-định là thay đổi UI additive nếu maintainer muốn.
6. **Bỏ command/args khỏi describe** (rủi ro credential) — chấp nhận lệch kubectl? → **Mặc định: bỏ**; CS-09 (YAML) phải tự quyết redact cho spec.
7. **Inspector bám selection** (↑↓ cập nhật tab inspector đang mở, kiểu "preview")? → **Mặc định: không ở 08a** (pinned per pod); xem lại sau CS-16.
8. **Describe snapshot + Refresh** hay watch pod (live)? → **Mặc định: snapshot**; live inspector khi có `resource_watch {gvr}` generic (CS-13a) hoặc 08b.
9. **Mất row đang chọn** (pod bị xoá/lọc): giữ chỉ số (k9s) hay bỏ chọn? → **Mặc định: giữ chỉ số** (clamp).
