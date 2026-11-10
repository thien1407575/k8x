# CS-02 — connect + `k8x get pods` (list)

## Why

Lát dọc thứ hai (CLI-first): kết nối thật tới cluster theo context và liệt kê pods giống `kubectl get pods`. Mở khoá CS-03 (watch), CS-04 (logs), CS-05 (UI).

## What Changes

- `k8x-kube`: `client.rs` (ClusterConnection — connect theo context, exec-plugin auth do `kube` lo, không code auth riêng), `resources.rs` (ListRequest, PodRow + mapping kubectl-style), `error.rs` (map `kube::Error` → `K8xError` actionable).
- `k8x-cli`: `k8x get pods [-n NS|-A] [-l SEL] [--field-selector F] [--context CTX] [--limit N] [--json]` + bảng căn cột, age kiểu người đọc.
- `just it`: set `K8X_E2E=1` cho integration tests (gate chống gọi cluster trong `just check`).

## Capabilities

### New: `connect`
- Connect theo context name hoặc current-context; KUBECONFIG semantics kế thừa từ CS-01 (`kube::config`).
- Không có context / cluster unreachable / 401-403 → error actionable (D7), không panic, không lộ body.

### New: `resource-list` (pods)
- `labelSelector`/`fieldSelector`/`limit` đẩy xuống API server (không filter client-side).
- PodRow: name, namespace, ready "n/m", status (waiting reason > phase, Terminating khi có deletionTimestamp), restarts tổng, age, ip, node.

## Impact

- Zone: **B** (`k8x-kube/src/client.rs|resources.rs|error.rs`, `k8x-cli`) — KHÔNG chạm `src/auth/`, `src/kubeconfig/` (Zone A, đã có từ CS-01, chỉ dùng).
- Deps mới (duyệt trong design.md): `tokio` (cli), `chrono` (age), `k8s-openapi` (không feature ở lib — rule đã ghi ở CS-01).
