# CS-05 — Design

- **Zone:** B (k8x-app, k8x-core) + C (ui) · **Implementer:** claude/sonnet (xuyên tầng, nhiều contract) · **Phụ thuộc:** CS-02
- **Deps mới:** KHÔNG có crate/package mới. Chỉ bật derive `specta::Type` trên type có sẵn (specta đã trong workspace).

## Interfaces (frozen)

### Rust — wire types (1 nguồn cho TS bindings)

```rust
// k8x-core: ContextInfo KHÔNG nằm ở core (nó ở k8x-kube) — chỉ thêm derive:
// crates/k8x-kube/src/kubeconfig/mod.rs  (chỉ sửa derive, không sửa logic — Zone A touch: cần security-reviewer)
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]   // + specta::Type
pub struct ContextInfo { /* không đổi field */ }

// crates/k8x-kube/src/resources.rs
#[derive(..., specta::Type)]  // + specta::Type cho PodRow
```

### Rust — k8x-app

```rust
// crates/k8x-app/src/state.rs
#[derive(Default)]
pub struct AppState {
    pub connections: tokio::sync::Mutex<std::collections::HashMap<String, k8x_kube::client::ClusterConnection>>,
}   // key = ClusterId (context name)

// crates/k8x-app/src/ipc_error.rs
#[derive(Debug, Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum IpcError {
    Auth { message: String },
    Config { path: String, message: String },
    K8s { code: u16, reason: String, hint: String },
    NotFound { message: String },          // cluster chưa connect
    Invalid { message: String },           // validation fail ở biên (D7: nói rõ field nào)
}
impl From<k8x_core::K8xError> for IpcError { /* map 1-1 theo taxonomy */ }

// crates/k8x-app/src/commands.rs — tên command = contract (C2), KHÔNG đổi sau này
#[tauri::command] #[specta::specta]
async fn cluster_list_contexts() -> Result<Vec<ContextInfo>, IpcError>;

#[tauri::command] #[specta::specta]
async fn cluster_connect(state: tauri::State<'_, AppState>, context: Option<String>) -> Result<ClusterDto, IpcError>;

#[tauri::command] #[specta::specta]
async fn cluster_disconnect(state: tauri::State<'_, AppState>, cluster_id: String) -> Result<(), IpcError>;

#[tauri::command] #[specta::specta]
async fn cluster_list(state: tauri::State<'_, AppState>) -> Vec<ClusterDto>;

#[tauri::command] #[specta::specta]
async fn resource_list_pods(state: tauri::State<'_, AppState>, cluster_id: String, namespace: Option<String>, label_selector: Option<String>) -> Result<Vec<PodRow>, IpcError>;

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ClusterDto { pub id: String, pub context_name: String, pub default_namespace: String }
```

Quy tắc IPC (ARCHITECTURE §5.1): validate input tại đây (cluster_id rỗng → `IpcError::Invalid`); không domain logic trong command — chỉ gọi `k8x-kube`.

> **Implementation note (CS-05):** chữ ký sketch `cluster_list(state: tauri::State<'_, AppState>) -> Vec<ClusterDto>` không compile được trên tauri 2 — async command nhận reference (`State<'_>`) **bắt buộc** trả `Result` (trait `AsyncCommandMustReturnResult`, lỗi E0277). Hiện thực dùng `app: tauri::AppHandle` (owned, cùng cơ chế inject, không phải IPC arg): giữ nguyên 100% contract frozen — tên command, không tham số wire, trả `Vec<ClusterDto>` infallible (binding TS `clusterList: () => Promise<ClusterDto[]>`, không `typedError`). Tiền lệ: deviation k8s-openapi/jiff ghi trong CS-02 design.md.

### TypeScript — ui/

```
src/lib/api.ts        // ADAPTER DUY NHẤT được import @tauri-apps/api (DECISIONS #14)
                      // export: listContexts(), connect(ctx?), disconnect(id), listPods(clusterId, ns?, sel?)
                      // + isTauri() ; khi !isTauri() || import.meta.env.VITE_K8X_MOCK → fixture mode
src/lib/mock-data.ts  // fixture giống demo HTML (prod-eu-west, 10 pods đủ status) — dùng cho mock mode + tests
src/components/ContextPicker.tsx   // select ở titlebar, current context đánh dấu
src/components/PodsTable.tsx       // bảng tĩnh (chưa virtual), props: PodRow[], cột như demo màn Workloads
src/App.tsx                        // nối: mount → listContexts; chọn → connect → listPods(default ns)
```

- Status chip = màu + icon + chữ (D3); token từ `@theme` (C1 — eslint đã chặn hex).
- Error state hiển thị `IpcError.hint/message` nguyên văn (D7).
- Refresh button + auto-poll 30s (watch thật ở CS-06).

## Mini threat model

| Nguồn | Tin cậy | Giảm thiểu |
|---|---|---|
| IPC args từ webview | untrusted | validate mọi arg ở command (rỗng/độ dài); cluster_id phải tồn tại trong state → `IpcError::NotFound`, không tự connect |
| ContextInfo/PodRow | đã an toàn từ CS-01/02 | không thêm field mới chứa credential; derive specta chỉ expose field public |
| Mock mode | dev-only | fixture không chứa secret thật; mock không bao giờ gọi network |

**Zone A touch:** thêm derive vào `kubeconfig/mod.rs` (1 dòng, không đổi logic) → PR cần `security-reviewer` chạy + owner duyệt (đã là quy trình Zone A).

## Acceptance tests (commit trước, fail trước)

Rust (`crates/k8x-core/tests/wire.rs` — KHÔNG đặt test trong k8x-app, tauri#14580):
- `context_info_specta_shape`: dùng `specta::Type::inline` (hoặc ts export snapshot) assert JSON shape camelCase: `{name, current, cluster, server, namespace, user}` — chống drift wire contract
- `ipc_error_serializes_tagged`: `IpcError::K8s{code:403,...}` → JSON `{"kind":"k8s","code":403,...}`

TS (vitest):
- `api.test.ts`: mock mode trả fixture đúng shape `PodRow[]` (camelCase khớp Rust)
- `PodsTable.test.tsx`: render 3 rows fixture → đủ cột, status chip có text (không chỉ màu), row CrashLoopBackOff có class err
- `App.test.tsx`: mount (mock mode) → ContextPicker có ≥1 context; chọn context → bảng pods hiện ra; api lỗi → error state hiển thị hint

E2E thật (manual, không vào CI ở CS này): `cargo tauri dev` + kind → connect → thấy pods. (tauri-driver E2E tự động: CS-14/nightly.)

## Evidence plan

- **EVD-cs-05-1**: **video ≤90s** app Tauri thật: mở app → ContextPicker → connect `kind-k8x-test` → bảng pods namespace `default` hiện (seeded pods trong fixture cluster trước khi quay — design-review Q1: 1 pod healthy + 1 pod crash-loop) (PRINCIPLES E1: UI feature cần ảnh/video; GIF quay màn hình).
- **EVD-cs-05-2**: ảnh screenshot app (dark theme, đúng layout demo).
- **EVD-cs-05-3**: `just check` + `just ui-check` + nextest wire tests xanh.

## Definition of Done

Theo tasks.md. Lưu ý: **`just gen-types` phải chạy và bindings.ts diff được commit** — CI sau này so drift.
