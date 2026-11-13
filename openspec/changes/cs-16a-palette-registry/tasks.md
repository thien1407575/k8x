# CS-16a — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó (design gate riêng).

## Allowed files (exact)

UI (Zone C):
- `ui/src/lib/commands/schema.ts`, `when.ts`, `registry.ts`, `keybindings.ts`, `jump.ts`, `palette.ts`, `cheatsheet.ts` — implement thân hàm; **không** đổi chữ ký, type, hằng số, `COMMANDS`, `DEFAULT_KEYBINDINGS`, `LOGS_VIEW_KEYS`, `K9S_MIGRATION_NOTES`, pattern (đã chốt ở commit `[red]`). Được thêm helper **không export**.
- `ui/src/components/palette/CommandPalette.tsx`, `ui/src/components/palette/CheatSheet.tsx` — implement theo header; không đổi props.
- `ui/src/App.tsx` — nối dây theo design.md §"App wiring" 1–8.
- `ui/src/index.css` (chỉ token nếu cần — không hex)
- `openspec/changes/cs-16a-palette-registry/**` (evidence, tick DoD; **không** sửa design/frozen interfaces)

Planner / design-gate scope (không phải implementer): `docs/vi/TASKS.md` (hàng CS-16), `docs/vi/design/ui-shell.md` §20, `docs/vi/design/ipc-contract.md` §21, `openspec/changes/cs-16b-resource-goto/**`.

READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn):
- `ui/src/lib/commands/*.test.ts`, `ui/src/components/palette/*.test.tsx`, `ui/src/App.palette.test.tsx`
- mọi `ui/src/**/*.test.ts(x)` cũ (đặc biệt `App.shell.test.tsx`, `App.shell.hardening.test.tsx`, `App.inspector.test.tsx`, `App.logs.test.tsx`, `App.live.test.tsx`, `App.test.tsx`, `PodsTable*.test.tsx` — phải xanh **không sửa**)
- `ui/src/lib/mock-data.ts`, `ui/src/lib/discovery/fixtures.ts`

FORBIDDEN: Zone A (mọi path trong `zones.toml` [zone_a]); mọi file Rust / `crates/**`; `ui/src/lib/bindings.ts`; `ui/src/lib/api.ts` (dùng lại `listResourceTable`, `discoverResources`, `listContexts` như hiện có); `ui/src/lib/shell/**` (không action shell mới); `ui/src/components/PodsTable.tsx`, `ui/src/components/logs/**`, `ui/src/components/inspector/**`, `ui/src/components/shell/**`; `ui/package.json` / lockfile (không dependency mới).

## Steps

