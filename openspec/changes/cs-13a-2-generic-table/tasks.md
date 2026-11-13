# CS-13a-2 — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.

**Implementer:** OpenCode (Zone C). **Escalation:** Sonnet (subagent `implementer`) sau 2 lần CI đỏ hoặc khi test `App.*.test.tsx` cũ vỡ sau bước nối App. Branch `ai/oc/cs-13a-2-generic-table` (base `f60a1de`).

## Allowed files (exact)

UI (Zone C):
- `ui/src/lib/discovery/view.ts` — thân mọi hàm; **không** đổi chữ ký, type, hằng số (`RESOURCE_PAGE_LIMIT`, `RESOURCE_SORT_PATHS`), header hợp đồng. Được thêm helper/import **không export**.
- `ui/src/components/ResourceTable.tsx` — implement theo header; **không** đổi props/type export (`ListTableFn`, `DiscoverFn`, `ResourceTableProps`), test id, thứ tự DOM.
- `ui/src/components/FilterBar.tsx` — **chỉ** thêm prop optional `ariaLabel?: string` (mặc định `"Filter pods"`) dùng cho `aria-label` của `filter-input`. Không đổi gì khác.
- `ui/src/App.tsx` — **chỉ** design.md §"App wiring" 1–2 (1 import + 1 nhánh `resources` trong `renderTabBody`).
- `ui/src/index.css` — chỉ token nếu thật cần (không hex).
- `openspec/changes/cs-13a-2-generic-table/**` — evidence + tick checkbox (**không** sửa design/frozen interfaces).

Planner / design-gate scope (không phải implementer): `docs/vi/TASKS.md` (hàng CS-13a), `docs/vi/design/ui-shell.md` §21, `docs/vi/design/ipc-contract.md` §22, `feature.md` + `ui-ux.md` (designer), `design-review.md` (Claude).

READ-ONLY (acceptance tests + fixtures — không sửa, không skip; test-integrity chặn):
- `ui/src/lib/discovery/view.test.ts`, `ui/src/components/ResourceTable.test.tsx`, `ui/src/App.resources.test.tsx`
- mọi `ui/src/**/*.test.ts(x)` cũ (đặc biệt `FilterBar*.test.tsx`, `App.palette.test.tsx`, `App.shell*.test.tsx`, `App.test.tsx`, `PodsTable*.test.tsx`) — phải xanh **không sửa**
- `ui/src/lib/discovery/fixtures.ts`, `ui/src/lib/mock-data.ts`

FORBIDDEN:
- Zone A (mọi path trong `zones.toml` [zone_a]); mọi file Rust / `crates/**`; `ui/src/lib/bindings.ts`; `ui/package.json` / lockfile (không dependency mới).
- `ui/src/lib/api.ts` (dùng lại `listResourceTable` / `discoverResources` như hiện có — **không IPC mới**; nếu thấy cần IPC ⇒ dừng, escalate: đó là Zone B, change riêng).
- `ui/src/lib/discovery/{kinds,table}.ts` (CS-13a-1 frozen — chỉ **gọi**), `ui/src/lib/filter/**` (chỉ gọi `parseFilter`, `parseDuration`, `compileSafeRegex`, type), `ui/src/lib/table/**` (chỉ gọi), `ui/src/lib/commands/**`, `ui/src/lib/shell/**`, `ui/src/components/{PodsTable,PodsUsageTable,ContextPicker}.tsx`, `ui/src/components/{inspector,logs,palette,shell}/**`.

## Steps

- [x] 1. Planner: acceptance tests + stub (đỏ) + docs — commit `[red]` trên branch này
- [x] 2. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED
- [x] 3. `view.ts` → `pnpm -C ui exec vitest run src/lib/discovery/view.test.ts` xanh
- [x] 4. `FilterBar.tsx` prop `ariaLabel` → `pnpm -C ui exec vitest run src/components/FilterBar` vẫn xanh
- [x] 5. `ResourceTable.tsx` → `pnpm -C ui exec vitest run src/components/ResourceTable.test.tsx` xanh
- [x] 6. `App.tsx` nối dây (§App wiring) → `App.resources` xanh **và** toàn bộ `App.*.test.tsx` cũ xanh không sửa
- [x] 7. `just ui-check` · `BASE_REF=f60a1de just guard` (zoneA = 0, test-integrity OK) · `just check` (không đổi Rust — phải xanh)
- [x] 8. Evidence EVD-cs-13a-2-1 (log thật) + EVD-cs-13a-2-2 (`deferred (pre-demo)`, DECISIONS #32)
- [ ] 9. Claude review (+ `security-reviewer` chỉ nếu diff rời Zone C)

## Verification

```
pnpm -C ui exec vitest run src/lib/discovery/view.test.ts src/components/ResourceTable.test.tsx src/App.resources.test.tsx
pnpm -C ui exec vitest run src/App src/components/FilterBar   # test cũ phải xanh
just ui-check && BASE_REF=f60a1de just guard
just check                                                    # không đổi Rust; CARGO_BUILD_JOBS=2
```
Không có `just it` mới (không Rust, không IPC mới).

## Trạng thái test lúc commit `[red]` (đo thật — vitest)

| File | Test | Với stub |
|---|---|---|
| `ui/src/lib/discovery/view.test.ts` | 25 | **đỏ 21**; xanh 4 (guard: target xấu → null; terms rỗng → cùng mảng; không mutate; drop gen cũ) |
| `ui/src/components/ResourceTable.test.tsx` | 26 | **đỏ 26** |
| `ui/src/App.resources.test.tsx` | 4 | **đỏ 4** |
| Toàn bộ test UI cũ | 795 | xanh, phải giữ xanh |

Tổng mới: **55 test (51 đỏ, 4 xanh guard)**. Planner đã chạy một implementation tham chiếu (không commit): 55/55 mới + 795/795 cũ xanh, tsc sạch ⇒ hợp đồng thoả được.

## Constraints

- Không `throw` ra khỏi render/effect/handler; mọi lỗi loader thành state (`failed`) — tương đương no-`unwrap`/`panic!`.
- Không `console.*`, không log hàng/selector/continue token; không `dangerouslySetInnerHTML`; không `eval`/`new Function`; regex chỉ qua `compileSafeRegex`.
- ≤ 1 request `listTable` in-flight / bảng; response lệch `gen` bị bỏ; `discover` chỉ từ nút "Refresh resource list".
- Màu qua token (eslint C1); mọi phần tử tương tác dùng được 100% bằng bàn phím; chuỗi cluster render text-only.
- Không IPC mới, không đổi `lib/api.ts`, không đổi registry/keybinding/when.

## Definition of Done

- [x] Toàn bộ acceptance test mới xanh **không sửa test**; mọi test UI cũ xanh không sửa (55 + 795)
- [x] `just ui-check` + `BASE_REF=f60a1de just guard` xanh (zoneA = 0; test-integrity OK); `just check` xanh
- [x] Không dependency mới; không chạm file ngoài danh sách
- [x] Tab `resources` của cluster khác chỉ hiện `stale-tab`, không gọi IPC (test App)
- [ ] Evidence EVD-cs-13a-2-1 (log) + EVD-cs-13a-2-2 (deferred pre-demo); PR template (Zone C, AI disclosure)
