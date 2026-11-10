# CS-03 — `k8x get pods --watch` (watcher)

## Why

Nền realtime của toàn app (ADR-003): watcher/reflector chạy đúng semantics K8s (resourceVersion, relist khi 410 Gone, backoff) — CS-06 sẽ đẩy events này lên UI qua `watch.batch`.

## What Changes

- `k8x-kube/src/watch.rs`: `ResourceEvent` + `watch_pods()` dựa trên `kube_runtime::watcher` (đã xử lý 410/reconnect/backoff — không tự chế).
- `k8x-cli`: `k8x get pods --watch` in event line tới khi Ctrl+C.
- Root Cargo.toml: kube bật thêm feature `runtime`.

## Impact

- Zone **B**. Deps: `kube` feature `runtime` (sửa line workspace dep), `tokio` (thêm `sync` feature) + `futures` cho k8x-kube.
- Không chạm Zone A, không UI.
