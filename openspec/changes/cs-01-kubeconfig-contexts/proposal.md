# CS-01 — kubeconfig load + `k8x contexts`

## Why

P0 cần lát dọc đầu tiên CLI-first (DEV-WORKFLOW §5.3): đọc kubeconfig thật của user (KUBECONFIG env + merge + default path, đúng semantics kubectl) và liệt kê contexts. Đây là nền cho CS-02 (connect + list/watch) và là task chuẩn để benchmark model rẻ (§8).

## What Changes

- `k8x-kube`: module `kubeconfig/` (**Zone A**) — load/merge kubeconfig qua `kube::config::Kubeconfig`, map sang `ContextInfo` (không credential), error taxonomy actionable.
- `k8x-cli`: `k8x contexts` (bảng CURRENT/NAME/CLUSTER/NAMESPACE/SERVER) + `--json`; message actionable khi chưa có kubeconfig.
- Dependency mới (**pre-approved**: comment trong root `Cargo.toml` từ scaffold + user directive "chạy luôn cs-01"): `kube = "5.0"` (default features: client + rustls-tls + ring). `k8s-openapi` CHƯA thêm (chỉ cần ở CS-02).

## Capabilities

### New: `kubeconfig`
- Đọc KUBECONFIG env (multi-path merge theo rules kubectl) hoặc `~/.kube/config`.
- Trả về danh sách context: name, current flag, cluster, server URL, namespace mặc định, user **name** (không bao giờ credential).
- File không tồn tại → danh sách rỗng (không phải error); YAML hỏng → error kèm đường dẫn file.

### Modified: `cli`
- `k8x contexts` chuyển từ "not implemented" → hoạt động.

## Impact

- Files: xem `tasks.md`. Zone chạm: **A** (`crates/k8x-kube/src/kubeconfig/**`) → implementer phải là Claude/người (branch không phải `ai/oc/*`), review: security checklist + người duyệt.
- Không UI, không IPC, không network (chỉ đọc file).
