# CS-11 — Port-forward + badge trên statusbar

## Why

Port-forward là thao tác hằng ngày thứ hai sau exec (PLAN §P1: "exec terminal, port-forward"). Hiện `Shift+F` trên dòng pod chỉ báo "Port forward (Shift+F) is not available yet" (CS-08a). User phải mở terminal gõ `kubectl port-forward` — mất ngữ cảnh window/cluster và dễ nhầm context (UXR-1/2, DECISIONS #29/#34).

## What Changes

- `k8x-kube` (Zone B): port-forward native qua kube-rs `Api::<Pod>::portforward` (feature `ws` đã bật, DECISIONS #37) trên connection của window (`state.connections[clusterId]`) — không bao giờ current-context, không bao giờ gọi `kubectl`. Listener cục bộ **chỉ `127.0.0.1`**; local port do user chọn (≥ 1024) hoặc 0 (OS chọn). Mỗi TCP connection = 1 WebSocket; trần forward/window, forward/process, connection/forward, connection/process; idle timeout; đếm byte; preflight (GET pod có trần + SelfSubjectAccessReview `create pods/portforward`, fail-open).
- `k8x-app` (Zone B): `port_forward_start` / `port_forward_stop` / `port_forward_list` + Channel sự kiện `ended` theo từng forward; kiểm tra window sở hữu ở mọi lệnh; dọn khi đóng/reload window, disconnect / reconnect-replace cluster, pod bị xoá (handshake 404 ⇒ forward kết thúc `podNotFound`).
- `ui/` (Zone C): lệnh `resource.portForward` (`Shift+F`, `mutating: true`, `agentAllowed: false`), dialog (chọn port khai báo của container + nhập tay, local port), badge trên statusbar đếm forward đang chạy, danh sách forward (copy `127.0.0.1:<port>`, Stop).
- Tách 2 lát như CS-10b: **11-1** backend + IPC (Zone B), **11-2** UI (Zone C, sau design gate #28).

## Impact

Zone B + C, không có Zone A trong code (03-security.md cần thêm 1 dòng "known uncapped" cho handshake — spec owner, Zone A, lúc merge). Không thêm dependency (chỉ bật feature `net`/`rt`/`io-util` của `tokio` đã có trong lockfile cho `k8x-kube`). DECISIONS #35 ghi "CS-11 dùng tham số `--context`/`--namespace`" (giả định kubectl) — design §2 D1 đề xuất sửa câu đó thành "native kube-rs trên connection của window" (maintainer duyệt, cập nhật `docs/agent/` cùng PR). Phụ thuộc CS-10 (đã merge).
