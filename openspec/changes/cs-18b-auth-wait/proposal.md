# CS-18b — Connecting sub-state `auth-wait` (exec plugin / MFA) + Cancel + timeout

> **Trạng thái:** design.md + tasks.md + spec delta + test đỏ đã có trên `ai/cc/cs-18b-auth-wait` (Claude planner, 2026-11-12). Ghi chú gốc: proposal (planner, tách từ CS-18 — xem `cs-18a-shell-foundation/proposal.md` §Split). **Zone A → Claude làm** (không phải OpenCode). `design.md` / `tasks.md` / test đỏ + stub viết trên branch **`ai/cc/cs-18b-auth-wait`** sau khi CS-18a merge (cùng sửa banner trong `App.tsx` và `commands.rs`). Không có code/test của CS-18b trên branch `ai/oc/*`.

## Why

UXR-20 (P1, F9 — Lens#208, Headlamp#358): khi context dùng exec credential plugin (kubelogin/OIDC, `aws eks get-token` + SSO, `gke-gcloud-auth-plugin`, MFA), connect có thể chờ user đăng nhập trên trình duyệt. Hiện banner chỉ hiện `Connecting <ctx>…` vô thời hạn, không có Cancel, không timeout (ui-shell §4.2 yêu cầu sub-state `auth-wait` + Cancel + timeout → `Disconnected` reason `auth`).

## Sự thật kỹ thuật (planner đã kiểm trên kube-client 5.0.0 — Claude xác nhận lại khi viết design)

1. **Exec plugin chạy đồng bộ ngay trong `kube::Client::try_from(config)`**: `ConfigExt::auth_layer` → `Auth::try_from(&auth_info)` → `auth_exec` → `std::process::Command::output()` (`kube-client-5.0.0/src/client/config_ext.rs` ~L352, `src/client/auth/mod.rs` ~L565–631). `ClusterConnection::connect` (`crates/k8x-kube/src/client.rs`) gọi nó trực tiếp trong async fn ⇒ **login trình duyệt đang chặn một worker tokio**, và `cluster_connect` **không có timeout**. Với exec trả client cert, `identity_pem` gọi `Auth::try_from` thêm lần nữa (exec có thể chạy 2 lần).
2. **Cancel chỉ có thể là "bỏ cuộc"**: `Command::output()` không trả handle tiến trình con → không kill được plugin từ ngoài. Cancel = ngừng chờ, bỏ kết quả, **không bao giờ** đưa connection vào `AppState`; tiến trình plugin sống tới khi tự thoát (timeout riêng của plugin, vd kubelogin). Cần **chặn tài nguyên**: tối đa 1 connect đang chờ / context + trần toàn cục số lần chờ bị bỏ (thread `spawn_blocking` treo).
3. **Refresh token về sau cũng có thể bật login lại**: `RefreshableToken::Exec::to_header` chạy exec trong `spawn_blocking` khi token sắp hết hạn → `/version` (CS-18a, timeout 10 s), list (30 s), watch đều có thể kẹt vào login. Cần quyết định hiển thị `auth-wait` cho cả trường hợp này hay chỉ lúc connect.
4. **Windows GUI không có console**: chế độ interactive kế thừa stdin/stderr — plugin hỏi mật khẩu qua stdin sẽ treo tới timeout trong app GUI; plugin mở trình duyệt thì chạy. `KUBE_RS_UNSTABLE_CREATE_NO_WINDOW` (kube#1901) ảnh hưởng cửa sổ console nháy lên. Cần thông điệp lỗi rõ cho plugin cần stdin.
5. **Tín hiệu "context dùng exec"** không thể là field mới của `ContextInfo` (`crates/k8x-core/tests/wire.rs` chốt đúng tập key) → cần tín hiệu riêng: event per-window (vd `cluster-connect-progress { context, phase }`) hoặc command.
6. **Window reload/đóng giữa lúc chờ**: connect đang chờ phải bị huỷ theo label window (mẫu `stop_window_watches` của CS-06) để không chèn connection "mồ côi".

## What Changes (phác thảo — chốt ở design.md của CS-18b)

- `crates/k8x-kube/src/auth/` (**Zone A**, mới): phát hiện context dùng exec (đọc `Kubeconfig` đã load, **không ghi** — DECISIONS #29), chạy dựng client trong `spawn_blocking` có timeout (mặc định đề xuất 120 s; setting ở CS-07), phase callback (`readingConfig` → `awaitingCredentials` → `ready`), thông điệp lỗi không lộ argv/env của plugin (có thể chứa token).
- `crates/k8x-kube/src/client.rs` (Zone A theo chính sách): `connect` dùng đường trên; chữ ký cũ giữ cho CLI.
- `crates/k8x-app` (B): `cluster_connect` nhận `WebviewWindow` (inject, TS binding không đổi), phát event progress tới window gọi; command mới `cluster_connect_cancel { context }`; state `pending_connects` có cap; dọn theo window label; `IpcError` thêm variant **`cancelled`** (additive, UI có nhánh default).
- `ui/` (C): banner `Waiting for browser login… (exec plugin/MFA)` sau grace ~800 ms + nút **Cancel** + đếm ngược; Cancel → `No cluster` (không phải `Disconnected`); timeout → `Disconnected` reason `auth` + hành động Retry.
- Cân nhắc gộp `/version` vào connect làm probe reachability (ui-shell §4.2 gốc) — CS-18a cố ý chưa làm (design.md CS-18a §Lệch có chủ đích #1).

## Impact

- **Zone A** (auth/exec) + B (`k8x-app/src`) + C (`ui/`). Implementer: **Claude**; bắt buộc `security-reviewer` trước khi đề xuất merge.
- Không đọc `~/.kube` trong test (fixture + `ClusterConnection::from_client`/fake exec script trong thư mục tạm của test).
- Không dependency mới (dự kiến: `tokio::task::spawn_blocking` + `tokio::time::timeout` có sẵn).
