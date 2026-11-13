# CS-06b-2b — Filter kubectl lát 2b-b: follow-up bảo mật 2a + sort header/giảm dần + route → history/deep link

> Thay bản proposal-only cũ (đã viết trong commit `[red]` của 2a — nay thuộc 2b, xem mục cuối). Phụ thuộc: **CS-06b-2a** (`liveMulti.ts`, scope `namespaces`, `labelColumns`/`showLabels`) — base `ace44f4` (`ai/cc/p1-integration`).

## Why

1. **Follow-up bắt buộc từ review 2a** (`../cs-06b-2a-ns-subset-labels/security-review.md`): MEDIUM — trần gộp 50 000 bỏ qua hàng đang *staging* (6 × 50 000 có thể nằm trong bộ nhớ) và sau `tooLarge` các part vẫn giữ hàng; LOW — các lần đóng watch ngoài một lượt (`stopWatch`, effect tooLarge, unmount) là fire-and-forget, lượt mới có thể mở watch khi watch cũ chưa đóng xong (đụng cap 8/cluster); INFO/MINOR — `q` guard của route phải từ chối `labelColumns`/`showLabels`.
2. **Sort bằng click header + giảm dần** — thói quen GUI (Lens/Headlamp); CS-06b-1 chỉ có `--sort-by` tăng dần.
3. **Route → history / deep link** — codec `?ns=&l=&fs=&sort=&o=&q=` (CS-06b-1) chưa được nối: quay lại một tab (Alt+←) mất filter (CS-18a Q4 tạm thời), và chưa có lối vào "mở Pods với filter X" cho palette/agent (CS-20 sẽ dùng). Route còn thiếu `-L`/`--show-labels`.

## Split (quyết định planner)

Toàn bộ proposal cũ ước tính **~95 test** (> ngưỡng ~70): bảo mật ~10 · route/labels ~8 · sort header ~16 · history/deep link ~15 · resize/ẩn cột UXR-11 ~12 · autocomplete từ cache ~18 · shape view có tên ~6 · picker ns multi-select ~10. Tách:

- **CS-06b-2b (change này, giữ id) — Zone C thuần, 52 test:** follow-up bảo mật 2a (MEDIUM + LOW + `q` guard) · route param `L`/`sl` + sort giảm dần trong route · sort click header (tăng → giảm → bỏ) + `--sort-by=-<path>` · route của từng tab (history) + deep link `view.showWorkloads {route}`.
- **CS-06b-2c (`../cs-06b-2c-columns-autocomplete/proposal.md`, proposal-only):** resize/ẩn cột UXR-11 · autocomplete từ cache · shape "view có tên" (filter + sort + cột — cần trạng thái cột của UXR-11) · picker namespace multi-select ở titlebar · (tuỳ chọn, Zone B) allow-list `labelKeys`.

Lý do: 2b gom mọi thứ chạm **đường watch** (`liveMulti`, `startWatch`, effect `liveId`) + codec route để review một lần; 2c là trình bày/nhập liệu thuần, phụ thuộc vào route đã nối (view có tên serialize qua `toRouteQuery`).

## What Changes (2b)

- `lib/liveMulti.ts`: `partLoad`, `collapseMulti`, `MultiLiveState.collapsed?`, `MultiViewOptions.hardMax?`; luật 1–3 đếm staging (trần bộ nhớ = committed + staging; ngưỡng UX = snapshot dự kiến).
- `lib/filter/sort.ts`: `SortSpec.desc?`, `SORTABLE_COLUMNS`, `sortPathOf`, `nextHeaderSort`; `--sort-by=-<path>` (k8x-only); `parse.ts` chip; `kubectl.ts` từ chối giảm dần.
- `lib/filter/route.ts`: param `L`, `sl`; `sort=-<path>`; `q` guard; `canonicalFilter`.
- `lib/shell/{activity,shellStore}.ts`: `Activity.route?`, action `setRoute`, `OpenRequest.route?`.
- `lib/commands/registry.ts`: `view.showWorkloads` thêm arg `route` (≤ 8192, không ký tự điều khiển).
- `components/PodsTable.tsx`: header sort (`sort`, `onSort`, `aria-sort`).
- `App.tsx`: theo dõi các lần đóng đang chờ; thu gọn store subset khi tooLarge; route của tab (lưu khi Enter/Esc/click header, khôi phục khi tab live lại); deep link.
- Docs: `ui-shell.md` §25, `TASKS.md` (dòng 2b/2c).

## Impact

- Zone **C** thuần. **Không** IPC/command Rust mới, **không** dependency, `bindings.ts` không đổi. Zone A: không chạm (follow-up Zone A: đăng ký scheme `k8x://` — xem design.md).
- Supersede: 1 dòng `ROUTE_PARAMS` trong `route.test.ts`; ruling CS-18a **Q4** (reset filter khi đổi tab live) chỉ còn đúng cho tab **chưa** có filter.
- Implementer: **Sonnet** (`implementer`) cho `App.tsx` (đường watch: chờ đóng, guard effect); phần thuần cho model rẻ. Design gate DECISIONS #28 (`feature.md` + `ui-ux.md` + `design-review.md` APPROVED) trước khi code.

## Ownership note (verifier MINOR từ 2a)

File này được tạo trong commit `[red]` của 2a (ngoài allowed list của 2a). Từ commit `[red]` của 2b nó thuộc **2b** (allowed list của 2b — `tasks.md`).
