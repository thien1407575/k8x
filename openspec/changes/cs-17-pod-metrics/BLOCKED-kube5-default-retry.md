# BLOCKED — CS-17 Bước A: kube 5.0.0 default retry vs test 503 (spec conflict)

Date: 2026-11-13 · Implementer: opencode/qwen4-max-preview · Branch `ai/oc/cs-17-pod-metrics`
Stop rule applied: gate fails after repeated attempts AND the fix requires Zone A / acceptance-test changes → STOP, no bypass attempted.

## Trạng thái hiện tại (đo thật)

- `crates/k8x-kube/src/metrics.rs` đã implement đầy đủ Bước A tầng k8x-kube (chưa commit):
  quantity parser (integer-only, U192), `percent_of`, `parse_window_secs`, `classify_metrics_error`,
  `unavailable_hint`, `pod_usage_of`, `usage_summary_of`, `fetch_pod_metrics`, `pod_usage`,
  `pod_usage_list` + private helpers. Không dep mới, không unwrap/expect/panic/unsafe, không tracing tên/body.
- `cargo clippy -p k8x-kube --all-targets --locked -- -D warnings` → **sạch**.
- `cargo nextest run -p k8x-kube --locked -E 'binary(pod_metrics)'` → **31/32 xanh**.
  Test đỏ duy nhất: `missing_metrics_api_is_reported_as_such` — kịch bản **503** (nửa đầu plain-404 xanh).
- Các bước 4–8 (k8x-app, bindings, UI, gates) **chưa bắt đầu** — tasks.md yêu cầu mỗi layer xanh riêng trước khi sang layer sau.
- Working tree: chỉ `crates/k8x-kube/src/metrics.rs` modified (uncommitted). Không commit `[green]` vì chưa xanh.

## Căn nguyên (đã xác minh bằng source + thực nghiệm)

kube 5.0.0 (locked) bật **retry mặc định** cho mọi client dựng từ `Config`:

- `kube-client-5.0.0/src/config/mod.rs`: `Config::new` / `from_kubeconfig` / `incluster` đều đặt `default_retry: true`.
- `kube-client-5.0.0/src/client/builder.rs:357`:
  `.option_layer(config.default_retry.then_some(RetryLayer::new(RetryPolicy::server_retry())))`.
- `kube-client-5.0.0/src/client/retry.rs`: `server_retry()` = backoff 5 ms → 1000 s (base nhân đôi, jitter ×1–3),
  **max 15 retries**, retry các status **429 / 503 / 504**. Tổng backoff tối thiểu ≈ 5 ms·(2^15−1) ≈ **164 s**.

Hệ quả: fake apiserver trả 503 bền vững → `Client::request_stream` (mọi đường send đều qua stack này)
không trả lỗi trong 10 s; `timeout` của `fetch_pod_metrics` nổ trước → `Timeout`, trong khi test chờ
`MetricsApiUnavailable` (design.md: "404 khác + 503 → metricsApiUnavailable"; feature.md B18/B25).

Thực nghiệm (diagnostic tạm trong `decode_capped`, đã gỡ bỏ):

```
CS17-DIAG: send resolved with kube error: Api(Status { ... code: 404 ... "404 page not found" ... })   ← plain-404: về ngay
CS17-DIAG: send did not resolve within 2s (kube retry layer active?)                                   ← 503: bị retry giữ lại
```

Chạy đầy đủ: `FAIL [10.1s] missing_metrics_api_is_reported_as_such` — `left: Some(Timeout), right: Some(MetricsApiUnavailable)`.

## Vì sao không sửa được trong Allowed files

1. Mọi đường send công khai của `kube::Client` (`send`, `request_stream`, `request`, `request_text`,
   `request_events`, `Api::*`) đều đi qua RetryLayer; **không có API per-request để tắt retry**
   (đã soát toàn bộ `pub fn` của Client + `RetryPolicy` — chỉ nhìn status/attempt/Retry-After).
2. Không dựng lại client không-retry từ `ClusterConnection`: `kube::Client` không expose config/URL/inner service;
   `Body` chỉ dựng được `Kind::Once` (luôn clone được → retry luôn xảy ra).
3. `client.rs` / `auth/**` là **Zone A** (FORBIDDEN trong tasks.md).
4. **Kể cả sửa Zone A cũng không làm test này xanh**: test tự dựng client trong `conn_for`
   (`kube::Client::try_from(kube::Config::new(uri))` — `default_retry: true`), không đi qua code production.
   Muốn xanh, chính helper `conn_for` của acceptance test phải tắt retry — đó là sửa test (planner, commit `[red]`).

## Đề xuất cho planner / Zone A owner

1. **Planner (acceptance test, commit `[red]`)**: trong `conn_for`:
   ```rust
   let mut config = kube::Config::new(uri);
   config.default_retry = false; // k8x tự pacing (RefreshGate); retry của kube nuốt 503 trong budget 10s
   let client = kube::Client::try_from(config).expect("client");
   ```
   (hoặc đổi expectation của kịch bản 503 — nhưng như vậy lệch design.md, nên phương án trên là đúng contract).
2. **Zone A owner (production, cùng lỗi thật)**: `crates/k8x-kube/src/auth/mod.rs:242` dựng client từ
   `Config::from_custom_kubeconfig` (`default_retry: true`) → trên cluster thật, APIService chưa sẵn sàng (503)
   sẽ hiện `timeout` thay vì `metricsApiUnavailable` như design.md. Đặt `config.default_retry = false` trước
   `Client::try_from` (k8x đã có pacing riêng: RefreshGate 15 s; design.md: "Retry = a new paced call").
   Lưu ý: đổi này ảnh hưởng mọi module (watch/logs/version…) — cần Zone A owner quyết định.
3. Sau khi (1) lands: implementation hiện tại dự kiến xanh 32/32 không cần sửa thêm
   (phân loại 503 → `MetricsApiUnavailable` đã được pure test `metrics_errors_are_classified_on_the_raw_http_status` xác nhận).

## Lệnh đã chạy (output thật)

```
$ cargo nextest run -p k8x-kube --locked -E 'binary(pod_metrics)'
Summary [10.310s] 32 tests run: 31 passed, 1 failed, 0 skipped
  FAIL [10.129s] k8x-kube::pod_metrics missing_metrics_api_is_reported_as_such
    left: Some(Timeout)  right: Some(MetricsApiUnavailable)   (pod_metrics.rs:907, kịch bản 503)

$ cargo clippy -p k8x-kube --all-targets --locked -- -D warnings
Finished `dev` profile ... (no warnings)
```

Phần còn lại của Bước A (k8x-app validate/commands, bindings no-drift, UI usage.ts + adapter, gates, evidence,
commit `[green]`) tiếp tục được ngay khi conflict trên được planner giải quyết.
## RESOLVED (Claude, architect, 2026-11-13)

Production fix merged into integration (`5510717`, Zone A, security-review MERGE-OK): `connect_kubeconfig` sets `config.default_retry = false` (test `crates/k8x-kube/tests/no_default_retry.rs`). Test helper `conn_for` in `pod_metrics.rs` now mirrors production (spec-owner ruling commit). The 503 case passes; continue Step A.
