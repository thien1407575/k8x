# CS-H1c — Trần body lỗi (6A) + đo khuếch đại bộ nhớ + follow-up security review CS-H1

## Why

- **6A (CS-17 M1, CS-13a M1):** kube-client `handle_api_errors` đọc body 4xx/5xx **không trần** trước khi `request_stream` trả về; CS-H1 chỉ ghi tài liệu (biến thể B). Maintainer đã duyệt 2026-11-13 (**DECISIONS #31**): `http-body = "1.0"` làm dependency trực tiếp của `k8x-kube` (commit `5094166`, Zone A — Claude) ⇒ làm biến thể (A).
- **Đo khuếch đại thật (DECISIONS #31):** cho phép `unsafe` chỉ trong file test ⇒ allocator đếm byte biến các nghi vấn khuếch đại thành test đỏ thật (CS-H1 Q4).
- **Security review CS-H1 (MERGE-OK, follow-up):** L1 nhánh `other` của `map_kube_error` echo `Display` (có thể chứa stdout/stderr exec plugin) không lọc; L2 hai chỗ echo thô (`commands.rs` connect bị huỷ, `logs.rs::validate_log_request`); L3 `InspectorEvents` kẹt "Loading events…" dưới React `StrictMode`; L5 sanitize-trước-cap (16 MiB → 48 MiB) + đếm ký tự O(cap²); L6 list metrics 2000×256 container (≈1,7 MiB body → 35 MiB); L8 `PodRow.status` không qua bộ lọc chung (chèn escape terminal vào CLI qua `pods/status`).

## What Changes

Một change, **bốn bước tuần tự** (H1c-1 → H1c-4), mỗi bước một commit `[green]`:

1. **H1c-1 (6A):** helper dùng chung `discovery::fetch_capped` v2 — `Client::send` + đọc frame `http_body::Body::poll_frame` có trần (2xx: trần hiện có; 4xx/5xx: `MAX_ERROR_BODY_BYTES` = 64 KiB), phân loại bằng HTTP status + `Status` giải mã từ byte đã trần. Metrics/table/discovery/events dùng nó; không còn `request_stream` ở 4 module này.
2. **H1c-2 (L5, L6):** `sanitize::sanitize_capped` (cap trước khi neutralize, bộ đếm chạy); table cell/row name/column, events text (cửa sổ quét có trần, giữ an toàn mask URL); ngân sách container chung `MAX_LIST_SAMPLE_CONTAINERS` = 16 384 cho một `PodMetricsList`.
3. **H1c-3 (L1, L2, L8):** lý do tĩnh cho `kube::Error::Service`/`Auth`, tóm tắt transport qua `sanitize_capped(…, 160)`; `k8x_core::echo::cancelled_connect_message` + `validate_log_request` dùng `escaped_preview`; `pod_row` qua `sanitize_capped`.
4. **H1c-4 (L3, UI):** `InspectorEvents` đúng dưới `StrictMode`.
- Docs: `ipc-contract.md` §20.7–§20.10, `TASKS.md` dòng CS-H1c.

**Không đổi wire shape IPC** (không field/type mới, `bindings.ts` không đổi). Chỉ đổi *nội dung* chuỗi: lý do lỗi transport (`request failed` / `authentication failed`), body lỗi quá trần hoặc `code` lệch ⇒ `http <code>`, text `PodRow` của dữ liệu thù địch, thông điệp `cancelled`/log validation có escape.

## Impact

- Zone **B** (`crates/k8x-kube/src/*`, `crates/k8x-core/src/echo.rs`, `crates/k8x-app/src/commands.rs`) + **C** (`ui/**`, tests, docs). **Không Zone A** cho implementer (Cargo đã xong ở `5094166`; không dependency thêm; không `http-body-util`).
- `unsafe` **chỉ** trong `crates/k8x-kube/tests/alloc_amplification.rs` (DECISIONS #31) ⇒ test-integrity báo `unsafe` ⇒ PR cần `integrity-ack`.
- Acceptance tests (planner, `[red]`): `error_body_cap.rs` (12: 4 bỏ `#[ignore]` + 8 mới; 7 đỏ), `alloc_amplification.rs` (10: 6 đỏ), `h1c_followups.rs` (12: 6 đỏ), `k8x-core/tests/echo_connect.rs` (2: 1 đỏ), UI `InspectorEvents.strictmode.test.tsx` (3: 3 đỏ).
- Implementer đề xuất: H1c-1, H1c-2 → **Claude Sonnet** (subagent `implementer`; serde seed + poll_frame + đường lỗi mạng); H1c-3, H1c-4 → **OpenCode (model rẻ)**. `security-reviewer` bắt buộc trước merge.