- [x] 1. Planner: acceptance tests + stub (đỏ) — commit `[red]` trên branch này
- [x] 2. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED
- [x] 3. `schema.ts` → `when.ts` → `registry.ts` (schema/when/registry tests xanh)
- [x] 4. `keybindings.ts` → `jump.ts` → `palette.ts` → `cheatsheet.ts` (tests xanh)
- [x] 5. `CheatSheet.tsx` → `CommandPalette.tsx` (component tests xanh)
- [x] 6. `App.tsx` nối dây (§App wiring 1–8) → `App.palette` xanh **và** toàn bộ `App.*.test.tsx` cũ xanh không sửa
- [x] 7. `just ui-check` · `BASE_REF=ba01eab just guard` (zoneA = 0, test-integrity OK)
- [ ] 8. `security-reviewer` (registry = bề mặt CS-20: args validation, audit, không bypass guard) — kết quả ghi vào `design-review.md` §Post-implementation (Claude)
- [x] 9. Evidence EVD-cs-16a-1 (log thật) + EVD-cs-16a-2 (`deferred (pre-demo)`, DECISIONS #32)

## Verification

```
pnpm -C ui exec vitest --run src/lib/commands src/components/palette src/App.palette.test.tsx
pnpm -C ui exec vitest --run src/App            # mọi test App cũ phải xanh
just ui-check && BASE_REF=ba01eab just guard
```
Không có `just it` mới (không Rust, không IPC mới). `just check` vẫn phải xanh (không đổi Rust).

## Trạng thái test lúc commit `[red]`

| File | Test | Với stub |
|---|---|---|
| `ui/src/lib/commands/schema.test.ts` | 11 | **đỏ 6**; xanh 5 (pattern hằng số + inherited) |
| `ui/src/lib/commands/when.test.ts` | 12 | **đỏ 8**; xanh 4 (guard null/false) |
| `ui/src/lib/commands/registry.test.ts` | 22 | **đỏ 13**; xanh 9 (shape catalog + guard) |
| `ui/src/lib/commands/keybindings.test.ts` | 20 | **đỏ 13**; xanh 7 (bảng frozen + guard null) |
| `ui/src/lib/commands/jump.test.ts` | 7 | **đỏ 6**; xanh 1 |
| `ui/src/lib/commands/palette.test.ts` | 24 | **đỏ 23**; xanh 1 |
| `ui/src/lib/commands/cheatsheet.test.ts` | 6 | **đỏ 6** |
| `ui/src/components/palette/CheatSheet.test.tsx` | 4 | **đỏ 4** |
| `ui/src/components/palette/CommandPalette.test.tsx` | 17 | **đỏ 15**; xanh 2 |
| `ui/src/App.palette.test.tsx` | 18 | **đỏ 16**; xanh 2 (Ctrl+K không gán; `?` trong input) |
| Toàn bộ test cũ | (không đổi) | xanh, phải giữ xanh |

Tổng mới: 141 test UI (110 đỏ, 31 xanh guard). Rust: không đổi, không test mới.

## Constraints

- Không `throw` ra khỏi handler/dispatch/loader path — mọi lỗi thành giá trị (tương đương quy tắc no-`unwrap`/`panic!`).
- Không `console.*`, không log args/kết quả; không `eval`/`Function`; `new RegExp` chỉ từ `pattern` của descriptor (không bao giờ từ input).
- UI: chỉ `lib/api.ts` chạm Tauri; không `dangerouslySetInnerHTML`; màu qua token (eslint C1); mọi phần tử tương tác dùng được 100% bằng bàn phím; overlay trả focus khi đóng.
- Không lệnh nào nhận `clusterId`; không lệnh `mutating`; không đổi luồng connect/watch/guard (UXR-10, pin context, dedupe).
- Mock mode không network.

## Definition of Done

- [x] Toàn bộ acceptance test mới xanh **không sửa test**; mọi test UI cũ xanh không sửa
- [x] `just ui-check` + `BASE_REF=ba01eab just guard` xanh (zoneA = 0; test-integrity OK); `just check` xanh (không đổi Rust)
- [x] Không dependency mới; không chạm file ngoài danh sách
- [x] Listener B97 đã được thay (chỉ còn **1** listener `keydown` trên `window` trong App); `Alt+←/→`, `Ctrl+J`, `Ctrl+Shift+Y` giữ hành vi CS-18a (test cũ)
- [ ] `security-reviewer` đã chạy — MERGE-OK hoặc findings đã xử lý
- [ ] Evidence EVD-cs-16a-1 (log) + EVD-cs-16a-2 (deferred pre-demo); PR template (Zone C, AI disclosure)

## Ghi chú phạm vi (implementer, 2026-11-13)

- Bước 8 và 2 ô DoD cuối chưa tick: `security-reviewer` (ghi §Post-implementation của `design-review.md`) và PR template thuộc phạm vi Claude/planner. design-review.md (dòng 4): diff chỉ Zone C nên không cần security-reviewer trừ khi diff rời Zone C — kết luận cuối thuộc Claude. Evidence EVD-cs-16a-1/2 đã có trong `evidence/`.
- `docs/vi/DECISIONS.md` (dòng 61, #34) không thuộc Allowed files — mọi cập nhật thêm thuộc planner/Claude (design-review.md §Follow-ups); implementer giữ nguyên file.
- `just ui-check` lần đầu flake 1 test timing có sẵn (`src/lib/logs/search.hardening.test.ts`, ngưỡng 1000ms) do chạy đồng thời với `just check` (cargo nền); chạy lại sạch đạt 795/795 — không sửa test (ghi chú trong EVD-cs-16a-1).
- Tổng acceptance test mới sau ruling `dbbde12`: 144 (105 lib + 21 component + 18 App.palette), xanh không sửa; bảng "Trạng thái test lúc commit `[red]`" ở trên là lịch sử, giữ nguyên.
