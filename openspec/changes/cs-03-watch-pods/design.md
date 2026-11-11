# CS-03 — Design

- **Zone:** B · **Implementer:** opencode/model rẻ (hoặc claude) · **Phụ thuộc:** CS-02
- **Deps mới (duyệt trước):** root: `futures = "0.3"`; sửa `kube = { version = "5.0.0", features = ["runtime"] }`; `k8x-kube`: + `kube`(runtime), `tokio = { workspace = true, features = ["sync"] }`, `futures`. `k8x-cli`: + `tokio` feature `signal` (Ctrl+C). Ngoài danh sách → dừng, hỏi.

## Interfaces (frozen)

```rust
// crates/k8x-kube/src/watch.rs
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ResourceEventKind { Applied, Modified, Deleted }

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceEvent {
    pub kind: ResourceEventKind,
    pub name: String,
    pub namespace: String,
    pub resource_version: String,
}

/// Watch pods tới khi bị huỷ (drop receiver / Ctrl+C) hoặc lỗi không phục hồi.
/// - dùng `kube_runtime::watcher` (tự relist khi 410 Gone, backoff+jitter);
/// - khởi phát: watcher phát `Applied` cho toàn bộ tập hiện có (init sync) — giữ nguyên semantics đó;
/// - `out` bounded (caller tạo, capacity ≥ 256); khi receiver đóng → hàm trả Ok(()).
pub async fn watch_pods(
    conn: &ClusterConnection,
    req: &ListRequest,
    out: tokio::sync::mpsc::Sender<ResourceEvent>,
) -> Result<(), k8x_core::K8xError>;
```

```
CLI: k8x get pods [-n NS|-A] [-l SEL] --watch [--context CTX]
Output mỗi event: "<KIND> <ns>/<name> rv=<resourceVersion>"  (KIND: APPLIED/MODIFIED/DELETED)
Ctrl+C: thoát 0, in "\nwatch stopped".
```

## Quy tắc

- **Không tự viết lại relist/backoff** — chỉ map `kube_runtime::watcher::Event::{Apply, Update, Delete, Init, InitDone}` → `ResourceEvent` (Init/Apply → `Applied`).
- Lỗi watcher không phục hồi (403/401) → trả `Err(map_kube_error(...))` (tái dùng CS-02); lỗi transient để kube_runtime tự retry.
- Không giữ Pod object trong event (chỉ metadata) — tránh phình bộ nhớ + không leak field nhạy cảm.

## Mini threat model

| Nguồn | Tin cậy | Giảm thiểu |
|---|---|---|
| Watch stream | cluster | Chỉ lấy name/ns/rv từ metadata; không parse annotations/labels vào output |
| Flood events | DoS bộ nhớ | `out` bounded; sender dùng `send().await` (backpressure tự nhiên); CLI in theo tốc độ receiver |

## Acceptance tests (commit trước, fail trước)

Unit (`watch.rs#[cfg(test)]`):
- mapping `watcher::Event::Apply(pod)` → `ResourceEvent{kind: Applied, name, namespace, rv}` với Pod fixture (tái dùng fixture JSON của CS-02)
- `Init` cũng map → `Applied`; `InitDone` bỏ qua

Integration (`tests/watch_pods.rs`, gate `K8X_E2E`):
```rust
#[tokio::test]
async fn watch_emits_initial_applied_events() {
    if !e2e() { return; }
    let conn = ClusterConnection::connect(None).await.expect("kind");
    let (tx, mut rx) = tokio::sync::mpsc::channel(256);
    let req = ListRequest { namespace: Some("kube-system".into()), ..Default::default() };
    let task = tokio::spawn(async move { let _ = watch_pods(&conn, &req, tx).await; });
    let ev = tokio::time::timeout(std::time::Duration::from_secs(30), rx.recv())
        .await.expect("first event within 30s").expect("channel open");
    assert_eq!(ev.kind, ResourceEventKind::Applied);
    drop(rx); // huỷ watch
    let _ = tokio::time::timeout(std::time::Duration::from_secs(5), task).await;
}
```
- receiver drop → `watch_pods` kết thúc Ok (không leak task; assert task finished trong 5s)

## Evidence plan

- **EVD-cs-03-1**: recording `k8x get pods -A --watch` trong khi terminal khác chạy `kubectl delete pod` (trên kind) → thấy event DELETED/MODIFIED realtime.
- **EVD-cs-03-2**: `just check` + `just it watch_pods` xanh.

> **Addendum (review):** k8x-kube dev-dependency `tokio` feature `time` (test timeouts only) — accepted by reviewer, recorded here. k8x-cli also declares tokio `sync` explicitly.
