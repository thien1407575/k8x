# CS-06b-2b — Filter kubectl lát 2b-b: cột (UXR-11), sort header, autocomplete, view có tên, route → history/deep link

> **Proposal-only** (just-in-time). Spec chi tiết (design/tasks/test đỏ) viết khi CS-06b-2a sắp xong. Phụ thuộc: **CS-06b-2a** (scope `namespaces`, `labelColumns`/`showLabels`, `PodsLabelColumns`).

## Why

Phần còn lại của dòng CS-06b-2 (TASKS.md) — toàn bộ là UI thuần, không cần Rust/IPC mới:

- **UXR-11** — resize + ẩn/hiện cột của bảng pods (k9s#755, Lens#601); persist = CS-07 (Zone A, settings engine) — ngoài phạm vi.
- **Sort bằng click header** + giảm dần (CS-06b-1 chỉ có `--sort-by` tăng dần).
- **Autocomplete từ cache** (ui-shell §5.3): tên cột, cờ, namespace (từ hàng đang có + activity pin), key/value label (từ `entry.labels` khi đã bật `-L`/`--show-labels`) — **0 request mới**.
- **Shape "view có tên"** (filter + sort + cột) — chỉ kiểu + serialize qua `toRouteQuery` (bất biến CS-06b-1: không bao giờ `appliedText`); persist/ghim = CS-07.
- **Nối route codec vào history/deep link** (CS-18a history, CS-16b breadcrumb) + param route cho `-L`/`--show-labels` (supersede `ROUTE_PARAMS` trong `route.test.ts`).
- **Picker namespace multi-select** ở titlebar (UXR-12 phần GUI; 2a chỉ có `-n a,b` — CLI-first), cho phép gõ tay tên ns khi không có quyền list (UXR-3).

## Scope dự kiến

- Zone **C** thuần: `ui/src/components/PodsTable.tsx` (resize/ẩn/sort header), `ui/src/lib/filter/{sort,route,parse}.ts` (sort desc, route `L`/`sl`), module autocomplete mới, `FilterBar.tsx`, `App.tsx` (history/deep link), `ContextPicker`/titlebar ns picker.
- Không dependency mới; không IPC; không Zone A/B.

## Câu hỏi mở (mặc định)

1. Giảm dần qua grammar: `--sort-by=-.metadata.name`? (kubectl không có) — **chỉ click header**, `--sort-by` vẫn tăng dần.
2. Ẩn cột mặc định khi không `-o wide` (Node/IP)? — **không** (giữ cột P1 §5.3).
3. Autocomplete key label khi chưa bật label — **không gợi ý** (không request thêm).

## Carried over from cs-06b-2a review (must be planned here, with acceptance tests)

- Security MEDIUM (Q9): the merged hard cap must count staged rows (`rows.size + staging.size`). After a merged tooLarge, drop the part rows and staging to count-only placeholders. Optionally pass a per-namespace `max_rows = ceil(50000/N)` to Rust. See `../cs-06b-2a-ns-subset-labels/security-review.md`.
- Security LOW: await pending unwatch closes before a new subset run opens watches.
- Security LOW (optional): a `labelKeys` allow-list on `WatchPodsRequest` when `--show-labels` is off.
- qwen spec-review MINOR: the `route.ts` `q` guard must reject `labelColumns`/`showLabels`, together with the new route params for `-L`/`--show-labels`.
- Verifier MINOR: this proposal file was created in the 2a `[red]` commit outside 2a's allowed list. Keep it under 2b ownership.
