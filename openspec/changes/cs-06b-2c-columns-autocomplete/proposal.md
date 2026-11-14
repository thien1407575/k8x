# CS-06b-2c-1 — Filter kubectl lát 2c-1: follow-up bảo mật 2b + resize/ẩn cột theo tab (UXR-11)

> Change id giữ nguyên `cs-06b-2c-columns-autocomplete` (branch `ai/cc/cs-06b-2c-columns-autocomplete`, các doc khác đã trỏ tới id này). Phạm vi = **lát 2c-1**. Phần autocomplete / view có tên / picker namespace tách sang **`../cs-06b-2c-2-autocomplete-views/proposal.md`** (proposal-only) — xem §Split. Phụ thuộc: **CS-06b-2b** (route của tab, `canonicalFilter`, `closingRef`, `collapseMulti`, `view.showWorkloads {route}`).

## Why

1. **Follow-up bảo mật từ review 2b** (`../cs-06b-2b-columns-views/security-review.md`) — **L2 và L4 phải xong trước CS-20** (registry mở cho agent):
   - **L2:** route giải mã ra ký tự điều khiển C0/C1 hoặc bidi (`%E2%80%AE`…) vẫn lọt `PALETTE_TEXT_PATTERN` và thành giá trị filter.
   - **L3:** lỗi parser echo lại giá trị đã giải mã về cho agent.
   - **L4:** `view.showWorkloads` trả `ok: true` cả khi route canonical > 8192 (hoặc open bị từ chối) — `setRoute` lặng lẽ bỏ qua.
   - **L1:** batch đệm trong lúc mở subset (`multiPendingRef`) không bị giới hạn bởi trần gộp 50 000.
   - **Info:** chờ `closingRef` không có timeout (một `unwatch` treo chặn mọi lượt sau); `HEADER_SORT_COLUMN` nên tra bằng `Object.hasOwn`; thiếu test đóng watch khi unmount và route agent > 6 namespace.
2. **UXR-11** — resize + ẩn/hiện cột bảng pods (k9s#755, Lens#601), **theo tab**, đi cùng tab trong history (như route 2b); persist = CS-07 (Zone A, settings engine) — ngoài phạm vi.

## What

- Zone **C** thuần (`ui/**`, docs). Không Rust, không IPC, không dependency, `bindings.ts` không đổi. **Không command registry mới** (không cần quyết định `agentAllowed` mới; agent vẫn không đổi được context — DECISIONS #34).
- Route codec: từ chối ký tự điều khiển/bidi sau khi giải mã (message cố định). `view.showWorkloads`: mọi lỗi giải mã → 1 message chung; chỉ báo `ok` khi route canonical thực sự được lưu trên tab (`openOutcome`).
- `liveMulti`: buffer có trần (`bufferPending`) + `forceCollapse`; `closeWait.ts`: chờ đóng có hạn 5 s.
- Cột: module thuần `lib/table/podColumns.ts` (id, trần, normalize untrusted), `Activity.columns` + action `setColumns`, `PodsTable` (ẩn cột, độ rộng, tay nắm resize chuột + bàn phím), `PodsColumnsMenu` (ẩn/hiện, reset), wiring App.

## Split (2026-11-14)

Proposal cũ ước ~46 test cho riêng phần tính năng; cộng follow-up bảo mật thì vượt ~45/lát. Theo chỉ đạo spec owner: **2c-1** = follow-up bảo mật + cột (46 test); **2c-2** = autocomplete từ cache + shape view có tên + picker namespace titlebar (proposal-only, `../cs-06b-2c-2-autocomplete-views/`). Allow-list `labelKeys` (Zone B, tuỳ chọn) **ngoài 2c** — follow-up riêng (ghi trong 2c-2 proposal).

## Câu hỏi mở (mặc định giữ từ proposal cũ)

1. Ẩn cột mặc định khi không `-o wide` (Node/IP)? — **không** (giữ cột P1 §5.3).
2. Trạng thái cột theo tab hay toàn window? — **theo tab**, đi cùng tab (history) như route 2b; **không** nằm trong route filter (đổi cột không bao giờ mở lại watch) — design.md D-C1.
