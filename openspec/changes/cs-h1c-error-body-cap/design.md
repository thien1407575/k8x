# CS-H1c — Design: trần body lỗi (6A), đo khuếch đại, follow-up CS-H1

- **Zone:** **B** (`crates/k8x-kube/src/{discovery,metrics,table,events,sanitize,error,logs,resources,describe}.rs`, `crates/k8x-core/src/echo.rs`, `crates/k8x-app/src/commands.rs`) + **C** (`ui/src/components/inspector/InspectorEvents.tsx`, tests, docs). **Không Zone A cho implementer** — `Cargo.toml`/`Cargo.lock`/`crates/k8x-kube/Cargo.toml` đã được Claude làm ở `5094166` (DECISIONS #31); không dependency thêm; **không `http-body-util`**.
- **Implementer:** H1c-1 + H1c-2 → **Claude Sonnet** (subagent `implementer`: đường đọc mạng có trần + `DeserializeSeed` — dễ sai tinh vi); H1c-3 + H1c-4 → **OpenCode (model rẻ)** (thay đổi cục bộ, test đã pin). Escalate Claude sau 2 lần CI đỏ. `security-reviewer` bắt buộc trước merge (Zone B: đọc body untrusted, chuỗi lỗi IPC).
- **Base:** `ai/cc/p1-integration` @ `30f3a5b` + `5094166`. Branch: `ai/cc/cs-h1c-error-body-cap` (planner `[red]`); implementer tiếp tục trên branch `ai/oc/cs-h1c-error-body-cap` (OpenCode) hoặc cùng branch (Sonnet).
- **Gate (DECISIONS #28):** trước H1c-1: `feature.md` + `design-review.md` APPROVED; trước H1c-4 (chạm `ui/`): thêm `ui-ux.md` (ngắn: không đổi hiển thị — chỉ sửa kẹt "Loading events…" dưới StrictMode) + APPROVED lại.
- **Thứ tự:** H1c-1 → H1c-2 → H1c-3 → H1c-4 (mỗi bước một commit `[green]`; H1c-1 và H1c-2 cùng chạm `metrics.rs`/`table.rs`/`events.rs`/`discovery.rs` nên **không chạy song song**).

## Sự thật đã kiểm (planner, mã nguồn thật)

1. kube-client 5.0.0 `Client::send(Request<Body>) -> Result<Response<Body>>` là pub và đi qua cùng tower stack (auth/refresh) như `request_stream`; `request_stream` = `send` + `handle_api_errors` (collect **không trần** + `String::from_utf8` + `Status::failure(text, …)` — đo được **192 MiB peak cho body 403 64 MiB**).
2. `kube::client::Body: http_body::Body<Data = Bytes, Error = kube::Error>` và `Unpin` ⇒ đọc frame bằng `std::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx))` với `use http_body::Body as _;` — **không cần `http-body-util`**. `Frame::into_data()` trả `Result<Bytes, Frame>`; `Bytes` deref `[u8]` (không cần tên crate `bytes`).
3. **Không đặt được tên `http::Request`/`http::Response`** (k8x-kube không phụ thuộc `http`, kube không re-export) ⇒ helper phải **tự dựng request bên trong** (như `fetch_capped` hiện tại) từ `kube::core::Request`; biến cục bộ suy kiểu được, `req.map(kube::client::Body::from)`, `res.status().as_u16()`, `res.into_body()` đều không cần tên kiểu.
4. `classify_metrics_error` dùng `status.code` **và** `status.details.group == "metrics.k8s.io"` (NoSample vs MetricsApiUnavailable) ⇒ `Status` dựng lại phải giữ `details.group` (test `pod_metrics.rs:921`, `error_body_cap.rs::regression_metrics_not_found_details_survive_the_capped_read`).
5. `kube::Error::Service` bọc **mọi** lỗi middleware/connector (kể cả "connection refused" của hyper-util legacy client); `kube::Error::Auth(AuthExecRun{ cmd, out })` Display in `{out:?}` = stdout/stderr exec plugin (có thể chứa token). Lỗi auth lúc connect đi qua `auth/mod.rs:291` (Zone A, không đổi) — `map_kube_error` chỉ thấy `Auth` ở các request sau connect.
6. `table::TableCell::visit_str` nhận `&str` mượn (serde không cấp phát khi chuỗi không có escape) rồi `sanitize_text` **toàn bộ** ⇒ cell C1 15 MiB = **45 MiB peak**. `RawRowMeta.name: Option<String>` là bản sao sở hữu (1× body — tồn dư chấp nhận). `events::sanitize_event_text` neutralize cả chuỗi trước khi mask URL + cap.
7. `PodMetricsList` 2000 item × 256 container `{}` (≈1,7 MiB body, dưới trần 8 MiB) ⇒ 512 000 `ContainerMetrics` (`size_of` = 72 B) ⇒ **35,5 MiB peak**.
8. `logs.rs::validate_log_request`: pod `{:?}` (escape control/bidi nhưng **không trần**), namespace trong hint lỗi pod là `{}` **thô**; container `{:?}` không trần. `commands.rs:109` `format!("connect to `{c}` was cancelled")` thô (context chỉ qua `validate_arg` ≤ `MAX_CONTEXT_LEN` ký tự).
9. `InspectorEvents` dưới StrictMode: effect cleanup `reqRef++` ⇒ kết quả load đầu bị bỏ **mà không** xoá `inFlightRef` ⇒ effect chạy lại thấy "đang chờ", chỉ ghi `pendingReload` ⇒ kẹt "Loading events…" vĩnh viễn, mọi Refresh bị nuốt (3/3 test đỏ xác nhận).
10. Workspace edition 2024: trong `unsafe fn` của `GlobalAlloc`, mỗi lời gọi `System.*` cần khối `unsafe {}` riêng (+ `// SAFETY:`). test-integrity (`scripts/ci/test-integrity.sh`) báo mọi dòng `unsafe` thêm mới ⇒ **`integrity-ack` là dự kiến** (DECISIONS #31).

## Frozen interfaces

Stub `pub` đã commit ở `[red]` (doc comment trong file = contract đầy đủ). **Không stub `pub(crate)`** (dead_code + `-D warnings`); chữ ký `pub(crate)` dưới đây là contract — implementer viết đúng như vậy.

### §1 6A — đọc body có trần (H1c-1)

```rust
// crates/k8x-kube/src/error.rs  (stub đã commit)
pub const MAX_ERROR_BODY_BYTES: usize = 64 * 1024;

// crates/k8x-kube/src/discovery.rs  (thay fetch_capped hiện tại; giữ FetchError)
pub(crate) enum CappedGet<'a> {
    /// `GET <path>?<list params>`
    List(&'a ListParams),
    /// `GET <path>/<name>` (GetParams::default())
    Get(&'a str),
}
pub(crate) async fn fetch_capped(
    client: &kube::Client,
    path: &str,
    op: CappedGet<'_>,
    accept: Option<&'static str>,   // None ⇒ không set header (metrics/events như hôm nay)
    cap: usize,                      // trần 2xx
) -> Result<Vec<u8>, FetchError>;   // FetchError { Kube(kube::Error), TooLarge, Read } giữ nguyên
```

Hành vi (contract):
- Dựng request bằng `kube::core::Request::new(path).list(lp)` / `.get(name, &GetParams::default())`; lỗi build ⇒ `FetchError::Kube(kube::Error::BuildRequest(e))`; header accept parse lỗi ⇒ `FetchError::Read` (như hiện tại). Gửi bằng `client.send(req.map(kube::client::Body::from))`; lỗi ⇒ `FetchError::Kube(e)`.
- Status **4xx/5xx** (đúng điều kiện của kube `handle_api_errors`): đọc frame tới khi đủ `MAX_ERROR_BODY_BYTES + 1` byte **rồi dừng poll và drop body** (không đọc tiếp, không drain). Lỗi frame giữa chừng ⇒ coi như body vượt trần. Chỉ copy phần cần (≤ cap+1 byte), không giữ frame lớn.
  - body ≤ `MAX_ERROR_BODY_BYTES` **và** decode được struct hẹp `{ code?: u16, reason?: String, details?: { group?: String, kind?: String } }` (khoá khác `IgnoredAny`; sai kiểu ⇒ coi như không decode được) **và** (`code` vắng/0 **hoặc** = HTTP status) ⇒ dùng `reason`, `details.group`, `details.kind`.
  - ngược lại (vượt trần / không phải JSON / `code` lệch) ⇒ không dùng gì từ body.
  - Trả `FetchError::Kube(kube::Error::Api(Box::new(Status { status: Some(Failure), code: <HTTP status>, message: String::new(), reason: <reason hoặc "">, metadata: None, details: <Some(StatusDetails { group, kind, name: "", uid: "", causes: vec![], retry_after_seconds: 0 }) nếu body có details, else None> })))`. **`message` luôn rỗng**; `code` **luôn** là HTTP status. `group`/`kind` > 253 byte ⇒ rỗng. Mapper hiện có (`map_kube_error` → `status_reason_token`, `table_api_error` 406/410/400, `classify_metrics_error`) **không đổi**.
- Status khác (2xx và mọi thứ không phải 4xx/5xx — như kube): đọc frame vào `Vec`, `> cap` ⇒ `TooLarge` (dừng ngay khi vượt), lỗi frame ⇒ `Read`; trailers bỏ qua. **Đệm chỉ lớn theo byte thực nhận** — cấm `Vec::with_capacity(cap)` hay cấp trước theo `Content-Length`/`size_hint` (16 MiB mỗi trang bảng, 2 × 16 MiB mỗi lần discovery); pin bởi `alloc_amplification::regression_small_2xx_bodies_never_preallocate_the_cap`.
- Không `tracing`/`log` gì (k8x không trace body). Không timeout riêng: mọi caller đã bọc **cả** send + đọc body trong timeout per-path hiện có (metrics 10 s, events 10 s, discovery 15 s, table 30 s) — giữ nguyên.
- Caller: `table::list_table` (`CappedGet::List`, `Some(ACCEPT_TABLE)`, `MAX_TABLE_BYTES`), `discovery::discover` (×2, `Some(ACCEPT_AGGREGATED_DISCOVERY)`), `metrics::fetch_pod_metrics` (`CappedGet::Get(pod)`, `None`, `MAX_POD_METRICS_BYTES`), `metrics::pod_usage_list` (`List`, `None`, `MAX_POD_METRICS_LIST_BYTES`), `events::pod_events` (`List`, `None`, `MAX_EVENTS_LIST_BYTES`). Mapping `FetchError` của từng caller giữ nguyên ngữ nghĩa (metrics: `Kube(e)` ⇒ `classify_metrics_error(&e)`, `TooLarge` ⇒ `TooLarge`, `Read` ⇒ `Error`, decode lỗi ⇒ `InvalidResponse`; events: `map_kube_error(…, "list", "events", …)`, `too_large_response()`, `invalid_events_response()`).
- **Không còn lời gọi `request_stream(`** trong `metrics.rs`, `table.rs`, `discovery.rs`, `events.rs`; `metrics::decode_capped` (private) được viết lại/xoá tuỳ implementer.
- Module docs (`metrics.rs`, `table.rs` §list, `discovery.rs`, `events.rs`, comment `fetch_capped`) viết lại đúng sự thật mới: *"bodies are read through `Client::send` with a k8x frame-level cap: 2xx ≤ <cap>, 4xx/5xx ≤ 64 KiB (`MAX_ERROR_BODY_BYTES`), classified by the HTTP status; kube-client never sees/logs these bodies"* — `metrics.rs` vẫn phải nói rõ pod spec đi qua `Api::get` (tồn dư §20.8).

### §2 Re-enabled / superseded tests

| Test | Trước | Quyết định | Lý do |
|---|---|---|---|
| `error_body_cap.rs` ×4 (`*_error_body_is_capped_not_awaited`) | `#[ignore = "pending maintainer decision…"]` (planner CS-H1) | **Bỏ `#[ignore]`** trong commit `[red]` của planner, **thân test giữ nguyên từng byte** (chỉ đổi doc header file) | Maintainer duyệt 6A (DECISIONS #31, 2026-11-13); test do planner (Claude) viết cho đúng biến thể này; giờ đỏ thật (timeout 6 s). Kế hoạch CS-H1 nói "implementer bỏ ignore cùng commit thêm dependency" — **supersede**: dependency đã do Claude thêm ở `5094166`, nên planner bỏ ignore để test là acceptance đỏ của change này. PR cần `integrity-ack`. |
| `cs-h1-response-hardening/design.md` §6 (B) | trần chỉ theo thời gian | **Supersede** bởi §1 | 6A được duyệt |
| `ipc-contract.md` §20.3 | "4xx/5xx không trần" | **Supersede một phần** bởi §20.7–§20.8 | |

Đã rà test frozen khác — **không test nào bị supersede**:
- Fixture `Status` trong `discovery.rs`, `resource_table.rs`, `describe.rs`, `pod_events.rs`, `response_hardening.rs` đều có `code` = HTTP status ⇒ quy tắc "code lệch ⇒ bỏ body" không đổi kết quả.
- `pod_metrics.rs` 404 plain-text / metrics `details.group` ⇒ §1 giữ `details.group`.
- Không test nào pin chuỗi lỗi transport (`ServiceError: …`) — đã grep `crates/*/tests`, `ui/src`.
- `wire_connect.rs`, `api.connect.test.ts`, `App.authwait.test.tsx` pin ``connect to `eks-prod`/`prod-eu-west` was cancelled`` ⇒ tên thường giữ nguyên (§6).
- `resources.rs` mod tests (`Running`, `CrashLoopBackOff`, `Terminating`, `Unknown`) ⇒ không đổi qua bộ lọc.
- `response_hardening.rs::metrics_list_*` (2000 item 0 container; 1 item 258 container) ⇒ dưới ngân sách §5.

### §3 Đo khuếch đại — `crates/k8x-kube/tests/alloc_amplification.rs` (planner, READ-ONLY)

Phương pháp: `#[global_allocator]` bọc `System`, đếm **chỉ khi cờ thread-local của thread đo bật** (thread server giả/harness không bị tính); future chạy trên runtime `current_thread` do thread đo drive (task kết nối hyper/kube được tính); `peak` = delta live byte cao nhất trong cửa sổ, `total` = tổng byte xin trong cửa sổ; `realloc` tính **bảo thủ** (block mới cấp trước khi block cũ giải phóng). Body/client dựng **trước** cửa sổ và sống **sau** cửa sổ. `LOCK` tuần tự hoá các test trong binary (nextest vốn chạy mỗi test một process). Có test đối chứng dương (8 MiB thấy được; 8 MiB ở thread khác không bị tính).

| Test | Body | Đo hôm nay (peak) | Sàn sau fix | Ngưỡng | Đỏ? |
|---|---|---|---|---|---|
| `error_body_of_64_mib_is_never_buffered` (6A) | 403, 64 MiB | **192,0 MiB** (total 314 MiB) | ≤ 64 KiB + buffer đọc hyper (≤ ~400 KiB) | peak ≤ **4 MiB**, total ≤ **16 MiB** (total chặn kiểu "đọc hết rồi bỏ") | đỏ |
| `sanitize_capped_allocates_only_its_output` (L5) | chuỗi C1 16 MiB, cap 256 | **48,0 MiB** | 1 `String` ≤ 257 ký tự × ≤4 B (+ tăng trưởng) ≈ 1,5 KiB | peak ≤ **4 KiB**, total ≤ **8 KiB** | đỏ |
| `event_text_is_capped_before_it_is_sanitized` (L5) | C1 16 MiB, `MAX_EVENT_MESSAGE_BYTES` | **48,0 MiB** | cửa sổ quét ≤ 4×1024+4 ký tự (≈ 8–25 KiB qua 3 bước) | peak ≤ **64 KiB**, total ≤ **256 KiB** | đỏ |
| `table_c1_heavy_string_cell_is_capped_before_it_is_sanitized` (L5) | cell C1 15 MiB (chuỗi mượn) | **45,0 MiB** | vài KiB | peak ≤ **1 MiB** | đỏ |
| `table_c1_heavy_row_name_costs_at_most_its_own_copy` (L5) | `metadata.name` C1 15 MiB | **60,0 MiB** | bản sao `String` sở hữu (1× body, tồn dư) + vài KiB | peak ≤ **body + 1 MiB** | đỏ |
| `metrics_list_containers_share_one_budget` (L6) | 2000×256 `{}` ≈ 1,7 MiB | **35,5 MiB** | 16 384 × 72 B ≈ 1,1 MiB + Vec | peak ≤ **2 × budget × size_of::<ContainerMetrics>() + 1 MiB** ≈ 3,25 MiB | đỏ |
| `regression_table_huge_cell_array_and_cell_count_stay_bounded` | cell `[0×5M]` + 500k cell thừa | 2,7 KiB | — | ≤ 1 MiB | xanh (regression) |
| `regression_discovery_huge_verbs_and_short_names_stay_bounded` | 1M verbs + 1M shortNames | 1,5 KiB | — | ≤ 1 MiB | xanh |
| `regression_small_2xx_bodies_never_preallocate_the_cap` | bảng ~1 KiB + discovery ~0,3 KiB qua mạng | 42 KiB / 68 KiB | — | ≤ 1 MiB mỗi lời gọi | xanh |
| `regression_events_managed_fields_are_never_materialised` | 40 event × ~45 KiB managedFields ≈ 1,8 MiB | 3,5 MiB (đệm đọc + tăng trưởng Vec) | — | ≤ **3 × body + 1 MiB** | xanh |
| `counting_allocator_sees_only_the_measured_thread` | — | 8 MiB / 112 B | — | đối chứng | xanh |

Nguyên tắc chọn ngưỡng: nằm **giữa** giá trị đo hôm nay và sàn tính được, biểu diễn theo body/cap (không theo hằng ngẫu nhiên), đủ rộng cho tăng trưởng `Vec`/`String` đếm bảo thủ, đủ chặt để mọi bản sao O(body) thừa làm test đỏ. Chuỗi C1 thô (UTF-8 2 byte, JSON hợp lệ không escape) để serde không cấp đệm escape. Tồn dư được nêu rõ: field `String` sở hữu (`metadata.name`, event `message`) tốn 1× độ dài chuỗi — đã bị chặn bởi trần byte body.

### §4 L5 — cap trước sanitize (H1c-2)

```rust
// crates/k8x-kube/src/sanitize.rs  (stub đã commit — kết quả đúng, chi phí sai)
pub const CAP_MARKER: char = '…';
#[must_use] pub fn sanitize_capped(s: &str, max_chars: usize) -> String;
```
- Kết quả = `cap(sanitize_display(s), max_chars)` (≤ max ⇒ nguyên; > max ⇒ `max-1` ký tự đầu + `…`; `max == 0` ⇒ `""`). Đọc tối đa `max_chars + 1` ký tự của `s`, cấp phát O(max_chars), không đếm lại (bộ đếm chạy).
- `table.rs`: `TableCell::visit_str`/`visit_string` ⇒ `sanitize_capped(s, MAX_CELL_CHARS)`; `visit_seq`/`visit_map` ⇒ `sanitize_capped(&buf, MAX_CELL_CHARS)`; `parse_table` row `name` ⇒ `sanitize_capped(n, MAX_ROW_NAME_CHARS)`, column `name`/`description` ⇒ `sanitize_capped(…, MAX_COLUMN_*_CHARS)`. `push_capped` / `push_json_string` / `write_seq` / `write_map`: **bộ đếm ký tự chạy** (không `buf.chars().count()` mỗi lần — O(cap²) ⇒ O(cap)); kết quả byte-identical (test `regression_table_cell_matches_cell_text_for_every_json_shape` pin). `cell_text`/`sanitize_text`/`cap_chars` pub giữ nguyên (có thể uỷ quyền).
- `events.rs::sanitize_event_text(s, max_bytes)` (chữ ký frozen): đặt `W = 4 * max_bytes + 4` ký tự.
  - `s` ≤ W ký tự ⇒ **y hệt hôm nay** (neutralize → `mask_url_userinfo` → `describe::sanitize_text(…, max_bytes)`).
  - `s` > W ký tự ⇒ áp đúng pipeline đó lên tiền tố `P` = W ký tự đầu, **trừ** một authority URL còn mở ở cuối `P` (đã thấy `://`, chưa gặp whitespace/`"`/`'` sau nó) ⇒ che **toàn bộ** phần authority đó thành `***` (lỗi an toàn = che thừa, nhất quán CS-08b-1 M1); nếu kết quả chưa bị cắt theo byte thì **nối marker cắt** (`describe::TRUNCATION_MARKER`).
  - Được thêm helper `pub(crate)` trong `describe.rs` cạnh `mask_url_userinfo` (vd `mask_url_userinfo_open_end`), **không** đổi hành vi `mask_url_userinfo` cho describe.
  - Test pin: `regression_event_text_never_leaks_userinfo_cut_by_a_scan_window` (mật khẩu 100k ký tự, 3 tiền tố), `regression_event_text_of_a_huge_input_equals_that_of_a_prefix`, alloc §3.

### §5 L6 — ngân sách container chung (H1c-2)

```rust
// crates/k8x-kube/src/metrics.rs  (stub hằng số đã commit)
pub const MAX_LIST_SAMPLE_CONTAINERS: usize = 16 * 1024;
```
- Thực thi **trong `impl Deserialize for PodMetricsList`** (test decode trực tiếp bằng `serde_json::from_slice::<PodMetricsList>`): visitor list giữ `remaining` và truyền `DeserializeSeed` cho từng item; `containers` của item decode với trần `min(MAX_SAMPLE_CONTAINERS, remaining)`.
  - item vượt `MAX_SAMPLE_CONTAINERS` khi `remaining ≥ MAX_SAMPLE_CONTAINERS` ⇒ ngữ nghĩa cũ: giữ item, `containers_truncated = true` (⇒ `InvalidResponse`), tiêu `MAX_SAMPLE_CONTAINERS` ngân sách.
  - item có nhiều container hơn `remaining` khi `remaining < MAX_SAMPLE_CONTAINERS` ⇒ **bỏ item đó**, mọi item sau **drain `IgnoredAny`**, `items_truncated = true`.
  - item 0 container luôn vừa (kể cả `remaining == 0`).
- `PodMetrics` decode đơn (`fetch_pod_metrics`) không đổi (không có ngân sách list). Không đổi kiểu wire/pub field. `pod_usage_list` giữ `truncated = list.items_truncated`.
- Chọn 16 384: 2000 pod (trần item) × 8 container — cụm thật (sidecar istio/linkerd 2–4 container) nằm xa dưới; bộ nhớ ≈ 1,1 MiB.

### §6 L2 — echo đã escape (H1c-3)

```rust
// crates/k8x-core/src/echo.rs  (stub đã commit — hôm nay echo thô)
#[must_use] pub fn cancelled_connect_message(context: Option<&str>) -> String;
// None ⇒ "connect to the current context was cancelled"
// Some(c) ⇒ "connect to `<escaped_preview(c)>` was cancelled"
```
- `k8x-app/src/commands.rs::cluster_connect`: closure `cancelled` dùng `k8x_core::echo::cancelled_connect_message(context.as_deref())` (không còn `format!` thô).
- `k8x-kube/src/logs.rs::validate_log_request`: mọi giá trị echo (pod, namespace — cả trong hint `k8x get pods -n …`, container) qua `k8x_core::echo::escaped_preview`; giữ class `K8xError::Config` + field name + chữ "DNS-1123" (test frozen `validation_error_is_usage_class_and_actionable`).

### §7 L1 + L8 (H1c-3)

- `error.rs::map_kube_error`: `kube::Error::Service(_)` ⇒ `K8s { Unknown, reason: "request failed", hint: <hint reachability hiện có> }`; `kube::Error::Auth(_)` ⇒ `K8s { Unknown, reason: "authentication failed", hint: tĩnh (vd "credentials were rejected or the exec plugin failed — re-run the cluster's login command, then reconnect") }`; nhánh `other` còn lại ⇒ `reason = sanitize_capped(&other.to_string(), 160)`. Sửa comment ("URL/host only — no bodies" không đúng). Được thêm test vào `mod tests`. **Giữ biến thể `K8s{Unknown}`** (không đổi kind IPC; CS-18b dùng `auth/mod.rs` riêng).
- `resources.rs::pod_row`: `status` ⇒ `sanitize_capped(raw, MAX_POD_STATUS_CHARS)` (64); `name`, `namespace`, `ip`, `node` ⇒ `sanitize_capped(…, MAX_POD_TEXT_CHARS)` (253); fallback `<unnamed>` giữ. Hằng số stub đã commit. Identity của watch là `uid` (`pod_table.rs`), không bị ảnh hưởng.

### §8 L3 — `InspectorEvents` dưới StrictMode (H1c-4)

- Không đổi props/testid/copy/in-flight contract CS-H1 §5. Sửa bằng một trong hai: (a) cleanup unmount reset `inFlightRef = false`, `pendingReloadRef = false`, `prevLoadRef = null` (mount lại ⇒ load mới), hoặc (b) theo dõi **id request đang bay** (`inFlightReqRef`) thay cho cờ boolean — kết quả của request đã bị supersede vẫn bị bỏ nhưng không giữ khoá in-flight.
- Test `InspectorEvents.strictmode.test.tsx`: mount dưới `<StrictMode>` hiển thị list (≤ 2 lần `loadEvents` cho mount kép); Refresh sau khi xong ⇒ +1; Refresh ×3 khi đang chờ ⇒ 0 call thêm, xong ⇒ đúng 1 follow-up.

## Threat model (Zone B)

| # | Tài sản / mối đe doạ | Nguồn | Kiểm soát | Tồn dư |
|---|---|---|---|---|
| 1 | Bộ nhớ/thời gian qua body lỗi 4xx/5xx (64 MiB, treo) | API server / aggregated API / metrics-server / proxy độc | §1: ≤ 64 KiB + 1, dừng poll, phân loại theo HTTP status | `Api::get`/`Api::list`/watcher/log/`/version` vẫn qua kube (§20.8) |
| 2 | Spoof phân loại qua body lỗi (`code` lệch, `reason` độc) | như trên | `code` = HTTP status; body lệch ⇒ bỏ; `reason` qua `status_reason_token`; `message` không bao giờ giữ | — |
| 3 | Rò body lỗi qua log | kube `handle_api_errors` `debug` | 4 đường §1 không còn qua `handle_api_errors` | đường §20.8 vẫn có thể log (CS-08a M2) |
| 4 | Khuếch đại decode 2xx (C1 → U+FFFD, container list) | cluster | §4 cap trước sanitize; §5 ngân sách chung | chuỗi sở hữu 1× body |
| 5 | Rò token exec plugin / chèn escape qua lỗi transport | exec plugin stdout/stderr, middleware | §7 lý do tĩnh `Service`/`Auth`; tóm tắt khác qua bộ lọc + 160 ký tự | tóm tắt transport còn lộ URL/host (đã có từ CS-02) |
| 6 | Chèn escape terminal vào CLI (`k8x get pods`) qua `pods/status`, IP, node | API server / kubelet bị chiếm | §7 `pod_row` qua bộ lọc chung | — |
| 7 | Echo input IPC/CLI thô | WebView / CLI arg | §6 `escaped_preview` | — |
| 8 | Mất cập nhật UI (DoS chức năng) dưới StrictMode | dev build / tương lai concurrent features | §8 | — |
| 9 | Che URL userinfo bị cắt bởi cửa sổ quét | event message | §4 authority mở ⇒ che toàn bộ | che thừa (an toàn) |

## Test map

| Mục | Test (đỏ ở `[red]` trừ khi ghi "regression") |
|---|---|
| §1 | `error_body_cap.rs`: 4 `*_error_body_is_capped_not_awaited`, `status_body_over_the_cap_is_classified_by_the_http_status_alone`, `body_code_never_overrides_the_http_status`, `metrics_details_over_the_cap_are_never_decoded`; regression `error_body_cap_is_64_kib`, `regression_small_status_body_keeps_its_reason_token`, `regression_status_body_exactly_at_the_cap_is_still_decoded`, `regression_metrics_not_found_details_survive_the_capped_read`, `regression_non_json_error_body_is_classified_by_the_http_status`; alloc `error_body_of_64_mib_is_never_buffered` |
| §3/§4 | alloc `sanitize_capped_allocates_only_its_output`, `event_text_is_capped_before_it_is_sanitized`, `table_c1_heavy_string_cell_is_capped_before_it_is_sanitized`, `table_c1_heavy_row_name_costs_at_most_its_own_copy`; regression `regression_sanitize_capped_equals_sanitize_then_cap`, `regression_event_text_never_leaks_userinfo_cut_by_a_scan_window`, `regression_event_text_of_a_huge_input_equals_that_of_a_prefix`, alloc `regression_table_huge_cell_array_*`, `regression_discovery_huge_*`, `regression_events_managed_fields_*`, `regression_small_2xx_bodies_never_preallocate_the_cap` (§1), đối chứng `counting_allocator_*` |
| §5 | `metrics_list_container_budget_is_shared_across_items`, `metrics_usage_list_over_the_container_budget_is_truncated`, alloc `metrics_list_containers_share_one_budget`; regression `regression_per_item_container_cap_keeps_its_semantics_under_the_budget` |
| §6 | `log_request_validation_echoes_names_escaped_and_capped`, `echo_connect.rs::hostile_context_names_are_escaped_and_capped`; regression `regression_plain_invalid_log_names_are_still_shown`, `regression_plain_context_names_are_echoed_unchanged` |
| §7 | `service_and_auth_errors_get_a_static_reason`, `other_transport_summaries_are_sanitized_and_capped`, `pod_row_text_fields_go_through_the_shared_sanitizer`; regression `regression_plain_pod_row_values_are_unchanged` |
| §8 | UI `InspectorEvents.strictmode.test.tsx` (3 đỏ) |
| review | O(cap²) → O(cap) trong `push_capped`/`write_seq`/`write_map` (không đo được bằng allocation) |

Tổng ở `[red]` (đo thật, `cargo nextest run --workspace`): Rust **434 chạy, 414 xanh, 20 đỏ** (mọi đỏ thuộc 4 file mới/bỏ ignore, đỏ đúng lý do: timeout / giá trị đo / chuỗi chưa lọc); UI file mới **3 test, 3 đỏ** (kẹt loading).

## Evidence plan (`docs/agent/04-evidence.md`)

- **EVD-cs-h1c-1:** log `cargo nextest run -p k8x-kube --locked -E 'binary(alloc_amplification)' --no-capture --no-fail-fast` trước/sau (dòng `measured: peak … total …` từng test) — bảng before/after.
- **EVD-cs-h1c-2:** log `error_body_cap` (thời gian từng test < 3 s) + `just check`, `just ui-check`, `BASE_REF=ai/cc/p1-integration just guard` (dự kiến chỉ các finding `unsafe` của `alloc_amplification.rs` + bỏ `#[ignore]` ⇒ `integrity-ack`).
- **EVD-cs-h1c-3:** UI — ảnh Inspector (mock, dev server StrictMode) hiển thị danh sách events sau khi mở + sau Refresh; hoặc "manual check needed" + quy trình như CS-08b.
- **EVD-cs-h1c-4:** `just kind-up && just it "-E 'binary(error_body_cap) | binary(pod_metrics) | binary(resource_table) | binary(discovery) | binary(pod_events)'"` (đường thật qua `Client::send`).

## Câu hỏi mở (không chặn — mặc định = phương án đã freeze)

- **Q1** `Service` ⇒ `"request failed"` tĩnh làm mất chẩn đoán "connection refused / dns error" trong `reason`. Mặc định: **tĩnh** (yêu cầu review; hint reachability vẫn hướng dẫn). Follow-up khả dĩ: phân loại lỗi connector đã biết thành token tĩnh (`connection refused`, `dns error`, `tls error`) bằng downcast — change riêng.
- **Q2** `MAX_LIST_SAMPLE_CONTAINERS = 16 384`, bỏ item vượt ngân sách + truncate list (không đánh dấu item `InvalidResponse`). Mặc định giữ.
- **Q3** `code` trong body lệch HTTP status ⇒ bỏ **toàn bộ** body (kể cả `details.group`). Mặc định giữ — lệch = proxy/độc; HTTP status là nguồn đáng tin.
- **Q4** Cửa sổ quét events `W = 4 × max_bytes + 4` ký tự. Mặc định giữ (≈ 4 100 ký tự cho message 1 KiB).
- **Q5** Sanitize cả `name`/`namespace` của `PodRow` (không chỉ `status`). Mặc định **có** — cùng lớp chèn escape CLI; tên hợp lệ DNS-1123 không đổi.
- **Q6** `http <code>` khi body lỗi vượt 64 KiB dù có `reason` hợp lệ (vd `Forbidden` kèm message dài). Mặc định giữ — server thật trả `Status` vài trăm byte.
