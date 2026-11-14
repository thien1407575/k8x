# CS-06b-2c-2 — Filter kubectl lát 2c-2: autocomplete từ cache, view có tên, picker namespace multi-select

> **Proposal-only** (just-in-time). Tách từ CS-06b-2c (2026-11-14 — 2c-1 = follow-up bảo mật 2b + resize/ẩn cột; xem `../cs-06b-2c-columns-autocomplete/proposal.md` §Split). Phụ thuộc: **CS-06b-2c-1** (`PodColumnState`, `Activity.columns`, route hardening).

## Why

Phần nhập liệu còn lại của dòng CS-06b-2 (TASKS.md, ui-shell §5.3):

- **Autocomplete từ cache** — tên cột, cờ, namespace (từ hàng đang có + pin của các activity), key/value label (từ `entry.labels` chỉ khi đã bật `-L`/`--show-labels`) — **0 request mới**.
- **Shape "view có tên"** (filter + sort + cột ẩn/độ rộng) — chỉ kiểu + serialize: filter qua `toRouteQuery` (bất biến CS-06b-1: **không bao giờ `appliedText`**) + param cột từ codec của `PodColumnState` (`normalizeColumnState` khi đọc lại); persist/ghim = CS-07.
- **Picker namespace multi-select ở titlebar** (UXR-12 phần GUI; 2a chỉ có `-n a,b`), cho phép gõ tay tên ns khi không có quyền list (UXR-3); chọn ≥ 2 ns ⇒ ghi `-n a,b` vào filter (CLI-first, cùng đường 2a); chọn 1 ns giữ hành vi pin hiện tại.

## Scope dự kiến (~25–30 test)

- Zone **C**: module autocomplete mới (thuần), `FilterBar.tsx` (gợi ý, listbox ARIA), module view mới (kiểu + serialize/parse), titlebar ns picker, `App.tsx`.
- **Trần bắt buộc chốt ở design** (mặc định đề xuất): gợi ý ≤ **8** mục/lần; nguồn ns ≤ **200** tên duy nhất (hàng cache + pin), mỗi tên ≤ 63 (DNS-1123, kiểm `isValidNamespace`); picker ≤ **6** ns được chọn (= trần `-n` 2a), danh sách hiển thị ≤ **200**, ô gõ tay ≤ 63 ký tự và phải hợp lệ DNS-1123; key label gợi ý ≤ **50**, value ≤ **50**/key; tên view ≤ **64** ký tự, chuỗi serialize ≤ 8192 + param cột ≤ 512.
- **Agent:** không command mới dự kiến. Nếu thêm command (ví dụ `view.applyView`), design phải ghi rõ `agentAllowed` và **không** command nào nhận tham số cluster/context (DECISIONS #34).

## Ngoài phạm vi (follow-up riêng)

- **Allow-list `labelKeys`** trên `WatchPodsRequest` khi chỉ có `-L` (security LOW review 2a) — field IPC additive + lọc ở `pod_labels` Rust ⇒ **Zone B**, cần `security-reviewer`; tách lát riêng để 2c giữ Zone C thuần.
- Persist view / cột (CS-07, Zone A).

## Câu hỏi mở (mặc định)

1. Autocomplete key label khi chưa bật label — **không gợi ý** (không request thêm).
2. Picker titlebar chọn ≥ 2 ns ghi `-n a,b` vào filter của tab hiện tại hay mở tab mới? — **tab hiện tại** (như gõ Enter).
3. Gõ tay ns không có trong cache — **cho phép** nếu hợp lệ DNS-1123 (UXR-3: không có quyền list ns).
