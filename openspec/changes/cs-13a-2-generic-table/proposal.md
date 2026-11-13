# CS-13a-2 — Bảng generic cho activity `resources` (ResourceTable)

## Why

CS-13a-1 đã có discovery + server-side Table API ở Rust (`resource_discover`, `resource_list_table`) và lib UI thuần (`lib/discovery/{kinds,table}.ts`); CS-16a đã có lối vào (`:deploy`, `Ctrl+P` → `view.showResource {gvr}` mở activity `resources` với `target = gvrKey`) nhưng **thân tab vẫn là placeholder "Not available yet"** (CS-16a design Q2). Pain point P0 đã xác nhận (UXR-26/27/28 — tìm và xem CRD ở Freelens chậm/khó) chỉ được giải khi bảng của mọi kind/CRD hiện được: cột do apiserver tính (printer columns, kể cả `additionalPrinterColumns` của CRD), phân trang `continue`, ngưỡng UXR-10, filter `/` như pods (UXR-4/29), đủ ma trận trạng thái ui-shell §7.

## Scope (1 lát dọc, Zone C, UI-only, không IPC mới)

- `ui/src/lib/discovery/view.ts` (mới, thuần): target từ activity, kế hoạch filter (ánh xạ AST `/` của CS-06/06b lên bảng generic: scope `-n`/`-A`, `-l`, `--field-selector`, `-o wide`, `--sort-by` metadata, cột local), lọc/sắp local trên ô Table, reducer tải trang (generation token, ≤ 1 request in-flight, auto-page tới 2 000 rồi "Load more"), text lỗi/rỗng/scope/freshness.
- `ui/src/components/ResourceTable.tsx` (mới): render + điều phối request (loader inject được như `InspectorView`), virtualized như `PodsTable`, chọn hàng, phím view-local `/` `r` `Esc`, trạng thái loading/error/forbidden/empty/no-match/truncated/load-more, text-only.
- `ui/src/components/FilterBar.tsx`: prop **additive** `ariaLabel?: string` (mặc định `"Filter pods"` — test cũ giữ nguyên).
- `ui/src/App.tsx`: 1 import + 1 nhánh `resources` trong `renderTabBody` (sau nhánh stale — tab của cluster khác vẫn hiện `stale-tab`, không refetch).
- Docs: `ui-shell.md` §21, `ipc-contract.md` §22 (không đổi IPC), `TASKS.md` hàng CS-13a.

**Không làm (đẩy sang change sau):** describe/YAML/events cho hàng generic (cần IPC mới — Zone B, xem design Q1); bảng live (watch as Table — CS-13b); sort theo header cột/kiểu số; Copy-as-kubectl cho kind generic; `tableFocus` cho lưới generic (cheat-sheet mục Table — Q5); persist cột/view (CS-07); go-to object (CS-16b).

## Impact

- Zone **C** toàn bộ (`ui/src/**`, docs). Không Zone A/B, không Rust, không `bindings.ts`, không dependency mới.
- Test cũ không bị thay thế: placeholder "Not available yet" của `resources` không có test nào khẳng định (test `:deploy` của CS-16a chỉ kiểm tiêu đề tab) — mọi `ui/src/**/*.test.ts(x)` cũ phải xanh không sửa.
- Implementer: **OpenCode**; escalation **Sonnet** (subagent `implementer`) nếu 2 lần CI đỏ.
