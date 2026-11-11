# CS-18a — Shell foundation: activity/tab/history + server version trên banner

## Why

ui-shell §13.3 chốt phương án (a): cần một change **shell** trước CS-08/10/15 để mọi view sau này là *activity* có `clusterId` + `namespace` pin cứng (UXR-1, P0 — chống "mixed tabs" Lens#8101/kubectx#12), quay lại được bằng history back/forward + Close all (UXR-14, P0), và đặt được vào zone main/bottom/right qua Move-to. Hiện `App.tsx` chỉ có 1 view pods cố định: đổi context là thay luôn nội dung, không có tab, không có lịch sử. Banner còn thiếu đoạn **server version** (ui-shell §4.1 bắt buộc; dời từ CS-05/06).

## Split (quyết định planner)

Hàng CS-18 trong `docs/vi/TASKS.md` gộp 2 phần khác zone → tách:

- **CS-18a (change này, Zone B+C, OpenCode):** activity model + shell store (tab strip main/bottom/right, Move-to, Pin, Close/Close all, history back/forward, nhãn context/stale per tab, ẩn/hiện zone, snapshot layout phía UI — **không persist**) + nối dây `App.tsx` + đoạn **server version** trên banner (command mới `cluster_server_version`, `/version` qua client có sẵn, timeout, sanitize).
- **CS-18b `cs-18b-auth-wait` (Zone A, Claude):** sub-state `auth-wait` của `Connecting` (UXR-20): chờ login trình duyệt/MFA của exec credential plugin + Cancel + timeout. Chạm đường xử lý exec plugin trong `ClusterConnection::connect` → Zone A theo chính sách (`client.rs`: "must NOT grow custom auth code (Zone A)"), code đặt dưới `crates/k8x-kube/src/auth/` để zone-guard thực thi. Chỉ có `proposal.md` ở branch này; spec đầy đủ + test đỏ do Claude viết trên `ai/cc/cs-18b-auth-wait` sau khi CS-18a merge (cùng sửa banner + `commands.rs`).

## What Changes

- `k8x-kube`: module mới `version` — `ServerVersion` (wire, 1 field `gitVersion`), `sanitize_version`, `server_version(conn, timeout)`, `VERSION_TIMEOUT = 10 s`, `MAX_VERSION_LEN = 64`.
- `k8x-app`: command mới `cluster_server_version(clusterId) -> ServerVersion` (validate tại biên, `notFound` không auto-connect, nhả lock trước network). Không đổi `cluster_connect` / `ClusterDto` (frozen CS-05).
- `ui/`: `lib/shell/{activity,shellStore,layout}.ts` (thuần), `components/shell/TabStrip.tsx`, `api.serverVersion` (+ mock), `App.tsx` nối dây (zones, tab body live/stale/paused, phím `Alt+←/→`, `Ctrl+J`, `Ctrl+Shift+Y`, banner version).
- Docs: `ipc-contract.md` (§5.2/§6.3 + mục cập nhật CS-18a), `ui-shell.md` §4.2 (ghi chú lệch có chủ đích về `/version`), `TASKS.md` (tách CS-18a/CS-18b).

## Impact

- Zone **B** (`crates/k8x-kube`, `crates/k8x-app/src`) + **C** (`ui/src/**`, docs). **Không** chạm Zone A: không kubeconfig/auth, không capability, không `tauri.conf.json`, không `k8x-config` (persist `layout.json` = CS-07, Zone A, Claude).
- **Không dependency mới** (Rust lẫn npm).
- Không superseded test: `App.test.tsx` / `App.live.test.tsx` giữ nguyên, phải xanh.
