# CS-08b-1 — Inspector pod: mục Events (`resource_events`)

## Why

Sau CS-08a, Inspector pod trả lời "pod đang thế nào" (describe, requests/limits/QoS/OOMKilled) nhưng chưa trả lời "**vì sao**" — thứ người dùng tìm đầu tiên trong `kubectl describe pod` là bảng **Events** (BackOff, FailedScheduling, FailedMount, Unhealthy, OOMKilling…). ui-shell §5.2 đặt activity `inspector` = "Describe + Events"; TASKS.md dòng CS-08 tách phần còn lại sang CS-08b; ipc-contract §6.3 dự kiến `resource_events`.

**Tách CS-08b** (một lần chạy worker tầm trung không đủ cho cả events + volumes/mounts/probes/tolerations): **CS-08b-1** (change này) = `resource_events` + mục Events trong Inspector pod; **CS-08b-2** (task-planner sau, just-in-time) = phần describe còn lại (volumes/volumeMounts/probes/tolerations/nodeSelector/copy-name UXR-16). Lý do + ranh giới + quy tắc bảo mật đã chốt trước cho 08b-2: design.md §"Phạm vi".

## What Changes

- `k8x-kube`: module mới `events` — `events_of(&List<Event>, ns, pod, now) -> ResourceEvents` (thuần: lọc `involvedObject`, sanitize + mask URL userinfo + bỏ zero-width, cap, sort mới nhất trước), `pod_events` (1 `GET …/events?fieldSelector=…&limit=500` qua `request_stream` + đọc body có trần 2 MiB + timeout 10 s bao cả gửi lẫn đọc body; validate DNS-1123 trước mọi request; lỗi tĩnh), `sanitize_event_text`. `describe.rs`: **chỉ** đổi `mask_url_userinfo` sang `pub(crate)` (planner đã làm ở `[red]`).
- `k8x-app`: thêm vào `inspect.rs` — command `resource_events(clusterId, namespace, kind, name) -> ResourceEvents` (CS-08b-1 chỉ nhận `kind = "Pod"`) + `validate_events_args` (thuần). Request/response, không task/event/state.
- `ui/`: `lib/inspect/events.ts` (helper thuần), `lib/inspect/events.fixtures.ts` (fixture mock — planner đã commit), `api.podEvents` (+ type), `components/inspector/InspectorEvents.tsx` (mục Events), `InspectorView.tsx` prop optional `loadEvents` (mặc định `podEvents` ⇒ **không sửa `App.tsx`**).
- Docs: `ipc-contract.md` §19, `ui-shell.md` §19, `TASKS.md` (chỉ dòng CS-08).

## Impact

- Zone **B** (`crates/k8x-kube/src/events.rs`, `crates/k8x-app/src/inspect.rs`, 1 dòng visibility ở `describe.rs`) + **C** (`ui/**`, docs). **Không** chạm Zone A (không `client.rs`, không `*redact*`, không capability, không kubeconfig/auth).
- **Không dependency mới** (JSON qua `k8s_openapi::serde_json`, đọc stream qua `futures` sẵn có).
- Test cũ giữ nguyên, phải xanh (Rust 244, UI 429 trên base `f7bf9e1`).
- Implementer: **OpenCode** (Zone B+C) theo layer; Claude review + `security-reviewer` trước merge (Zone B: IPC mới đọc list object cluster untrusted, đường đọc body có trần).
