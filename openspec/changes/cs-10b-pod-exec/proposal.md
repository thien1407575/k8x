# CS-10b — Exec vào pod (lát 2 của CS-10) — proposal-only

## Why

Sau CS-10a (shell cục bộ pin context), việc thường gặp tiếp theo là "shell vào pod" từ bảng (row key `s`, giống k9s). Tách khỏi CS-10a để lát 1 nhỏ và vì exec có threat model khác (ghi vào container của cluster, có risk tier).

## What Changes (dự kiến — chốt khi plan)

- `k8x-kube`: exec qua WebSocket của kube-rs (`AttachParams` tty, stdin/stdout/resize) — không gọi `kubectl` binary; dùng client của window (pin), không overlay (overlay chỉ cho shell tương tác cục bộ, terminal-context-pin.md "Ngoài phạm vi").
- `k8x-term`: `SessionManager` nhận thêm backend `PodExec` sau trait chung với pty cục bộ (CS-10a giữ interface `TerminalSession` đủ trừu tượng).
- `k8x-app`: `terminal_open` thêm biến thể target `pod {namespace, name, container}`; risk tier/approval theo `k8x-core::risk` (exec = mutation-capable).
- `ui/`: row key `s` + nút "Shell" trên PodsTable, chọn container, thử `/bin/bash` → `/bin/sh`.
- Câu hỏi mở: có cần xác nhận khi exec vào namespace prod không (UXR)? agent có được mở exec không (mặc định **không**, `agentAllowed:false`).

## Impact

Zone B+C; risk tier cần security-reviewer. Phụ thuộc CS-10a.
