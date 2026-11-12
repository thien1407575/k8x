# CS-13a-1 — Discovery + server-side Table API (backend + UI lib)

## Why

Tìm và mở resource **CRD** là pain point đã xác nhận (maintainer 2026-11-11; Freelens hiển thị CRD lag, khó tìm — research/user-habits §2.1, **UXR-26/27/28**, P0). TASKS.md tách CS-13a khỏi CS-13 và đặt **trước CS-16** (palette/tìm resource thống nhất cần danh sách kind từ discovery). Hiện k8x chỉ biết pods (CS-02..06): không có discovery, không có bảng cho kind khác. UXR-28 chốt cách làm: **aggregated discovery** (1–2 request), cache theo cluster, **không tải trước** object, bảng qua **server-side Table API** (apiserver tự áp printer columns, kể cả `additionalPrinterColumns` của CRD), `limit`/`continue`, ngân sách hiệu năng.

## Tách change (bắt buộc — một lượt implement của model tầm trung)

CS-13a quá lớn cho một lượt (Rust discovery + Table + IPC + lib UI + view + nối App + nav). Tách như CS-17 (bước A/B):

- **CS-13a-1 (change này):** discovery + Table API ở Rust (`k8x-kube`), 2 command IPC request/response, lib UI **thuần** (`lib/discovery/kinds.ts`, `lib/discovery/table.ts`), adapter `api.ts` + fixture mock. **Không** đụng `App.tsx`, `PodsTable.tsx`, shell, nav — tránh chồng lấn CS-06b-1 / CS-08a / CS-17 đang chạy song song.
- **CS-13a-2 (change sau, chưa plan):** `components/ResourceTable.tsx` (virtualized, cột server, `-o wide`, chip namespace, freshness + `r`, "Load more" > 2 000), activity kind `resources` (đã có trong enum — ui-shell §13 quyết định 1) nối vào `App.tsx` + lối vào tạm (nav/kind list) trước khi CS-16 có palette. Plan khi CS-08a/CS-06b-1 đã merge vào `ai/cc/p1-integration`.

## What Changes (CS-13a-1)

- `k8x-kube`: module mới `discovery` (aggregated discovery v2 qua GET đọc có trần, parse + validate tên, `DiscoveryCache` thuần theo cluster + connection) và `table` (validate request, plan theo discovery, GET Table có trần, parse cột/ô/identity hàng có trần + sanitize). Helper `fetch_capped` dùng chung (planner cung cấp — bằng chứng compile đặt header `Accept` không cần crate `http`).
- `k8x-app`: module mới `discovery` — 2 command `resource_discover(clusterId, refresh)`, `resource_list_table(request)`; `AppState.discovery` (cache). 2 dòng `collect_commands!` + `pub mod` trong `lib.rs`. **Không** sửa `commands.rs` (cache gắn `Weak<ClusterConnection>` ⇒ reconnect/disconnect tự thành miss).
- `ui/`: `lib/discovery/{kinds,table,fixtures}.ts`, `api.ts` thêm `discoverResources` / `listResourceTable` (khối append riêng, import riêng).
- Docs: `ipc-contract.md` §18, `ui-shell.md` §18, `TASKS.md` dòng CS-13a.

## Impact

- Zone **B** (`crates/k8x-kube/src/{discovery,table,lib}.rs`, `crates/k8x-app/src/{discovery,state,lib}.rs`) + **C** (`ui/src/lib/**`, docs). **Không** Zone A (không `client.rs`, auth, kubeconfig, capability, `tauri.conf.json`).
- **Không dependency mới** (Rust lẫn npm): `kube::core::Request`, `Client::request_stream`, `futures::AsyncReadExt`, `k8s_openapi::serde_json` đã có.
- Read-only: chỉ GET (discovery + list as Table). Không watch, không task nền.
- Test cũ giữ nguyên, phải xanh.
- Implementer: **OpenCode** (B + C, theo layer). Claude review + `security-reviewer` trước merge (Zone B: dữ liệu cluster untrusted mới vào IPC — discovery doc, printer columns, cell CRD).
