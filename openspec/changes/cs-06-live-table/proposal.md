# CS-06 — Live pods table + filter `/` nói ngôn ngữ kubectl (lát 1/2)

## Why

Maintainer xác nhận việc làm nhiều nhất là **xem trạng thái pod + filter** (user-habits §2.1, UXR-4/29 — P0). CS-05 chỉ có bảng tĩnh + poll 30s. CS-06 biến bảng thành **live** (watch do Rust sở hữu, ADR-003) và thêm **filter bar `/`** hiểu cú pháp kubectl cốt lõi, an toàn với cluster lớn (UXR-10).

## Split (quyết định planner)

Toàn bộ UXR-29 quá lớn cho 1 lát dọc → tách:

- **CS-06 (change này):** watch → live table (add/update/delete, relist sau 410, reconnect hiển thị, stop khi unwatch/disconnect, buffer bounded), bảng virtualized, filter `/`: text tự do + regex `/…/` + `!` (local) · `-l`/`--selector` + `--field-selector` (server) · `-n`/`-A` (server, ngưỡng UXR-10 = 2000) · chip `server`/`local` · lỗi cú pháp dưới ô input (không xoá bảng) · lỗi selector từ apiserver đã làm sạch · density toggle (không persist) · freshness "Live · updated Xs ago" + Refresh/`r` (UXR-19).
- **CS-06b (ứng viên, spec viết just-in-time):** `--sort-by`, `-L`/`--show-labels`/`-o wide`, lọc cột (`restarts>3`, `age<10m`, `status:X`, `ready!=n/n`), dán nguyên lệnh `kubectl get …` (chỉ **parse text**, KHÔNG bao giờ thực thi/shell-out), autocomplete, "Copy as kubectl", view có tên, route params `?ns=&l=&fs=&sort=`, resize/ẩn cột (UXR-11), chọn tập con namespace (UXR-12).

## What Changes

- `k8x-kube`: module mới `pod_table` — `PodTableSync` (watcher event → row delta, marker resync), `DeltaCoalescer`, `size_gate` (UXR-10), `validate_selector`, `refine_selector_error`, `watch_pod_table`. `watch_pods` (CS-03) giữ nguyên.
- `k8x-core`: `SubscriptionRegistry<H>` thuần (id không tái dùng, cap per cluster, unwatch idempotent, dọn theo cluster).
- `k8x-app`: commands `resource_watch_pods` / `resource_unwatch`, event `watch-batch` (`WatchBatch`), `WatchStatus`, `WatchPodsRequest`, `WatchHandle`; `cluster_disconnect` dừng mọi watch của cluster đó. Không đổi `resource_list_pods`.
- `ui/`: `lib/filter/{parse,regex,apply}.ts` (thuần), `lib/liveStore.ts` (reducer), `api.watchPods` (+ mock mode), `FilterBar`, `PodsTable` virtualized + density + cột Namespace, App nối dây (bỏ poll 30s).
- Docs: `ipc-contract.md` §5.2/§6.3/§6.4/§7.1 cập nhật theo shape đã chốt; `TASKS.md` thêm CS-06b.

## Impact

- Zone **B** (k8x-core, k8x-kube, k8x-app/src, ui/package.json) + **C** (ui/src, docs). **Không** chạm Zone A: không capability mới (`core:default` đủ cho invoke + event `emit_to`/`listen`), không `tauri.conf.json`, không kubeconfig (DECISIONS #29 — chỉ đọc qua `ClusterConnection` đã có).
- Dependency mới: **duy nhất** npm `@tanstack/react-virtual` (ADR-007 đã chọn TanStack Virtual; ui-shell §5.3). Không crate mới.
- Superseded test: `ui/src/App.test.tsx` (CS-05) — planner thêm `watchPods` vào mock lỗi, assertion giữ nguyên (design.md §Superseded tests).
