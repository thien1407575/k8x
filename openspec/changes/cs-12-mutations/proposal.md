# CS-12 — Mutations có confirm: delete / scale / restart + kiểm tra RBAC

## Why

PLAN §P1 cần "delete có xác nhận" và ui-shell §181 chốt CS-12 cho delete/scale/restart (dialog D5, RBAC D6). Hiện
user phải ra terminal `kubectl delete/scale/rollout restart` — mất ngữ cảnh window/cluster (UXR-1/2, DECISIONS
#29/#34), không thấy trước kết quả dry-run, và k8x không cho biết user có quyền hay không trước khi bấm.

## What Changes

- `k8x-kube` (Zone B): module `mutation` — ma trận hành động theo GVR (delete: mọi object có namespace; scale:
  `apps/v1` deployments/statefulsets/replicasets qua subresource `/scale`; restart: `apps/v1`
  deployments/statefulsets/daemonsets bằng strategic-merge annotation `kubectl.kubernetes.io/restartedAt`);
  **kiểm tra RBAC** bằng SelfSubjectAccessReview đúng verb/resource/subresource/namespace/name (chỉ để hiển thị,
  fail-open); **prepare** = GET có trần + **server dry-run đúng request sẽ gửi** → **ticket confirm dùng một lần**
  (gắn window + cluster + connection + epoch, TTL 120 s) → **execute** gửi đúng request đã dry-run. Delete có
  precondition `uid` (không xoá nhầm object cùng tên vừa tạo lại). Lỗi tĩnh (403/404/409/422), không echo body.
- `k8x-app` (Zone B): `resource_mutation_access` / `resource_mutation_prepare` / `resource_mutation_execute` trên
  connection của window; dọn ticket khi đóng/reload window, disconnect/reconnect.
- `ui/` (Zone C): lệnh `resource.delete` / `resource.scale` / `resource.restart` (`mutating: true`,
  `agentAllowed: false`, **không có phím tắt**); nút `Delete… / Scale… / Restart…` (disabled + lý do khi RBAC từ
  chối) ở header Inspector pod và toolbar `ResourceTable` cho dòng đang chọn; dialog D5: context + namespace +
  kind/name dạng text, blast radius, **gõ tên** cho delete và scale về 0.
- Tách: **12-1** backend + IPC (Zone B), **12-2** UI (Zone C, sau design gate #28). Không có code Zone A.

## Lệch có chủ đích (chờ maintainer)

- **Gõ tên chỉ cho delete và scale về 0** (Q1) — ui-shell D5 ghi gõ tên cho cả 3. Scale > 0 / restart dùng Confirm
  thường sau dry-run. Không có pattern "context giống prod" (cần setting CS-07; tiền lệ #37).
- **Không force delete, không bulk** (Q2) — selection hiện chỉ 1 dòng; force delete cần double-confirm riêng.
- **Không audit lưu đĩa** (Q3) — `k8x-store` (Zone A) chưa có SQLite; chỉ audit in-memory của registry + tracing.
- **Không CLI-first** — CLI chưa có mô hình window/ticket/confirm; follow-up.
- **Tên IPC khác ipc-contract §6.3 draft** (`resource_delete`/`workload_*`/`auth_can_i`) vì cần prepare/execute.
- **Read-only profile (ui-shell §108)** chờ CS-07 — follow-up.

## Impact

Zone B + C, không Zone A trong code (12-0 = chỉ doc spec-owner). Không thêm dependency. 46 acceptance test (Rust 22
gồm 3 e2e kind, UI 24); 3 test frozen đã merge được planner tiến hoá (registry ×2, registry.goto ×1); test
"no destructive or chord key" giữ nguyên làm guard. Phụ thuộc CS-09 (`ResourceRef`, pattern ticket), CS-11 (SSAR).
