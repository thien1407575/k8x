# CS-05 — IPC + UI đầu tiên: contexts → connect → pods table

## Why

Lát dọc đầu tiên xuyên qua **đủ 3 tầng** (Tauri command ↔ Rust core ↔ React UI): chứng minh kiến trúc IPC (tauri-specta bindings từ spike), mở đường cho mọi màn UI sau này. Kết quả nhìn thấy được: app desktop thật kết nối kind cluster và hiển thị bảng pods.

## What Changes

- `k8x-core`/`k8x-kube`: thêm derive `specta::Type` cho `ContextInfo`, `PodRow` (wire contract — 1 nguồn type Rust→TS).
- `k8x-app`: `AppState` (connections map), commands `cluster.list_contexts` / `cluster.connect` / `cluster.disconnect` / `resource.list_pods`, `IpcError` (specta Type, From<K8xError>).
- `ui/`: `src/lib/api.ts` (adapter — cô lập Tauri API, có **mock mode** khi chạy browser thuần), ContextPicker ở titlebar, PodsTable (bảng tĩnh chưa virtualize — CS-06 làm), loading/empty/error states.
- Bindings regen: `just gen-types`.

## Impact

- Zone **B** (`k8x-app/src`, `k8x-core`) + **C** (`ui/`). KHÔNG chạm capabilities/tauri.conf (Zone A) — không cần permission mới (chỉ dùng core:default).
- Deps: `specta` cho `k8x-core` + `k8x-kube` (đã có trong workspace); UI: không thêm npm package (React có sẵn; chưa cần TanStack — CS-06).
