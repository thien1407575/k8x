# CS-06b-2c — Filter kubectl lát 2b-c: cột (UXR-11), autocomplete từ cache, view có tên, picker namespace multi-select

> **Proposal-only** (just-in-time). Tách từ CS-06b-2b (2026-11-13 — 2b giữ follow-up bảo mật 2a + sort header + route → history/deep link; xem `../cs-06b-2b-columns-views/proposal.md` §Split). Phụ thuộc: **CS-06b-2b** (route của tab, `canonicalFilter`, `SortSpec.desc`).

## Why

Phần trình bày/nhập liệu còn lại của dòng CS-06b-2 (TASKS.md):

- **UXR-11** — resize + ẩn/hiện cột của bảng pods (k9s#755, Lens#601); persist = CS-07 (Zone A, settings engine) — ngoài phạm vi, chỉ giữ trong phiên/tab.
- **Autocomplete từ cache** (ui-shell §5.3): tên cột, cờ, namespace (từ hàng đang có + pin của activity), key/value label (từ `entry.labels` khi đã bật `-L`/`--show-labels`) — **0 request mới**.
- **Shape "view có tên"** (filter + sort + cột ẩn/độ rộng) — chỉ kiểu + serialize qua `toRouteQuery` (bất biến CS-06b-1: không bao giờ `appliedText`) + param cột; persist/ghim = CS-07.
- **Picker namespace multi-select** ở titlebar (UXR-12 phần GUI; 2a chỉ có `-n a,b`), cho phép gõ tay tên ns khi không có quyền list (UXR-3); chọn ≥ 2 ns ⇒ ghi `-n a,b` vào filter (CLI-first, cùng đường 2a).

## Scope dự kiến (~46 test)

- Zone **C**: `PodsTable.tsx` (resize/ẩn cột), module trạng thái cột mới, module autocomplete mới, `FilterBar.tsx` (gợi ý), `route.ts` (param cột cho view), `App.tsx`, titlebar ns picker.
- **(Tuỳ chọn, Zone B)** security LOW từ review 2a: allow-list `labelKeys` trên `WatchPodsRequest` khi chỉ có `-L` (không `--show-labels`) — field IPC additive + lọc ở `pod_labels` Rust → cần `security-reviewer`. Nếu làm, tách lát riêng để 2c giữ Zone C thuần.

## Câu hỏi mở (mặc định)

1. Ẩn cột mặc định khi không `-o wide` (Node/IP)? — **không** (giữ cột P1 §5.3).
2. Autocomplete key label khi chưa bật label — **không gợi ý** (không request thêm).
3. Trạng thái cột (ẩn/độ rộng) theo tab hay toàn window? — **theo tab**, đi cùng route của tab (2b).

## Carried over from the cs-06b-2b security review (L2/L4 must land before CS-20)

- **L2:** reject decoded control/bidi characters in `routeToFilter`, with a fixed message and a test.
- **L4:** `showWorkloads` must not report success when the route was not stored.
- **L1:** cap `multiPendingRef` against `MERGED_HARD_MAX_ROWS`.
- **L3:** generic error text for the route sent back to agents.
- **Info:** add a timeout or abort to the `closingRef` wait; use `Object.hasOwn` for `HEADER_SORT_COLUMN`.
- Add tests: close on unmount; an agent route with more than 6 namespaces.

See `../cs-06b-2b-columns-views/security-review.md`.
