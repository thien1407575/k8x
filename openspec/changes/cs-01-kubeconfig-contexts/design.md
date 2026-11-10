# CS-01 — Design

- **Zone:** A (`crates/k8x-kube/src/kubeconfig/**`) + C (`k8x-cli` output)
- **Implementer:** claude (chưa benchmark model rẻ; Zone A không giao model rẻ — DEV-WORKFLOW §2)
- **Dependency mới:** `kube = "5.0"` (pre-approved, xem proposal).
  **Bổ sung khi implement (deviation):** `k8s-openapi = { version = "0.29", default-features = false }` — bắt buộc vì kube 5.0 kéo theo nó và nó **đòi một version feature**; theo rule chính thức của k8s-openapi, chỉ **binary crate** được chọn version → enable `features = ["v1_36"]` tại `k8x-cli`, `k8x-app` và `[dev-dependencies]` của `k8x-kube` (lib không pin). Lý do chọn `v1_36`: kube 5 test với K8s ≥1.33; 1.36 (4/2026) phủ các cluster được hỗ trợ trong skew policy ±1 minor.

## Interfaces (frozen — không đổi chữ ký)

```rust
// crates/k8x-kube/src/kubeconfig/mod.rs  (Zone A)

/// Flattened, NON-sensitive view of one kubeconfig context.
/// Không bao giờ chứa credential/token/cert — chỉ tên tham chiếu.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextInfo {
    pub name: String,
    pub current: bool,
    pub cluster: String,
    pub server: Option<String>,
    pub namespace: Option<String>,
    pub user: Option<String>,
}

/// Đọc từ KUBECONFIG env (merge) hoặc default path.
/// Không có file nào → Ok(vec![]) (hành vi giống `kubectl config get-contexts`).
pub fn list_contexts() -> Result<Vec<ContextInfo>, k8x_core::K8xError>;

/// Đọc từ một đường dẫn cụ thể (dùng cho test + `--kubeconfig`).
pub fn list_contexts_from(path: &std::path::Path) -> Result<Vec<ContextInfo>, k8x_core::K8xError>;

/// Pure mapping — testable không I/O.
pub fn context_infos(kc: &kube::config::Kubeconfig) -> Vec<ContextInfo>;
```

```rust
// crates/k8x-cli/src/commands.rs
// "contexts" [--json]  → exit 0; bảng hoặc JSON; rỗng → hint actionable
pub const EXIT_RUNTIME: i32 = 3;
```

## Mini threat model (Zone A bắt buộc)

| Nguồn dữ liệu | Tin cậy | Rủi ro | Giảm thiểu |
|---|---|---|---|
| File kubeconfig trên đĩa | Nội dung user, có thể chứa secret (token, client-key) | Log/in ra credential | `ContextInfo` **không có field credential nào**; chỉ lấy `context.user` (tên); test marker-secret đảm bảo token giả KHÔNG xuất hiện trong output/Debug/JSON |
| Đường dẫn từ KUBECONFIG | User-controlled | Đọc file lạ | Chỉ đọc, không ghi; lỗi trả về kèm path (không kèm nội dung file) |
| YAML hỏng / field thiếu | Không tin cậy | Panic | Không unwrap; `server: Option`, `user: Option`; lỗi parse → `K8xError::Config{path, message}` |

**Không** gửi gì ra mạng ở CS-01 (chỉ đọc file). Không shell-out.

## Security acceptance tests

1. Fixture chứa `token: FAKE-TOKEN-MARKER-CS01` và `client-key-data: RkFLRS1LRVktTUFSS0VSLUNTMDE=` → assert marker **không** xuất hiện trong: output bảng, `--json`, `Debug`/`Serialize` của `ContextInfo`.
2. File không tồn tại → `Ok(vec![])` từ `list_contexts_from` (không panic).
3. YAML hỏng → `Err(K8xError::Config)` với message chứa đường dẫn file.

## Evidence plan (PRINCIPLES §C — EVD-cs-01-*)

- **EVD-cs-01-1** (ảnh/text output): `k8x contexts` chạy với fixture → bảng có dòng `*` current; lưu `evidence/EVD-cs-01-1.txt` (khi mở PR: quay asciinema/GIF theo rule CLI).
- **EVD-cs-01-2** (log test xanh): output `cargo nextest run -p k8x-kube -p k8x-cli` + `just check` exit 0.

## Quyết định thiết kế

- `list_contexts()` dùng `kube::config::Kubeconfig::read()` — kế thừa đúng semantics kubectl (merge multi-path KUBECONFIG, relative-path resolution theo file chứa nó).
- `server` resolve qua tên cluster trong `kc.clusters`; thiếu cluster → `None` (không fail — kubeconfig hợp lệ vẫn cho phép context trỏ cluster chưa khai báo).
- CLI giữ dispatch thủ công (chưa thêm `clap` — sẽ đề xuất ở change sau khi grammar phức tạp hơn, tránh dependency chưa cần).
- `--json` dùng `serde_json` (đã có trong workspace).
