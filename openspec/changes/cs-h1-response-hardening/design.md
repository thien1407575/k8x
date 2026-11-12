# CS-H1 — Design: response hardening

- **Zone:** **B** (`crates/k8x-kube/src/{error,metrics,table,discovery,events,logs,describe,sanitize}.rs`, `crates/k8x-core/src/echo.rs`, `crates/k8x-app/src/{commands,logs,metrics,discovery,inspect}.rs`) + **C** (`ui/**`, docs). **Không Zone A.** Không có bước "Claude-only".
- **Implementer:** **OpenCode (Sonnet-tier)**, hai bước tuần tự **H1a → H1b** (tasks.md). Escalate Claude sau 2 lần CI đỏ. `security-reviewer` bắt buộc trước merge (Zone B: decode body untrusted, chuỗi lỗi IPC).
- **Base:** `ai/cc/p1-integration` @ `65760a8`. **Deps mới: không** (6A cần duyệt — §6).
- **Gate (DECISIONS #28):** trước H1a: `feature.md` + `design-review.md` APPROVED; trước H1b (chạm `ui/`): thêm `ui-ux.md` + `design-review.md` APPROVED lại. Hành vi UI đã pin trong test = frozen; ui-ux chỉ còn: có hiển thị gì khi Refresh bị gộp (khuyến nghị: không — giữ nút như CS-08a).
- **Phải land trước** CS-17 Bước B và CS-13a-2 (hai change nối caller UI).

## Sự thật đã kiểm (planner, mã nguồn thật)

1. kube-client 5.0.0 `handle_api_errors` (`client/mod.rs:579`): 4xx/5xx ⇒ `res.into_body().collect()` **không trần**, rồi `serde_json::from_str::<Status>`; body không phải JSON ⇒ `Status::failure(text, "Failed to parse error data")` — tức `reason` = `"Failed to parse error data"` (có dấu cách ⇒ bị §1 loại) và `message` = cả body. `tracing::debug!` in `Status`/text. `request_stream` gọi `handle_api_errors` trước khi trả reader ⇒ `take(cap+1)` chỉ chặn được 2xx.
2. `kube::client::Body` implement `http_body::Body` (`poll_frame`); `Client::send(Request<Body>) -> Response<Body>` là pub. Gọi `poll_frame` cần trait `http_body::Body` trong scope ⇒ cần `http-body` (đã có trong `Cargo.lock` qua kube — **không thêm crate mới, chỉ thêm cạnh phụ thuộc trực tiếp**) hoặc `http-body-util`. Đây là quyết định của maintainer (§6).
3. `kube::Error::SerdeError(serde_json::Error)`: Display = `"Error deserializing response: invalid type: string \"<giá trị trong body>\" …"` — nhánh fallback của `map_kube_error` (cắt 160 ký tự) đang echo mảnh body (test `decode_errors_never_echo_body_fragments`). Đường `Api::get` (pod GET của describe/metrics) sinh lỗi này.
4. `serde_json` không bật `preserve_order` ⇒ fixture `json!(…)` của test discovery serialize khoá theo **alphabet**: `apiVersion, items, kind, metadata` (items **trước** kind) và `freshness, resources, version` (resources **trước** version). Toàn bộ test discovery frozen đang chạy qua nhánh "out-of-order" ⇒ **không được bỏ** các nhánh đó, chỉ được thay đệm `Value` bằng đệm kiểu hẹp có trần.
5. `Value` object = `BTreeMap` (khoá sắp xếp, trùng khoá: giữ cái sau) ⇒ `cell_text(&Value)` in object theo khoá đã sắp xếp. Không test frozen nào có cell object nhiều khoá (`resource_table.rs` chỉ có string/number/null).
6. Số: `serde_json::Number` Display (`1e21`, `-0.0`, `18446744073709551615`) — writer streaming phải format f64 qua `Number::from_f64(v)` rồi `to_string()` (không `f64::to_string`) để khớp `cell_text`.
7. jiff `Timestamp` Display: RFC 3339 UTC `Z`, phần lẻ giây cắt số 0 thừa (`…30.500Z` → `…30.5Z`, `.000000000Z` → bỏ) — đã dùng sẵn ở `table.rs` (`created_at`) và `events.rs`.
8. `k8x-app` không có test target (`autotests = false`, tauri#14580) ⇒ helper echo phải nằm ở crate có test (`k8x-core`).
9. Bộ nhớ khuếch đại **không quan sát được** từ test an toàn (không có hook allocator; `unsafe` bị cấm). Test đỏ chỉ dùng **phân biệt chức năng** (phần tử sai kiểu sau trần, field không đọc sai kiểu, đếm `deserialize_any` vs `deserialize_ignored_any` bằng Deserializer tổng hợp). Phần còn lại là test `regression_*` (xanh từ đầu, giữ hành vi) + review code.

## Frozen interfaces (stub đã commit ở `[red]`; doc comment trong file = contract đầy đủ)

### §1 `Status.reason` — `crates/k8x-kube/src/error.rs`

```rust
pub const MAX_STATUS_REASON_LEN: usize = 64;
/// Some(reason) iff reason matches ^[A-Za-z]{1,64}$ ; else None.
#[must_use]
pub fn status_reason_token(reason: &str) -> Option<&str>;
```

- `map_kube_error`, nhánh `Api(status)`: `reason = status_reason_token(&status.reason).map_or_else(|| format!("http {}", status.code), str::to_owned)`.
- Nhánh **410** của `table.rs::table_api_error`: token hợp lệ ⇒ giữ; rỗng **hoặc** không hợp lệ ⇒ `"Expired"` (đúng module contract "reason: Expired"; xem Q1).
- Nhánh 401/403 của `logs.rs` (CS-04): như `map_kube_error` (`http <code>`).
- **Bổ sung của planner (cùng lớp lỗi rò):** `kube::Error::SerdeError(_)` và `kube::Error::FromUtf8(_)` ⇒ `K8s { Unknown, reason: "invalid response", hint: tĩnh }` — không bao giờ Display của serde. Các biến thể transport khác giữ nguyên (tóm tắt ≤ 160 ký tự, xem Q2).
- `pod_table::refine_selector_error` so `reason == "BadRequest"` — vẫn đúng (token hợp lệ).

### §2 Khuếch đại khi decode

**Metrics** — `crates/k8x-kube/src/metrics.rs`

```rust
pub const MAX_SAMPLE_CONTAINERS: usize = 256;
pub struct PodMetrics { /* … */ pub containers: Vec<ContainerMetrics>, pub containers_truncated: bool }
```

- `PodMetricsList.items`: bounded `SeqAccess` — tối đa `MAX_POD_METRICS_ITEMS` phần tử được decode; phần tử thứ `MAX+1` trở đi **drain bằng `IgnoredAny`** (không decode, kể cả sai kiểu) ⇒ list `truncated = true`. Được thêm field private/pub vào `PodMetricsList` (không phải wire).
- `PodMetrics.containers`: tương tự với `MAX_SAMPLE_CONTAINERS`; vượt ⇒ `containers_truncated = true` ⇒ mẫu đó là `InvalidResponse` ở cả `pod_usage_of` và `usage_summary_of` (không bao giờ tổng một phần). Gợi ý: `#[serde(from = "RawPodMetrics")]` + `BoundedVec` (đã có mẫu ở `table.rs`) — implementer chọn.
- `ContainerMetrics.usage`: chỉ đọc `cpu` / `memory`; khoá khác (mọi kiểu JSON) bỏ qua bằng `IgnoredAny`. Giá trị: string ⇒ chính nó; `null`/vắng ⇒ "không có"; kiểu khác ⇒ "có nhưng không parse được" (vd `Some(String::new())`). Được đổi kiểu field `usage` (không phải wire, test không dùng trực tiếp) — vd `SampleUsage { cpu: Option<String>, memory: Option<String> }`.
- Giữ nguyên `decode_capped` (trần byte + timeout) và đường `request_stream`.

**Table** — `crates/k8x-kube/src/table.rs`

```rust
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TableCell(pub Option<String>);
impl<'de> Deserialize<'de> for TableCell { /* capped compact-JSON writer */ }
```

- `RawRow.cells: BoundedVec<TableCell, MAX_TABLE_COLUMNS>`; `parse_table` dùng `TableCell.0` thay cho `cell_text(&Value)`.
- Writer: `null` ⇒ `None`; string ⇒ `sanitize_text` (bộ lọc chung §3); bool/số (số qua `serde_json::Number`); array/object ⇒ JSON compact (string bên trong escape như `serde_json`), rồi sanitize; khoá object theo **thứ tự tài liệu** (lệch có chủ đích với `cell_text(&Value)` chỉ ở object nhiều khoá chưa sắp xếp/khoá trùng — `cell_text` pub giữ nguyên cho test cũ). Đệm tối đa `MAX_CELL_CHARS + 1` ký tự; khi đầy, **mọi phần tử lồng còn lại drain bằng `IgnoredAny`**; kết quả = cap như `cell_text` (… marker).
- `RawColumn.priority`: visitor chỉ số — số nguyên ⇒ `> 0` bão hoà `u32`, ngược lại 0; float/string/array/object/null ⇒ 0 (drain `IgnoredAny`); không bao giờ lỗi trang.
- `RawListMeta.remaining_item_count`: số nguyên ≥ 0 ⇒ bão hoà `u32`; mọi thứ khác ⇒ `None`.
- Không còn `serde_json::Value` trong các kiểu `Raw*` của `table.rs` (`cell_text(&Value)` pub vẫn còn).

**Discovery** — `crates/k8x-kube/src/discovery.rs` (không đổi API pub)

- Không còn `serde_json::Value` ở bất kỳ đâu trong đường parse (cả 3 nhánh out-of-order: `items` trước `kind`, `versions` trước `metadata`, `resources` trước `version`).
- Entry resource = struct hẹp, **lenient từng field**: sai kiểu ⇒ chỉ entry đó bị bỏ (đếm `skipped`), không bao giờ lỗi tài liệu (giữ `invalid_entries_are_skipped_and_counted_never_echoed`). `verbs`/`shortNames`/`categories` đọc bằng visitor lọc-có-trần (giữ tối đa N hợp lệ đã dedupe, phần còn lại drain), giữ đúng quy tắc §parse 4.
- `items` trước `kind`: đề xuất **2 lượt** (lượt 1 chỉ đọc `kind` top-level, mọi thứ khác `IgnoredAny`; lượt 2 parse thật khi đã biết kind) — tốn thời gian CPU, không tốn bộ nhớ; kind legacy + `items` hình dạng bất kỳ ⇒ vẫn `aggregated discovery unsupported`.
- `versions`/`resources` sớm: đệm **kiểu hẹp**, tổng ≤ `MAX_DISCOVERY_RESOURCES + 1` entry mỗi tài liệu; vượt ⇒ `truncated` như hiện tại.

**Events** — `crates/k8x-kube/src/events.rs`

- Item decode thành struct hẹp (chỉ các field `events_of` đọc: `metadata.creationTimestamp`, `involvedObject.{kind,name,namespace,fieldPath}`, `type`, `reason`, `message`, `count`, `series.{count,lastObservedTime}`, `firstTimestamp`, `lastTimestamp`, `eventTime`, `source.{component,host}`, `reportingComponent`, `reportingInstance`); mọi field khác `IgnoredAny`. Dựng `Event` tối giản từ struct hẹp rồi gọi `events_of(&List<Event>, …)` (chữ ký frozen giữ nguyên). Field ĐƯỢC đọc mà sai kiểu ⇒ `invalid events response` như hiện tại.

**Comment sai phải sửa (6B):** `metrics.rs` (module doc §Network + `decode_capped` "Nothing here reaches `tracing`"), `discovery.rs` ("Bounded reads only"), `table.rs` (§list), `events.rs` (comment "never an unbounded Vec/Value tree", "Nothing here reaches tracing"), `log_stream.rs`/`describe.rs` nếu có câu tương tự. **Không dán một câu chung** — mỗi comment phải nói đúng đường đọc THẬT của module đó (ipc-contract §20.3):
- đường `request_stream` (metrics sample/list, discovery, table, events): *"2xx bodies are read with a hard byte cap and decoded with element caps; 4xx/5xx bodies are read by kube-client (`handle_api_errors`) before we see them — bounded only by the call timeout, and logged by kube at `debug`."*
- đường `Api::get`/`Api::list`/`log_stream` (pod GET trong `describe.rs`, `metrics.rs::pod_usage`, `log_stream.rs::pod_containers`; `resources.rs`; `logs.rs`): *"no k8x byte cap — bounded by the call timeout only; kube logs the whole body at `warn` on a decode error (CS-08a M2)."* — đừng viết "never `Api::get`" ở module có dùng `Api::get` (vd `metrics.rs` module doc phải nói rõ: metrics bodies qua `request_stream`, pod spec qua `Api::get`).
- Mọi câu "Nothing here reaches `tracing`" ⇒ "k8x never traces bodies; kube-client may (see above)".

### §3 Bộ lọc ký tự chung — `crates/k8x-kube/src/sanitize.rs` (mới)

```rust
pub const REPLACEMENT_CHAR: char = '\u{FFFD}';
#[must_use] pub fn neutralize_char(c: char) -> char;
#[must_use] pub fn sanitize_display(s: &str) -> String;
```

Tập ký tự (hợp của brief + tập `events` hiện có — không làm thoái lui events):

| Nhóm | Code point | → |
|---|---|---|
| ngắt dòng / tab | `\t \n \r`, U+2028, U+2029 | `' '` |
| C0 khác, DEL, C1 | `char::is_control` | U+FFFD |
| bidi | U+061C, U+200E, U+200F, U+202A–U+202E, U+2066–U+2069 | U+FFFD |
| vô hình / format | U+00AD, U+034F, U+115F, U+1160, U+180E, U+200B–U+200D, U+2060–U+2064, U+206A–U+206F, U+3164, U+FEFF, U+FFA0 | U+FFFD |
| variation selector | U+FE00–U+FE0F, U+E0100–U+E01EF | U+FFFD |
| tag (ASCII smuggling) | U+E0000–U+E007F | U+FFFD |

- `describe::sanitize_text`, `table::sanitize_text` (+ `cell_text`, `TableCell`), `events::sanitize_event_text` (giữ bước mask URL userinfo + cap) **uỷ quyền** cho `neutralize_char` — một nguồn duy nhất. `metrics`: không có text tự do (tên đã validate DNS-1123, timestamp đã chuẩn hoá §5) ⇒ không cần.
- **U+2028/2029 → `' '` (không phải U+FFFD như brief):** chúng là ký tự ngắt dòng, xử lý như `\n` (Rust đổi `\n` → space); test frozen `pod_events.rs` (`"a\u{2028}b\u{2029}c"` → `"a b c"`) giữ nguyên. Không mất an toàn (không còn ngắt dòng hiển thị).
- **UI** `ui/src/lib/logs/text.ts::sanitizeLogText`: cùng tập; U+2028/2029 → U+FFFD (UI đổi `\n` → U+FFFD — nhất quán với chính nó). Ký tự astral (tag, VS supplement) là **cặp surrogate** ⇒ thay cả cặp bằng **đúng một** U+FFFD, không để surrogate lẻ; emoji astral thường giữ nguyên; surrogate lẻ có sẵn trong input: giữ như hiện tại.
- **Chi phí UX (chấp nhận):** emoji có VS16 (❤️ → ❤�), chuỗi ZWJ (👨‍👩‍👧 → 👨�👩�👧), ZWNJ trong chữ Ba Tư/Ấn hiển thị U+FFFD. Dữ liệu cluster (tên, message, label) hiếm khi cần các ký tự này; an toàn hiển thị ưu tiên hơn. Follow-up khả dĩ: allowlist emoji trong ngữ cảnh không phải định danh.

### §4 Echo đã escape — `crates/k8x-core/src/echo.rs` (mới)

```rust
pub const MAX_ECHO_CHARS: usize = 64;
#[must_use] pub fn escaped_preview(s: &str) -> String;        // first 64 chars, each char::escape_default
#[must_use] pub fn not_connected_message(cluster_id: &str) -> String; // "cluster `<escaped_preview>` is not connected"
```

Call site phải đổi (H1b): `commands.rs` ×5, `logs.rs` ×3, `metrics.rs` (`connected` + thay `echo()` bằng `escaped_preview`), `discovery.rs` (`connected`), `inspect.rs` (2 chỗ; bỏ `preview()` riêng). Tuỳ chọn: `events.rs::invalid_name` dùng `escaped_preview`. Id thường (`prod-eu-west`) ⇒ chuỗi y hệt hiện tại (fixture UI không đổi).

### §5 LOW nhỏ

- **Metrics L1** (H1a): container **có trong mẫu** mà figure `cpu`/`memory` vắng hoặc không parse được ⇒ tổng figure đó = `None` (pod và list row); container **vắng khỏi mẫu** ⇒ như cũ (không góp, tổng các row còn lại — semantics CS-17 frozen).
- **Metrics L2** (H1a): `MetricsSample::Available.timestamp` = `Timestamp::to_string()` (UTC, chuẩn hoá) thay cho chuỗi thô.
- **Metrics L3** (H1a): mẫu ở tương lai quá `STALE_AFTER_SECS` (300 s) ⇒ `InvalidResponse`; ≤ 300 s ⇒ như cũ (tuổi 0).
- **`RefreshGate` L4** (H1b, `ui/src/lib/metrics/usage.ts`): `floorMs` không hữu hạn (`NaN`, `±Infinity`) ⇒ `USAGE_REFRESH_FLOOR_MS` (`Number.isFinite`); số hữu hạn nhỏ hơn ⇒ kẹp lên như cũ.
- **Discovery throttle** (H1b): `DiscoveryCache::try_force_refresh(id, now) -> bool` + `DISCOVERY_MIN_FORCED_REFRESH = 10 s` (stub đã commit; contract trong doc comment). `k8x-app/discovery.rs`: `resource_discover(refresh=true)` bị throttle ⇒ xử lý như `refresh=false` (hit ⇒ trả cache; miss ⇒ fetch — miss không bao giờ bị throttle); retry unknown-GVR của `resource_list_table` bị throttle ⇒ trả nguyên lỗi `NotFound "resource type not found"`. Reconnect không reset throttle (reconnect = cache miss thường).
- **Events in-flight** (H1b, `InspectorEvents.tsx`): khi một load events đang chờ, đổi `reloadToken` (Refresh) **không** gọi `loadEvents` thêm; ghi nhớ và chạy **đúng một** load tiếp theo khi load đang chờ xong (gộp nhiều lần Refresh). Retry (chỉ hiện khi lỗi, `load` xoá lỗi ⇒ nút biến mất) giữ nguyên. Nút Refresh của `InspectorView` giữ hành vi CS-08a (không disable theo events — tránh đụng test frozen `InspectorView.test.tsx`).
- **Slow-loris pha body**: test regression cho metrics (pod + list), table, events, discovery (server gửi header rồi nhỏ giọt 1 byte/100 ms) — xanh từ đầu, giữ hành vi.

### §6 Trần body lỗi (CS-17 M1, CS-13a M1) — chờ maintainer

- **(A) đọc body lỗi có trần** (khuyến nghị dài hạn): thay `request_stream` bằng `Client::send(req.map(Body::from))` trong một helper dùng chung (`discovery.rs::fetch_capped` + `metrics.rs::decode_capped` + `events.rs`) — status 2xx ⇒ đọc frame qua `std::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx))` có trần như hiện tại; 4xx/5xx ⇒ đọc tối đa 64 KiB, parse `Status` nếu là JSON hoàn chỉnh, nếu không ⇒ `Status` dựng từ HTTP code (không message); không tracing. Cần **dependency trực tiếp `http-body`** (crate đã có trong `Cargo.lock` qua kube) hoặc `http-body-util` — **maintainer quyết** (rules: không thêm dependency). Vẫn đi qua middleware của kube (auth/retry). Không Zone A (`client.rs` không đổi).
  - Test: `crates/k8x-kube/tests/error_body_cap.rs` (4 test, server trả 403 + `Content-Length` 64 MiB rồi treo) — **`#[ignore = "pending maintainer decision: http-body-util (CS-H1 item 6A)"]`**. Justification integrity (rules 00 §Scope): test viết trước cho một biến thể chưa được duyệt; không tính là đỏ; implementer **chỉ** bỏ `#[ignore]` trong cùng commit thêm dependency sau khi maintainer duyệt. PR cần label `integrity-ack`.
- **(B) không dependency (implementer làm trong H1a):** sửa mọi comment sai (§2 cuối), ghi giới hạn chính xác vào module docs + ipc-contract §20.3 (planner đã viết §20.3). Rủi ro tồn dư: body lỗi chỉ bị chặn theo thời gian (timeout 10–30 s), không theo byte; kube log `debug` (chưa có subscriber trong k8x — khi thêm subscriber PHẢI lọc `kube_client` về `error`/`off`, như CS-08a M2).

## Superseded tests

Đã rà mọi test frozen ràng buộc hành vi bị đổi; **không test nào bị supersede**:

| Test frozen | Ràng buộc | Quyết định |
|---|---|---|
| `pod_events.rs::sanitize_event_text_neutralises_controls_bidi_and_zero_width` | U+180E, U+2060–2064 → U+FFFD; U+2028/2029 → space | Giữ: tập chung = hợp (gồm 180E, 2060–2064); 2028/2029 → space ở mọi module Rust |
| `resource_table.rs::sanitize_text_neutralizes_controls_and_bidi_only` | text thường giữ nguyên; danh sách control/bidi → U+FFFD | Giữ: không có ký tự nào bị đổi ngược; tên test "only" không còn chính xác nhưng assert vẫn đúng |
| `resource_table.rs::cell_text_*` | `cell_text(&Value)` pub | Giữ nguyên hàm; `TableCell` là đường decode mới |
| `describe.rs::sanitize_text_*`, `text.test.ts` | control/bidi/ANSI; "unicode verbatim" dùng 🚀/日本/ö | Giữ: không chứa ký tự bị thêm vào tập |
| `pod_metrics.rs::stale_and_future_samples` | tương lai +5 s → Available tuổi 0 | Giữ: L3 chỉ chặn > 300 s |
| `pod_metrics.rs::invalid_samples_are_invalid_response` | cpu "lots" ⇒ row cpu `None` (không assert tổng) | Giữ: L1 chỉ thêm tổng `None` |
| `pod_metrics.rs` timestamp `"…Z"` dạng chuẩn | `timestamp` trong `Available` | Giữ: chuỗi chuẩn hoá trùng chuỗi thô |
| `discovery.rs` (toàn bộ, fixture khoá sắp xếp) | nhánh out-of-order | Giữ: thay đệm `Value` bằng đệm hẹp, không bỏ nhánh |
| `InspectorView.test.tsx` Refresh disabled khi describe loading | nút Refresh | Giữ: in-flight cap nằm trong `InspectorEvents`, không disable nút |
| `pod_metrics.rs` 404 `"Failed to parse error data"` (fixture `classify_metrics_error`) | phân loại theo code | Giữ: `classify_metrics_error` không dùng `reason` |

## Threat model (Zone B)

| # | Tài sản / mối đe doạ | Nguồn | Kiểm soát (change này) | Tồn dư |
|---|---|---|---|---|
| 1 | Bộ nhớ app (DoS) qua body 2xx < trần nhưng nở ra khi decode | API server / aggregated API / metrics-server / CRD độc | bounded `SeqAccess` + `IgnoredAny`; writer cell có trần; struct hẹp; không `Value` | Chuỗi đơn lẻ vẫn tỉ lệ 1:1 với body (đã có trần byte) |
| 2 | Bộ nhớ/thời gian qua body **lỗi** 4xx/5xx | như trên | (B) timeout; (A) chờ maintainer | Đọc không trần tới timeout — ghi ở §20.3 |
| 3 | Spoof/terminal-injection qua `Status.reason`, chuỗi serde | server | `status_reason_token`; lỗi decode tĩnh | Tóm tắt lỗi transport ≤160 ký tự (URL/host) — Q2 |
| 4 | Spoof hiển thị / ASCII smuggling (tag chars) tới người dùng và sau này MCP/LLM | dữ liệu cluster | bộ lọc chung Rust + UI | Emoji ZWJ/VS16 hiển thị U+FFFD (UX) |
| 5 | Echo input IPC (bidi/ANSI/rất dài) | WebView/caller | `escaped_preview` ≤64 ký tự | — |
| 6 | Khuếch đại request (discovery ép liên tục, spam Refresh events) | UI/caller | throttle 10 s/cluster; 1 in-flight events | Lỗi khác vẫn retry thủ công |
| 7 | Rò body qua log | kube-client `debug`/`warn` | không subscriber; không tracing body trong k8x | Khi thêm subscriber phải lọc `kube_client` (CS-08a M2) |

## Test map

| Mục | Test (đỏ ở `[red]` trừ khi ghi "regression") |
|---|---|
| §1 | `status_reason_token_accepts_only_short_ascii_letter_tokens`, `map_kube_error_echoes_only_valid_reason_tokens`, `decode_errors_never_echo_body_fragments`, `table_gone_reason_is_a_token_or_expired`, `table_and_events_errors_never_echo_an_invalid_reason` |
| §2 metrics | `metrics_list_items_beyond_the_cap_are_skipped_not_decoded`, `metrics_list_item_with_too_many_containers_is_invalid_but_the_list_survives`, `metrics_sample_containers_are_capped_during_decode`, `metrics_usage_reads_only_cpu_and_memory_of_any_shape` |
| §2 table | `table_cell_is_decoded_by_a_capped_writer_that_drains_past_the_cap` (Deserializer tổng hợp 1 M phần tử: `deserialize_any` ≤ `MAX_CELL_CHARS`); regression `regression_table_cell_matches_cell_text_for_every_json_shape`, `regression_hostile_table_cells_and_numbers_under_the_cap` |
| §2 discovery | regression `regression_hostile_discovery_entries_under_the_cap`, `regression_discovery_out_of_order_fields_are_still_parsed` (không có phân biệt chức năng — review code: không `Value`) |
| §2 events | `events_decode_skips_fields_it_never_reads`; regression `regression_events_fetch_cap_and_list_identity` |
| §3 | `shared_sanitizer_neutralizes_invisible_and_control_characters`, `describe_table_and_events_apply_the_same_character_policy`; UI `text.invisible.test.ts` (37 đỏ + 2 regression) |
| §4 | `crates/k8x-core/tests/echo.rs` (3 đỏ + 1 regression); call site `k8x-app` = review |
| §5 | `l1_present_but_unparseable_quantity_makes_the_total_unknown`, `l2_sample_timestamp_is_returned_normalized`, `l3_far_future_sample_is_invalid_response`, `forced_discovery_refresh_is_throttled_per_cluster`; regression `regression_l1_container_absent_from_the_sample_still_sums_the_others`, `regression_slow_metrics_body_times_out`, `regression_slow_table_events_and_discovery_bodies_time_out`; UI `usage.hardening.test.ts` (2 đỏ + 1), `InspectorEvents.inflight.test.tsx` (1 đỏ + 1) |
| §6A | `error_body_cap.rs` (4, `#[ignore]`) |

Tổng ở `[red]`: Rust 397 chạy (377 xanh, **20 đỏ**, 4 ignored); UI 3 file mới 44 test (**40 đỏ**).

## Câu hỏi mở (không chặn — mặc định = phương án đã freeze)

- **Q1** 410 với `reason` không hợp lệ: `"Expired"` (mặc định — khớp module contract) hay `"http 410"` như brief? Mặc định **`Expired`** — adapter mock UI (`ui/src/lib/api.ts:881`) và test `api.discovery.test.ts:121` đã dùng `reason: "Expired"` cho 410; nếu chọn `http 410` thì đổi assert ở `response_hardening.rs::table_gone_reason_is_a_token_or_expired` (planner) + nhánh 410 `table.rs`.
- **Q2** Tóm tắt lỗi transport (nhánh `other` của `map_kube_error`, ≤160 ký tự) có nên qua bộ lọc §3 không? Mặc định: **có** nếu implementer thấy cần trong H1a (thay đổi nhỏ, không test); không chặn.
- **Q3** (maintainer) 6A: cho phép dependency trực tiếp `http-body` (khuyến nghị — chỉ trait, đã có trong lock) hay `http-body-util`? Mặc định: **chưa** — làm (B).
- **Q4** Có muốn test bộ nhớ thật (allocator đếm byte, cần `unsafe impl GlobalAlloc` trong một file test + `// SAFETY:`) để biến các test regression amplification thành đỏ thật? Mặc định: **không** (rules cấm `unsafe` nếu chưa duyệt).
- **Q5** `MAX_SAMPLE_CONTAINERS = 256` (mẫu vượt ⇒ `InvalidResponse`) — đủ rộng cho pod thực tế; mặc định giữ.
