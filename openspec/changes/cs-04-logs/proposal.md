# CS-04 — `k8x logs` (streaming)

## Why

Logs là thao tác top-1 hằng ngày; CS-10 (terminal/exec) và UI Logs activity (CS-06+) đều tái dùng `stream_logs`.

## What Changes

- `k8x-kube/src/logs.rs`: `LogRequest` + `stream_logs` (callback per line) trên `Api::<Pod>::log_stream`.
- `k8x-cli`: `k8x logs POD [-n NS] [-c C] [--tail N] [-f/--follow] [--previous] [--timestamps] [--since SECS]`.

## Impact

- Zone **B**. Không dep mới (tokio/kube đã có từ CS-02/03; `futures` cho AsyncBufReadExt).
- Không chạm Zone A, không UI.
