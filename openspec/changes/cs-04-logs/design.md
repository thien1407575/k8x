# CS-04 — Design

- **Zone:** B · **Implementer:** opencode/model rẻ (hoặc claude) · **Phụ thuộc:** CS-02
- **Deps mới:** KHÔNG (dùng tokio/kube/futures đã duyệt ở CS-02/03; nếu thiếu feature nào của tokio → ghi rõ trong PR, chỉ feature flag, không crate mới).

## Interfaces (frozen)

```rust
// crates/k8x-kube/src/logs.rs
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LogRequest {
    pub namespace: String,
    pub pod: String,
    pub container: Option<String>,   // None + pod nhiều container → lỗi actionable liệt kê tên container
    pub tail: Option<u32>,           // None = all
    pub follow: bool,
    pub previous: bool,
    pub since_secs: Option<i64>,
    pub timestamps: bool,
}

/// Stream logs theo dòng; gọi `on_line` cho mỗi dòng (đã bỏ newline).
/// follow=false: chạy tới hết stream rồi trả Ok. follow=true: chạy tới khi
/// caller huỷ (dùng trong tokio::select! với ctrl_c ở CLI) hoặc stream lỗi.
/// Giới hạn cứng: KHÔNG buffer quá 10_000 dòng chưa tiêu thụ — on_line là
/// đồng bộ nên backpressure tự nhiên; không tự thêm buffer.
pub async fn stream_logs<F>(
    conn: &ClusterConnection,
    req: &LogRequest,
    mut on_line: F,
) -> Result<(), k8x_core::K8xError>
where
    F: FnMut(&str);

/// Pure mapping — unit-testable.
pub fn log_params(req: &LogRequest) -> kube::api::LogParams;
```

```
CLI: k8x logs POD [-n NS] [-c C] [--tail N] [-f] [--previous] [--timestamps] [--since SECS] [--context CTX]
Exit: 0 ok · 1 usage · 3 runtime (404 pod / 400 multi-container thiếu -c / 403 RBAC → message actionable)
```

## Quy tắc lỗi (actionable, D7)

| Tình huống | Message mẫu |
|---|---|
| Pod không tồn tại (404) | `pod "X" not found in ns "Y" — check name/namespace (k8x get pods -n Y)` |
| Nhiều container, thiếu `-c` | `pod "X" has 2 containers (api, sidecar) — re-run with -c <name>` (parse từ error kube, chỉ lấy tên container) |
| 403 | `403: missing pods/log in ns "Y" — ask admin for RBAC` |
| previous không có | reason cố định `previous terminated container not found` — KHÔNG echo `status.message` (security review L1; design-review Q2) — kèm hint `--previous requires a restarted container — check RESTARTS in k8x get pods` |

> **Q1 (design-review 2026-11-11 — ACCEPTED for CS-04):** tên pod/namespace/container không
> hợp lệ do user nhập (security review M1) map vào `K8xError::Config` → CLI exit 1 (usage
> class); message nêu đúng field vi phạm + rule DNS-1123. `k8x-core` nằm ngoài Allowed files
> của CS-04 nên chưa có variant riêng cho invalid input. Follow-up (change riêng, Zone B
> `k8x-core`): thêm variant invalid-input chuyên biệt và sửa wording "config error at" cho
> input đến từ argv.

## Mini threat model

| Nguồn | Tin cậy | Giảm thiểu |
|---|---|---|
| Log content | untrusted tuyệt đối | CLI in raw ra stdout (terminal user tự chịu — giống kubectl); **không** đưa vào log app/audit; về sau khi render UI phải escape (DEV-WORKFLOW §4.3) |
| Log volume | DoS | `--tail` mặc định CLI = all (như kubectl) nhưng UI/agent sau này bắt buộc cap 50k dòng (PLAN); stream_logs không tự cap — caller quyết |

## Acceptance tests (commit trước, fail trước)

Unit (`logs.rs#[cfg(test)]`):
- `log_params_mapping`: tail/follow/previous/timestamps/since/container map đúng sang `LogParams` (so sánh field)
- `log_params_default`: tail None → `tail: None` (không phải 0); follow false

Integration (`tests/logs.rs`, gate `K8X_E2E`):
```rust
#[tokio::test]
async fn tails_apiserver_pod_logs() {
    if !e2e() { return; }
    let conn = ClusterConnection::connect(None).await.expect("kind");
    // tìm 1 pod kube-apiserver (luôn có log trên kind)
    let pods = list_pod_rows(&conn, &ListRequest { namespace: Some("kube-system".into()), ..Default::default() }).await.expect("list");
    let api = pods.iter().find(|p| p.name.starts_with("kube-apiserver")).expect("kind has apiserver");
    let req = LogRequest { namespace: "kube-system".into(), pod: api.name.clone(), tail: Some(5), ..Default::default() };
    let mut count = 0usize;
    stream_logs(&conn, &req, |_| count += 1).await.expect("stream ok");
    assert!(count <= 5, "tail=5 must cap lines");
}

#[tokio::test]
async fn missing_pod_is_actionable_error() {
    if !e2e() { return; }
    let conn = ClusterConnection::connect(None).await.expect("kind");
    let req = LogRequest { namespace: "default".into(), pod: "no-such-pod-xyz".into(), ..Default::default() };
    let err = stream_logs(&conn, &req, |_| {}).await.expect_err("must fail");
    let msg = err.to_string();
    assert!(msg.contains("no-such-pod-xyz") && msg.to_lowercase().contains("not found"));
}
```

## Evidence plan

- **EVD-cs-04-1**: recording `k8x logs <apiserver-pod> -n kube-system --tail 20` trên kind + case lỗi pod không tồn tại (message actionable).
- **EVD-cs-04-2**: `just check` + `just it logs` xanh.
