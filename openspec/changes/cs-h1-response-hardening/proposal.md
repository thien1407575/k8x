# CS-H1 — Response hardening (follow-up security review CS-08a / CS-15 / CS-17 A / CS-13a-1 / CS-08b-1)

## Why

Năm security review sau implement (CS-08a, CS-15, CS-17 Bước A, CS-13a-1, CS-08b-1) đều MERGE-OK nhưng để lại cùng một nhóm follow-up — **bắt buộc trước khi CS-17 Bước B và CS-13a-2 nối caller UI** (lúc đó các IPC này mới bị gọi định kỳ / theo thao tác người dùng):

- **M3 (dùng chung):** `Status.reason` của server đi thẳng vào lỗi IPC, không lọc, không trần (`error.rs::map_kube_error`, nhánh 410 của `table.rs`, nhánh 401/403 của `logs.rs`).
- **M2 / L1 khuếch đại khi decode:** metrics list (`items`/`containers` decode hết rồi mới cắt), cell/`priority`/`remainingItemCount` của Table và entry discovery qua `serde_json::Value`, events decode cả `Event` (gồm `managedFields`). Một body < trần (8–16 MiB) nở thành ~0,5 GB.
- **L3/L2 ký tự vô hình:** zero-width, LRM/RLM, tag chars (ASCII smuggling), variation selector… lọt qua `describe`/`table`/`sanitizeLogText`; `events` đã chặn một phần — 4 bộ lọc lệch nhau.
- **L5/L2 echo:** `connected()` / "not connected" ở `k8x-app` echo `clusterId` nguyên văn.
- **LOW nhỏ:** CS-17 L1–L4, CS-13a L4 (ép discovery liên tục), CS-08b L3 (spam Refresh → nhiều request events), test slow-loris pha body.
- **M1 (CS-17, CS-13a):** body lỗi 4xx/5xx bị kube đọc **không trần** trong `handle_api_errors` — sửa thật cần dependency trực tiếp (`http-body`/`http-body-util`) ⇒ **chờ maintainer**; change này làm biến thể (B) = ghi rõ giới hạn + sửa comment sai.

## What Changes

Một change, **hai bước implement tuần tự** (một lượt worker tầm trung không đủ cho cả 6 mục):

- **H1a** (mục 1, 2, 6B + CS-17 L1–L3 vì cùng file `metrics.rs`): `error.rs` (`status_reason_token`, lỗi decode tĩnh), `table.rs` (`TableCell` capped writer, visitor số), `metrics.rs` (bounded `items`/`containers`, `usage` hẹp, L1–L3), `discovery.rs` (entry hẹp lenient, bỏ mọi đệm `Value`), `events.rs` (struct hẹp), `logs.rs` (nhánh 401/403 dùng helper), comment/doc module đúng sự thật.
- **H1b** (mục 3, 4, 5 còn lại): `sanitize.rs` (bộ lọc ký tự chung) + `describe`/`table`/`events` uỷ quyền; `ui/src/lib/logs/text.ts` cùng tập ký tự (xử lý cặp surrogate); `k8x_core::echo` + 10 call site `k8x-app`; `DiscoveryCache::try_force_refresh` + `k8x-app/discovery.rs`; `RefreshGate` sàn không hữu hạn; `InspectorEvents` tối đa 1 request in-flight.
- Docs: `ipc-contract.md` §20, `TASKS.md` dòng CS-H1.

**Không đổi wire shape IPC** (không field/type mới trong `bindings.ts`); chỉ đổi *nội dung* chuỗi lỗi/`timestamp` theo quy tắc chặt hơn (§20).

## Impact

- Zone **B** (`crates/k8x-kube/src/*`, `crates/k8x-core/src/echo.rs`, `crates/k8x-app/src/*`) + **C** (`ui/**`, docs). **Không Zone A** (không `client.rs`, `auth/*`, `*redact*`).
- **Không dependency mới** (biến thể 6A cần `http-body` trực tiếp — chỉ khi maintainer duyệt; test 6A `#[ignore]`).
- Acceptance tests (planner, `[red]`): Rust `crates/k8x-kube/tests/response_hardening.rs` (25: 17 đỏ + 8 regression xanh), `crates/k8x-core/tests/echo.rs` (4: 3 đỏ), `crates/k8x-kube/tests/error_body_cap.rs` (4, ignored); UI `text.invisible.test.ts` (39: 37 đỏ), `usage.hardening.test.ts` (3: 2 đỏ), `InspectorEvents.inflight.test.tsx` (2: 1 đỏ).
- Implementer đề xuất: **OpenCode (Sonnet-tier)** cho H1a và H1b (Zone B+C, interface đã cố định); Claude review + `security-reviewer` trước merge.
