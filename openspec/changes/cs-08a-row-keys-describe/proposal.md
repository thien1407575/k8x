# CS-08a — Chọn row + phím chữ trên row + Inspector (describe pod: requests/limits/QoS/OOM)

## Why

Kiểm tra trạng thái pod là việc hằng ngày số 1 của maintainer (TASKS.md "Thứ tự ưu tiên P1" mục 3; research/user-habits §2.1). UXR-5 (P0) yêu cầu phím 1 chữ trên dòng đang chọn (`Enter/d/l/s/y/Shift+F`, ↑↓ chọn dòng) — dời từ CS-05/06 sang CS-08. DECISIONS #30 đặt **requests/limits/QoS/OOMKilled (kube API)** vào CS-08, có nhãn nguồn + thời điểm, thiếu dữ liệu hiện "—" (UXR-30). Hiện bảng pods (CS-06) chưa có selection, kind `inspector` (CS-18a) chưa có lối vào/thân tab, và CS-15 chỉ có nút "Logs" — phím `l` chưa có.

**Tách CS-08** (một lần chạy worker ~3 h không đủ cho cả selection + 6 phím + inspector + describe + events): **CS-08a** (change này) = selection + phím + inspector pod + describe (gồm requests/limits/QoS/OOM — cùng 1 `GET pod`, gần như không thêm logic); **CS-08b** (sau) = `resource_events` + mục Events trong inspector + phần describe còn lại (volumes/mounts/probes…). Lý do và ranh giới: design.md §"Phạm vi".

## What Changes

- `k8x-kube`: module mới `describe` — `describe_of(&Pod) -> PodDescribe` (thuần, bounded, sanitized; Secret chỉ là **tham chiếu**), `describe_pod` (`GET pod` có timeout 10 s, validate DNS-1123 trước mọi request, lỗi qua `map_kube_error`, body không bao giờ lọt), `sanitize_text`.
- `k8x-app`: module mới `inspect` — command `resource_describe_pod(clusterId, namespace, pod) -> PodDescribe` + `validate_describe_args` (thuần). Request/response, không task/event/state.
- `ui/`: `lib/table/{rowKeys,selection}.ts` (thuần), `lib/inspect/inspect.ts` (thuần), `api.describePod` (+ mock `MOCK_POD_DESCRIBE`), `PodsTable` prop `rowActions` (selection + phím, hint "not available yet" cho `s`/`y`/`Shift+F`), `components/inspector/InspectorView.tsx`, `App.tsx` nối dây (Enter/`d` → tab `inspector` ở right zone; `l` → `openLogs` CS-15; `/`/`r` vẫn chạy khi grid focus).
- Docs: `ipc-contract.md` (§6.3 + §16), `ui-shell.md` (§16), `TASKS.md` (chỉ dòng CS-08).

## Impact

- Zone **B** (`crates/k8x-kube/src/describe.rs`, `crates/k8x-app/src/inspect.rs`) + **C** (`ui/**`, docs). **Không** chạm Zone A: chỉ **gọi** `k8x_core::redact::{is_sensitive_key, REDACTED}` (không sửa), không capability, không kubeconfig/auth, không `client.rs`.
- **Không dependency mới** (Rust lẫn npm).
- Test cũ giữ nguyên, phải xanh (Rust 211, UI 287).
- Implementer: **OpenCode** (Zone B+C) theo layer; Claude review + `security-reviewer` trước merge (Zone B: IPC mới đọc object cluster untrusted, quy tắc Secret).
