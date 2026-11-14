# CS-10a — Terminal shell cục bộ, pin context của window (lát 1 của CS-10)

## Why

CS-10 (TASKS.md) = exec terminal. Maintainer chốt **giữ pin context trong terminal** (DECISIONS #35) bằng overlay kubeconfig **không chứa credential**, và `docs/vi/design/terminal-context-pin.md` (Zone A) liệt kê 10 MUST phải thành frozen interface + acceptance test. Lát đầu tiên nhỏ nhất có giá trị: mở 1 shell cục bộ ở bottom zone, `kubectl`/`helm`/`k9s` trong shell nhìn thấy đúng context mà window đang pin, mà k8x không bao giờ ghi file kubeconfig của user (#29).

## Tách CS-10

| Change | Phạm vi | Trạng thái |
|---|---|---|
| **cs-10a-local-shell** (change này) | Overlay kubeconfig (Zone A) + `KUBECONFIG` builder + sweep + reader; crate mới `k8x-term` (pty `portable-pty`, `SessionManager`, pin monitor); IPC 5 command `terminal_open` (Channel) / `terminal_write` / `terminal_resize` / `terminal_ack` (credit) / `terminal_close`; bottom-zone activity `terminal` (xterm.js); command registry `workbench.toggleTerminal` (+ `workbench.focusMain`) | 🔴 [red] |
| **cs-10b-pod-exec** | `kubectl exec`-style vào pod/container (row key `s`), WebSocket exec qua kube-rs, chọn container, shell fallback | 📝 proposal-only |
| sau (chưa đặt id) | grid alacritty, OSC 133 / prompt marks, detector + chip, sensitive-output redaction (`k8x-term/src/sensitive/*`, Zone A) | ⏳ |
| CS-07 | persist session/layout terminal | ⏳ |

## What Changes

- `crates/k8x-kube/src/kubeconfig/overlay.rs` (**Zone A**, mới): struct `OverlayKubeconfig` (không có field clusters/users), `build_overlay` (copy nguyên văn cluster/user/extensions từ context cùng tên, chỉ namespace được khác), validate tên context/namespace, `OverlayStore` (thư mục per-user/per-instance, lock sống, `create_new` + 0600, ACL kế thừa trên Windows, sweep instance chết), `kubeconfig_env_value` (builder `KUBECONFIG`), `read_overlay_pin` (đọc lại có trần kích thước, chỉ `current-context` + namespace).
- `crates/k8x-term` (**Zone B**, crate mới): `PtySpawnSpec`, `SessionManager` (spawn qua `portable-pty`, env chỉ đặt trên `CommandBuilder`), `PinStatus` + `classify_pin` (phát hiện mất pin, best-effort), xoá overlay chỉ sau khi cây process pty đã thoát.
- `crates/k8x-app/src/terminal.rs` (**Zone B**): 5 command `terminal_open` (Channel), `terminal_write`, `terminal_resize`, `terminal_ack`, `terminal_close`. `TerminalOpenRequest` mang đúng `contextName`, `namespace`, `cols`, `rows` (không program/argv/env/cwd/cluster/kubeconfig); backend validate tên context + namespace DNS-1123 + kích thước, và context phải có trong kubeconfig đã merge (đọc ở Rust) — shell luôn do Rust chọn (`default_shell()`). Session gắn với `window.label()` (window khác ⇒ `notFound`).
- `ui/` (**Zone C**): activity kind `terminal` ở bottom zone, `components/terminal/TerminalView.tsx` (`@xterm/xterm`), `lib/terminal/*` (thuần), focus/keybinding theo CS-16a, banner "pin lost / not applied" + ghi chú best-effort.
- Dependency mới (stack đã khoá, ADR 007): `portable-pty` (Rust), `@xterm/xterm` (+ `@xterm/addon-fit`) (UI).
- Docs: `ui-shell.md`, `ipc-contract.md`, `TASKS.md`.

## Impact

- Zone **A** (overlay module) → Claude/implementer Sonnet trên branch này + `security-reviewer` bắt buộc trước merge (DECISIONS #35).
- Zone **B/C** → có thể giao OpenCode trên branch `ai/oc/cs-10a-*` xếp chồng lên branch này, sau khi phần Zone A xanh.
- Không đổi hành vi CS-01..CS-18; test cũ phải xanh.
- Pin chỉ là **best-effort** — UI/doc không bao giờ nói terminal "cô lập" kubeconfig.
