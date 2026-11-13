# CS-16a — Command registry + palette + `:` jump + namespace switcher + `?` cheat-sheet

## Why

ui-shell §6.1 (C2/D2) yêu cầu mọi action đi qua **một command registry** với ID ổn định, và palette phủ mọi action — hiện `App.tsx` hard-code phím trong 1 listener (B97 của CS-18a: `Alt+←/→`, `Ctrl+J`, `Ctrl+Shift+Y`) và handler cục bộ của view. UXR-3 (P0) cần switcher namespace/context bằng bàn phím ≤ 2 thao tác (`Ctrl+Shift+N` dời từ CS-05/06), UXR-15 (P0) cần `:` jump (`:po`, `:deploy`, `:ctx`, `:ns`) ngay ở P1, UXR-22 cần `?` cheat-sheet theo ngữ cảnh. **DECISIONS #33** (2026-11-13): CS-20 sẽ cho agent của user điều khiển **instance app đang chạy qua chính registry này** — nên shape registry phải chốt ngay bây giờ để agent-invocable sau này (args JSON có schema, descriptor không closure, kết quả xác định, mọi lệnh audit được, cờ `mutating`).

## Split (quyết định planner)

Hàng CS-16 trong `docs/vi/TASKS.md` gộp 2 khối có rủi ro/khối lượng khác nhau → tách:

- **CS-16a (change này, Zone C, UI-only):** command registry + dispatcher + audit, when-clause, keybinding resolver (di trú phím global hiện có), palette (`>` command mode, `:` jump, Ctrl+P = tìm **loại** resource từ discovery), namespace switcher `Ctrl+Shift+N` (= palette `:ns `), context switcher `Ctrl+Shift+K` (= palette `:ctx `), `?` cheat-sheet + ghi chú k9s.
- **CS-16b `cs-16b-resource-goto` (sau CS-16a + CS-13a-2):** tìm **object** (go-to 1 bước: gõ tên → mọi kind/ns), dán `kind/name -n ns` / `ctx/ns/kind/name`, breadcrumb sửa được, recent + ghim (persist = CS-07). Chỉ có `proposal.md` ở branch này.

CS-16a không cần mảnh nào của 16b: `:` grammar P1 tối thiểu (§5.1) dừng ở mức kind; tìm kind dùng lại `searchKinds`/`resolveResource` của CS-13a-1 (ngân sách 50 ms đã có test); danh sách namespace dùng lại IPC `resource_list_table` (`v1/namespaces`) — **không IPC mới, không Rust**.

## What Changes

- `ui/src/lib/commands/` (mới, thuần): `schema.ts` (JSON-Schema subset + `validateArgs`), `when.ts` (grammar §6.2), `registry.ts` (catalog `COMMANDS` 18 lệnh, `createCommandRegistry`, dispatch + audit ring), `keybindings.ts` (chord, `DEFAULT_KEYBINDINGS`, resolver, `focusFacts`), `jump.ts` (`parseJump`), `palette.ts` (model item), `cheatsheet.ts`.
- `ui/src/components/palette/`: `CommandPalette.tsx`, `CheatSheet.tsx`.
- `ui/src/App.tsx`: 1 registry/App; listener B97 thay bằng resolver registry (giữ hành vi); handler cho mọi lệnh; overlay palette/cheat-sheet; row actions của bảng pods đi qua `dispatch` (source `menu`); thêm class ngữ nghĩa `pods-view`.
- Docs: `ui-shell.md` §20, `ipc-contract.md` §21 (không đổi IPC), `TASKS.md` hàng CS-16.

## Impact

- Zone **C** toàn bộ (`ui/src/**`, docs). Không Zone A/B, không Rust, không `bindings.ts`, không dependency mới.
- Không superseded test: mọi test cũ (gồm `App.shell*.test.tsx` cho `Alt+←/→`/`Ctrl+J`/`Ctrl+Shift+Y`, `App.inspector.test.tsx` cho phím dòng) giữ nguyên, phải xanh.
