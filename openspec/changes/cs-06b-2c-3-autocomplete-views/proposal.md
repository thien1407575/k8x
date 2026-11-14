# CS-06b-2c-3 — Filter kubectl lát 2c-3: autocomplete từ cache + shape "view có tên"

> **Full change (2026-11-14, planner):** `design.md`, `tasks.md`, `specs/`, frozen stubs and 41 acceptance tests exist (see tasks.md). Original proposal text follows. Added scope: CS-20 gate (`workbench.switchNamespace` handler + picker seed re-validation). Typed-filter message reword: not done (pinned by a merged test).

> Original: proposal-only (just-in-time). Tách từ `../cs-06b-2c-2-autocomplete-views/` (2026-11-14: 2c-2 giữ security carry-overs + type scale + namespace picker để không vượt ~45 test). Phụ thuộc: **CS-06b-2c-2** (`lib/namespaces.ts#collectNamespaces`, `isValidNamespace`, `NamespacePicker`).

## Why

Phần nhập liệu còn lại của dòng CS-06b-2 (TASKS.md, ui-shell §5.3):

- **Autocomplete từ cache** — tên cột, cờ, namespace (`collectNamespaces`: hàng đang có + pin của các activity), key/value label (từ `entry.labels` chỉ khi đã bật `-L`/`--show-labels`) — **0 request mới**.
- **Shape "view có tên"** (filter + sort + cột ẩn/độ rộng) — chỉ kiểu + serialize: filter qua `toRouteQuery` (bất biến CS-06b-1: **không bao giờ `appliedText`**) + param cột từ codec của `PodColumnState` (`normalizeColumnState` khi đọc lại); persist/ghim = CS-07.

## Scope dự kiến (~20–25 test)

- Zone **C**: module autocomplete thuần, `FilterBar.tsx` (gợi ý, listbox ARIA), module view (kiểu + serialize/parse), `App.tsx` nếu cần.
- **Trần chốt ở design (mặc định)**: gợi ý ≤ **8** mục/lần; nguồn ns ≤ **200** (đã có `MAX_NAMESPACE_SOURCES`); key label gợi ý ≤ **50**, value ≤ **50**/key, chỉ khi `-L`/`--show-labels` đã bật; tên view ≤ **64** ký tự, chuỗi serialize ≤ 8192 + param cột ≤ 512.
- **Agent:** không command mới. Nếu thêm (ví dụ `view.applyView`) design phải ghi `agentAllowed` rõ ràng và **không** command nào nhận tham số cluster/context (DECISIONS #34).
- Lưu ý từ 2c-2: `parseFilter` đã từ chối control/bidi ⇒ gợi ý không bao giờ chèn giá trị chưa kiểm vào ô nhập mà không qua `parseFilter` khi Enter; hiển thị gợi ý = text-only.

## Ngoài phạm vi

- Allow-list `labelKeys` trên `WatchPodsRequest` (Zone B, cần `security-reviewer`) — lát riêng. Persist view/cột = CS-07 (Zone A).

## Câu hỏi mở (mặc định)

1. Autocomplete key label khi chưa bật label — **không gợi ý** (không request thêm).
2. Tab/Enter chấp nhận gợi ý: Tab = chấp nhận, Enter vẫn = apply bộ lọc (không đổi hợp đồng FilterBar).
