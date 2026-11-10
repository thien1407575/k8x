# CS-02 — Design

- **Zone:** B (k8x-kube non-auth, k8x-cli) · **Implementer:** opencode/model rẻ (benchmark task #1) hoặc claude
- **Deps mới (duyệt trước):** root workspace: `tokio = { version = "1", features = ["rt-multi-thread", "macros"] }`, `chrono = { version = "0.4", default-features = false, features = ["clock", "std"] }`; `k8x-kube`: `k8s-openapi = { workspace = true }` (KHÔNG feature — rule CS-01), `chrono`; `k8x-cli`: `tokio`. Ngoài danh sách này → dừng, hỏi.

## Interfaces (frozen — không đổi chữ ký)

```rust
// crates/k8x-kube/src/client.rs
pub struct ClusterConnection { /* private */ }

impl ClusterConnection {
    /// Connect theo context (None = current-context). Auth (exec plugin, cert,
    /// token) do `kube::config` xử lý — KHÔNG tự viết code auth (Zone A).
    pub async fn connect(context: Option<&str>) -> Result<Self, k8x_core::K8xError>;
    pub fn cluster_id(&self) -> &k8x_core::ClusterId;      // = context name đã resolve
    pub fn default_namespace(&self) -> &str;                 // từ context, fallback "default"
    pub fn client(&self) -> &kube::Client;                   // escape hatch cho CS sau
}

// crates/k8x-kube/src/resources.rs
#[derive(Debug, Clone, Default)]
pub struct ListRequest {
    pub namespace: Option<String>,   // None + all_namespaces=false → default_namespace của connection
    pub all_namespaces: bool,
    pub label_selector: Option<String>,
    pub field_selector: Option<String>,
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PodRow {
    pub name: String,
    pub namespace: String,
    pub ready: String,          // "1/2"
    pub status: String,         // kubectl-style: Terminating > waiting reason > phase
    pub restarts: u32,          // tổng restart_count
    pub age_secs: Option<i64>,  // None nếu thiếu creationTimestamp
    pub ip: Option<String>,
    pub node: Option<String>,
}

/// Pure mapping — unit-testable, không I/O. `now` tiêm vào để test age.
/// DEVIATION (ghi lúc implement): k8s-openapi 0.29 dùng `jiff::Timestamp`, KHÔNG dùng chrono →
/// signature thực tế: `pub fn pod_row(pod: &Pod, now: k8s_openapi::jiff::Timestamp) -> PodRow`
/// (dùng re-export `k8s_openapi::jiff` → không thêm dependency chrono).
pub fn pod_row(pod: &k8s_openapi::api::core::v1::Pod, now: chrono::DateTime<chrono::Utc>) -> PodRow;

pub async fn list_pod_rows(
    conn: &ClusterConnection,
    req: &ListRequest,
) -> Result<Vec<PodRow>, k8x_core::K8xError>;

// crates/k8x-kube/src/error.rs
/// Map kube::Error → K8xError với hint actionable (403 → "check RBAC: <verb> <gvr> in ns <ns>").
/// KHÔNG bao giờ nhét response body/token vào message.
pub fn map_kube_error(err: &kube::Error, verb: &str, gvr: &str, ns: Option<&str>) -> k8x_core::K8xError;
```

```
CLI: k8x get pods [-n NS | -A/--all-namespaces] [-l SEL] [--field-selector F]
                  [--context CTX] [--limit N] [--json]
Bảng: [NAMESPACE] NAME READY STATUS RESTARTS AGE IP NODE  (NAMESPACE chỉ hiện khi -A)
Exit: 0 ok · 1 usage · 3 runtime (error message từ K8xError, đã actionable)
```

## Quy tắc mapping status (giống kubectl, theo thứ tự)

1. `metadata.deletionTimestamp` có → `Terminating`
2. bất kỳ `status.containerStatuses[].state.waiting.reason` (ưu tiên container đầu tiên có reason) → reason đó (`CrashLoopBackOff`, `ImagePullBackOff`, `ContainerCreating`...)
3. `status.phase` (`Running`/`Pending`/`Succeeded`/`Failed`/`Unknown`)
4. `Job`-style pod `Succeeded/Failed` + `status.reason` → `phase (reason)`

Age format: `<48h → "5m"/"3h2m"`, `≥48h → "3d"`; restarts kèm `(2m ago)` nếu lastState.terminated mới hơn 1h — P0 chỉ cần số + tổng, phần "(x ago)" optional.

## Mini threat model (Zone B nhưng chạm credential gián tiếp)

| Nguồn | Tin cậy | Giảm thiểu |
|---|---|---|
| kubeconfig (exec plugin, token) | file user | do `kube` xử lý; KHÔNG log Config; error map không kèm env/token |
| API response | cluster (có thể hostile) | PodRow chỉ chứa field an toàn; không serialize toàn bộ Pod ra CLI; JSON output = PodRow, không phải raw object |
| API error body | untrusted | `map_kube_error` chỉ dùng code + reason chuẩn, hint tĩnh; không echo body |

## Acceptance tests (commit TRƯỚC, phải fail trước khi implement)

Unit — `crates/k8x-kube/src/resources.rs` (`#[cfg(test)]`):
- `pod_row_running`: Pod fixture Running 2/2 ready, restarts 0, age đúng theo `now` cố định
- `pod_row_crashloop`: waiting reason `CrashLoopBackOff` thắng phase `Running`; restarts = tổng 2 container (3+4=7)
- `pod_row_terminating`: deletionTimestamp → `Terminating` dù phase Running
- `pod_row_no_timestamp`: thiếu creationTimestamp → age_secs None, không panic

Integration — `crates/k8x-kube/tests/get_pods.rs` (gate `K8X_E2E`):
```rust
fn e2e() -> bool { std::env::var("K8X_E2E").is_ok() }

#[tokio::test]
async fn lists_pods_in_kube_system() {
    if !e2e() { eprintln!("SKIP: needs K8X_E2E=1 (just it)"); return; }
    let conn = ClusterConnection::connect(None).await.expect("kind cluster from just kind-up");
    let req = ListRequest { namespace: Some("kube-system".into()), ..Default::default() };
    let rows = list_pod_rows(&conn, &req).await.expect("list ok");
    assert!(!rows.is_empty(), "kind always has kube-system pods");
    assert!(rows.iter().all(|r| !r.status.is_empty()));
}

#[tokio::test]
async fn unknown_context_is_actionable_error() {
    if !e2e() { return; }
    let err = ClusterConnection::connect(Some("no-such-context-xyz")).await.expect_err("must fail");
    assert!(err.to_string().contains("no-such-context-xyz"));
}

#[tokio::test]
async fn selector_no_match_is_empty_not_error() {
    if !e2e() { return; }
    let conn = ClusterConnection::connect(None).await.expect("kind");
    let req = ListRequest { namespace: Some("kube-system".into()),
        label_selector: Some("k8x.example/nonexistent=1".into()), ..Default::default() };
    assert!(list_pod_rows(&conn, &req).await.expect("empty ok").is_empty());
}
```

Unit cho `map_kube_error`: 403 → message chứa "RBAC" + verb + ns; không chứa chuỗi body giả cấy vào error.

## Evidence plan

- **EVD-cs-02-1**: terminal recording (asciinema/VHS→gif, hoặc text output khi chưa có tool quay) `k8x get pods -A` + `--json` trên kind (`just kind-up`).
- **EVD-cs-02-2**: `just check` exit 0 + `just it get_pods` output (integration xanh trên kind).

## Definition of Done

Theo `docs/agent/templates/task-spec.md` + checklist trong tasks.md.
