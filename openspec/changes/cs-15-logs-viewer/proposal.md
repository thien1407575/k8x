# CS-15 — UI logs viewer (activity `logs` trong shell CS-18a)

## Why

Logs là việc hằng ngày thứ 2 của maintainer sau trạng thái pod (TASKS.md "Thứ tự ưu tiên P1"; research/user-habits §2.1). UXR-6 (P0) yêu cầu logs là **activity bền** có follow + tự pause, search, wrap, timestamps, previous container, chọn container, since/tail và **luôn hiện "đang xem N dòng"** — không cắt âm thầm (F3: k9s#1228). CS-04 đã có `k8x logs` (CLI, callback đồng bộ); CS-18a đã có kind `logs` trong enum activity nhưng chưa có lối vào/thân tab. ipc-contract §7.2 bắt logs đi qua **Channel + credit**, chưa change nào hiện thực.

## What Changes

- `k8x-core`: `CreditWindow` (sổ sách credit/backpressure thuần) + `SubscriptionRegistry::with_prefix` / `count_where` (additive).
- `k8x-kube`: module mới `log_stream` — `stream_log_lines` (sink async `mpsc`, chunk 16 KiB, tách timestamp), `pod_containers` (danh sách container cho picker, lọc tên untrusted), `split_timestamp`, `check_log_request`. **Không đổi** `logs.rs` (CS-04) ngoài visibility `pub(crate)` của helper.
- `k8x-app`: module mới `logs` — 4 command `logs_start` (Channel), `logs_ack`, `logs_stop`, `resource_pod_containers`; pump batch + credit; dọn theo window (`stop_window_logs` ở reload/destroy) và theo cluster (`stop_cluster_logs` ở disconnect/reconnect-replace); `AppState.logs`.
- `ui/`: `lib/logs/{text,ring,search,sessions}.ts` (thuần), `api.startLogs/podContainers` (+ mock), `shellStore` action `setSession`, `PodsTable` prop `onOpenLogs` (nút "Logs" cuối hàng), `components/logs/LogsView.tsx`, `App.tsx` nối dây (mở tab logs ở bottom, confirm "Stop and close" khi đóng tab có stream sống).
- Docs: `ipc-contract.md` (§6.3/§7.2/§11.7 + §15), `ui-shell.md` (§14 cập nhật CS-15), `TASKS.md`.

## Impact

- Zone **B** (`crates/k8x-core`, `crates/k8x-kube`, `crates/k8x-app/src`) + **C** (`ui/**`, docs). **Không** chạm Zone A: không capability (Tauri miễn ACL cho `plugin:__TAURI_CHANNEL__|fetch` — đã kiểm `tauri-2.12.5/src/webview/mod.rs`), không kubeconfig/auth, không `tauri.conf.json`.
- **Không dependency mới** (Rust lẫn npm): `tokio` mpsc/Notify, `@tanstack/react-virtual`, `Channel` của `@tauri-apps/api/core` đều đã có.
- Test cũ giữ nguyên, phải xanh (Rust 172, UI 202).
- Implementer: **OpenCode** (Zone B+C) theo layer; Claude review + `security-reviewer` trước merge (Zone B: IPC stream mới, dữ liệu cluster untrusted lên DOM).
