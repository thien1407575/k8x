# CS-17 — Pod resource usage qua metrics-server (UXR-30, DECISIONS #30)

## Why

Kiểm tra trạng thái pod là việc hằng ngày số 1 của maintainer; Freelens trộn kube API + Prometheus trong cùng con số nên không rõ ràng (DECISIONS #30). UXR-30 (P0) yêu cầu: usage hiện tại theo container + tổng pod **cạnh** request/limit, `% of request` và `% of limit` tách riêng, mỗi con số có **nhãn nguồn + thời điểm mẫu**, memory = working set, không đếm trùng (init không cộng, sidecar native tính + gắn nhãn), thiếu dữ liệu → **"—" + lý do + cách khắc phục, không bao giờ `0`**. DECISIONS #30 kéo metrics-server lên **P1 (CS-17)**; Prometheus (lịch sử/throttling) giữ **P2**.

CS-17 phụ thuộc CS-08a (inspector + `PodDescribe`) và CS-06b-1 (cột/sort bảng) — cả hai đang làm song song, **chưa** có trên base. Vì vậy change chia 2 bước: (A) backend + helper UI thuần + adapter làm ngay trên base hiện tại; (B) nối vào `InspectorView` + cột CPU/MEM tuỳ chọn trong `PodsTable` **sau khi CS-08a merge** (tasks.md §Bước B).

## What Changes

**Bước A (change này, làm ngay):**
- `k8x-kube`: module mới `metrics` — client `metrics.k8s.io/v1beta1` read-only (GET 1 `PodMetrics`, LIST theo namespace/all-ns), body **có trần byte** (đọc qua `request_stream` + `take`, không dùng `Api::get`/`Client::request` vì kube log body khi decode lỗi), parser Quantity số nguyên (millicores/bytes, làm tròn lên, chống tràn), `percent_of`, parser window Go duration, phân loại lỗi → `UnavailableReason`, join spec ↔ sample thuần (`pod_usage_of`), `pod_usage` (GET pod + GET metrics song song), `pod_usage_list`.
- `k8x-app`: module mới `metrics` — 2 command request/response `resource_pod_usage`, `resource_pod_usage_list` (+ validate thuần). Không task, không event, không state ⇒ không hook dọn.
- `ui/`: `lib/metrics/usage.ts` (format CPU/MEM/%/lý do/nhãn mẫu, `usageCell`, `RefreshGate` sàn 15 s, không chồng request), `lib/metrics/fixtures.ts` (mock), `api.podUsage/podUsageList`.
- Docs: `ipc-contract.md` (§5.2, §6.3, §17 mới), `ui-shell.md` (§16 mới), `TASKS.md` (dòng CS-17).

**Bước B (sau CS-08a merge — cùng change, commit riêng, xem tasks.md):** khối "Usage" trong `InspectorView` (bảng container usage | request | limit | %req | %lim + dòng tổng, nhãn nguồn/thời điểm, Refresh), cột CPU/MEM tuỳ chọn trong `PodsTable` (header ghi nguồn, tooltip), nối `App.tsx`; acceptance test UI của bước B viết **sau** khi CS-08a có trên base (planner bổ sung, không phải implementer).

## Impact

- Zone **B** (`crates/k8x-kube/src/metrics.rs`, `crates/k8x-app/src/{metrics,lib}.rs`) + **C** (`ui/**`, docs). **Không** Zone A: không capability (command thường, cùng ACL như `cluster_server_version`), không đụng `client.rs`/auth/kubeconfig.
- **Không dependency mới**, không đổi `Cargo.toml`/`Cargo.lock`: JSON qua `k8s_openapi::serde_json` (re-export), stream qua `futures` có sẵn.
- Test cũ giữ nguyên, phải xanh (Rust 211, UI 287).
- Implementer: **OpenCode** (Zone B+C); Claude review + `security-reviewer` trước merge (Zone B: dữ liệu cluster untrusted, endpoint mới).
