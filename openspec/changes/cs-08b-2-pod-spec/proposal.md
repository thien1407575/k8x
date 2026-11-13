# CS-08b-2 — Inspector pod: volumes / mounts / probes / scheduling + copy-name (`resource_describe_pod_spec`)

## Why

Sau CS-08a (describe: trạng thái, requests/limits/QoS/OOMKilled, env) và CS-08b-1 (Events), Inspector pod vẫn thiếu phần thứ ba người dùng tìm trong `kubectl describe pod`: **Volumes** (pod gắn Secret/ConfigMap/PVC/hostPath nào), **Mounts** theo container, **Liveness/Readiness/Startup** (vì sao pod bị restart / không Ready — CrashLoop do probe sai port/path), **Tolerations / Node-Selectors / affinity** (vì sao pod Pending / chạy trên node đó). Cùng với nút **copy-name** (UXR-16). TASKS.md dòng CS-08 đã tách phần này thành CS-08b-2; design 08b-1 §Phạm vi đã chốt trước hình dạng (DTO + command **riêng**) và quy tắc bảo mật.

**Vì sao command riêng, không mở rộng `resource_describe_pod`:** `PodDescribe` (CS-08a) bị pin toàn phần bởi acceptance test READ-ONLY (struct literal + `assert_eq!` toàn JSON trong `wire_describe.rs`; `MOCK_POD_DESCRIBE` + `api.describe.test.ts` dùng `toEqual`) — thêm field = sửa test frozen (design 08b-1 Q9, mặc định (a)).

## What Changes

- `k8x-kube`: module mới `pod_spec` — `pod_spec_of(&[u8]) -> Result<PodSpecDescribe, K8xError>` (thuần: decode **hẹp, có trần** + rút gọn + sanitize + cap), `describe_pod_spec` (1 `GET /api/v1/namespaces/<ns>/pods/<pod>` qua đường đọc có trần CS-H1c `discovery::fetch_capped` — **không** `Api::get`; body ≤ 4 MiB; 1 timeout 10 s bao gửi + đọc body; validate DNS-1123 trước mọi request; lỗi tĩnh). Wire DTO mới: `PodSpecDescribe`, `VolumeInfo`, `VolumeSourceInfo`, `ProjectedSourceInfo`, `ContainerSpecInfo`, `VolumeMountInfo`, `ProbeInfo`, `ProbeHandler`, `TolerationInfo`, `AffinitySummary` (dùng lại `describe::KeyValue`, `log_stream::ContainerKind`).
- `k8x-app`: thêm vào `inspect.rs` — command `resource_describe_pod_spec(clusterId, namespace, pod) -> PodSpecDescribe` (dùng lại `validate_describe_args` của 08a — không validator mới). Request/response, không task/event/state. Đã wire `collect_commands!` + regen `bindings.ts`.
- `ui/`: `lib/inspect/podSpec.ts` (helper thuần), `lib/inspect/podSpec.fixtures.ts` (fixture mock — planner đã commit), `api.describePodSpec` (+ type), `components/inspector/InspectorPodSpec.tsx` (mục "Pod spec"), `InspectorView.tsx` prop optional `loadPodSpec` (mặc định `describePodSpec`) + `copyName` (mặc định `copyText`) + nút `inspector-copy-name` ⇒ **không sửa `App.tsx`**.
- Docs: `ipc-contract.md` §24, `ui-shell.md` §23, `TASKS.md` (chỉ dòng CS-08).

## Impact

- Zone **B** (`crates/k8x-kube/src/pod_spec.rs`, `crates/k8x-app/src/inspect.rs`, 1 dòng `pub mod` ở `k8x-kube/src/lib.rs`, 1 dòng `collect_commands!` ở `k8x-app/src/lib.rs`) + **C** (`ui/**`, docs). **Không** chạm Zone A (không `client.rs`, không `*redact*`, không capability — app command không cần permission, xem design §Sự thật đã kiểm 6).
- **Không dependency mới.** Không sửa `describe.rs` / `events.rs` / `discovery.rs` (chỉ **gọi** `fetch_capped` `pub(crate)` sẵn có, `sanitize_text`, `sanitize_event_text`).
- Test cũ giữ nguyên, phải xanh (Rust workspace, UI 961 trên base `26c8a77`).
- Implementer: **OpenCode** (Zone B+C) theo layer; Claude review + `security-reviewer` trước merge (Zone B: IPC mới đọc pod object untrusted có chứa vị trí secret — probe exec/headers, csi attributes, flexVolume options).
