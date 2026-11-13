# CS-16b — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.

**Implementer:** OpenCode (Zone C). **Escalation:** Sonnet (subagent `implementer`) sau 2 lần CI đỏ, hoặc khi điều phối bất đồng bộ của `CommandPalette.tsx` / bước nối `App.tsx` làm vỡ test `App.*.test.tsx` cũ. Branch `ai/oc/cs-16b-resource-goto` (base `4cfccc3`).

## Allowed files (exact)

UI (Zone C) — implement thân hàm theo header; **không** đổi chữ ký, type export, hằng số, test id, header hợp đồng (đã chốt ở commit `[red]`). Được thêm helper/import **không export**.
- `ui/src/lib/commands/goto.ts` (mới — mọi thân hàm trừ `objectListKey` đã implement)
- `ui/src/lib/commands/recent.ts` (mới)
- `ui/src/lib/commands/breadcrumb.ts` (mới)
- `ui/src/lib/commands/jump.ts` — **chỉ** nhánh CS-16b của `parseJump` (thay stub "object names…" bằng `parseGoto(body, "jump")` + quy tắc head có `/`); nhánh ctx/ns/resource giữ nguyên
- `ui/src/lib/commands/palette.ts` — `objectQueryOf`, `objectWanted`, `paletteNeeds` (biến thể `object` ⇒ kinds), và phần CS-16b của `paletteItems` (helper private); không đổi hành vi CS-16a khi field mới vắng mặt
- `ui/src/components/palette/CommandPalette.tsx` — phần "CS-16b additions" của header (loader object, debounce, fan-out, Ctrl/Cmd+Enter, truyền `recent`/`scope`/`objectsCapped`)
- `ui/src/components/shell/Breadcrumb.tsx` (mới)
- `ui/src/components/ResourceTable.tsx` — **chỉ** phần "Go-to select" (prop `select`, `resource-select-missing`); mọi hành vi CS-13a-2 giữ nguyên
- `ui/src/App.tsx` — **chỉ** design.md §"App wiring" 1–8
- `ui/src/index.css` — chỉ token nếu thật cần (không hex)
- `openspec/changes/cs-16b-resource-goto/**` — evidence + tick checkbox (**không** sửa design/frozen interfaces)

Planner / design-gate scope (không phải implementer): `docs/vi/TASKS.md` (hàng CS-16), `docs/vi/design/ui-shell.md` §22, `docs/vi/design/ipc-contract.md` §23, `ui/src/lib/commands/registry.ts` + `schema.ts` (arg additive — **đã chốt ở `[red]`**, implementer không sửa), `feature.md` + `ui-ux.md` (designer), `design-review.md` (Claude).

READ-ONLY (acceptance tests + fixtures — không sửa, không skip; test-integrity chặn):
- Mới: `ui/src/lib/commands/{goto,recent,breadcrumb,jump.goto,palette.goto,registry.goto}.test.ts`, `ui/src/components/palette/CommandPalette.goto.test.tsx`, `ui/src/components/shell/Breadcrumb.test.tsx`, `ui/src/components/ResourceTable.select.test.tsx`, `ui/src/App.goto.test.tsx`
- Supersede đã làm ở `[red]` (design.md S1/S2): `ui/src/lib/commands/jump.test.ts`, `ui/src/lib/commands/palette.test.ts` — **không sửa thêm**
- Mọi `ui/src/**/*.test.ts(x)` cũ khác (đặc biệt `App.palette.test.tsx`, `App.resources.test.tsx`, `App.shell*.test.tsx`, `App.test.tsx`, `App.inspector.test.tsx`, `App.logs.test.tsx`, `CommandPalette.test.tsx`, `ResourceTable.test.tsx`, `registry.test.ts`, `keybindings.test.ts`, `cheatsheet.test.ts`) — phải xanh **không sửa**
- `ui/src/lib/discovery/fixtures.ts`, `ui/src/lib/mock-data.ts`

FORBIDDEN:
- Zone A (mọi path trong `zones.toml` [zone_a], gồm `docs/agent/**`); mọi file Rust / `crates/**`; `ui/src/lib/bindings.ts`; `ui/package.json` / lockfile (không dependency mới).
- `ui/src/lib/api.ts` (dùng lại `listResourceTable` / `discoverResources` — **không IPC mới**; nếu thấy cần IPC ⇒ dừng, escalate: Zone B, change riêng).
- `ui/src/lib/commands/{registry,schema,when,keybindings,cheatsheet}.ts` (registry/schema đã chốt ở `[red]`; không lệnh/phím/when mới), `ui/src/lib/discovery/**` (chỉ gọi), `ui/src/lib/shell/**` (không action shell mới), `ui/src/lib/filter/**`, `ui/src/lib/table/**`, `ui/src/lib/liveStore.ts`, `ui/src/components/{PodsTable,PodsUsageTable,ContextPicker,FilterBar}.tsx`, `ui/src/components/{inspector,logs}/**`, `ui/src/components/palette/CheatSheet.tsx`, `ui/src/components/shell/TabStrip.tsx`.

## Steps

- [x] 1. Planner: acceptance tests + stub (đỏ) + docs + supersede S1/S2 — commit `[red]` trên branch này
- [x] 2. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED (commit `c0ff679`, Reviewed-Commit `07db710`)
- [x] 3. `goto.ts` → `pnpm -C ui exec vitest run src/lib/commands/goto.test.ts` xanh (28/28)
- [x] 4. `recent.ts`, `breadcrumb.ts` → `recent.test.ts`, `breadcrumb.test.ts` xanh (8/8 + 7/7)
- [x] 5. `jump.ts` → `jump.test.ts` + `jump.goto.test.ts` xanh (7/7 S1 + 4/4)
- [x] 6. `palette.ts` → `palette.test.ts` + `palette.goto.test.ts` xanh (24/24 S2 + 25/25)
- [x] 7. `CommandPalette.tsx` → `CommandPalette.test.tsx` + `CommandPalette.goto.test.tsx` xanh (17/17 + 11/11)
- [x] 8. `Breadcrumb.tsx`, `ResourceTable.tsx` (`select`) → `Breadcrumb.test.tsx`, `ResourceTable.test.tsx` + `ResourceTable.select.test.tsx` xanh (4/4 + 26/26 + 7/7)
- [x] 9. `App.tsx` nối dây (§App wiring) → `App.goto` xanh **và** toàn bộ `App.*.test.tsx` cũ xanh không sửa — **BLOCKED:** `App.goto` 12/13; mọi `App.*.test.tsx` cũ xanh không sửa (102/103 sweep). B111 (`App.goto.test.tsx:263`) mâu thuẫn CS-18a B93 (merged) ⇒ escalate planner theo design.md:204, không sửa test. Chi tiết: EVD-cs-16b-1 §5.
- [x] 10. `just ui-check` · `BASE_REF=4cfccc3 just guard` (zoneA = 0, zoneB = 0, test-integrity OK) · `just check` (không đổi Rust — phải xanh) — guard EXIT 0 (zoneA=0 zoneB=0, test-integrity OK) + `just check` EXIT 0 (434/434); `just ui-check` EXIT 1 chỉ vì B111 (tsc + eslint xanh; vitest 960/961). Chờ planner giải quyết B111.
- [x] 11. Evidence EVD-cs-16b-1 (log thật) + EVD-cs-16b-2 (`deferred (pre-demo)`, DECISIONS #32)
- [x] 12. Claude review (+ `security-reviewer` nếu diff rời Zone C hoặc đụng registry ngoài arg đã chốt) — chờ B111 được planner giải quyết; diff hiện tại Zone C thuần.

## Verification

```
pnpm -C ui exec vitest run src/lib/commands src/components/palette src/components/shell src/components/ResourceTable src/App.goto.test.tsx
pnpm -C ui exec vitest run src/App                       # mọi test App cũ phải xanh
just ui-check && BASE_REF=4cfccc3 just guard
just check                                               # không đổi Rust; CARGO_BUILD_JOBS=2
```
Không có `just it` mới (không Rust, không IPC mới).

## Trạng thái test lúc commit `[red]` (đo thật — vitest)

| File | Test | Với stub |
|---|---|---|
| `ui/src/lib/commands/goto.test.ts` | 28 | **đỏ 25**; xanh 3 (hằng số frozen; list rỗng cho query ngắn/exact/không ns; trang lạ ⇒ null) |
| `ui/src/lib/commands/recent.test.ts` | 8 | **đỏ 7**; xanh 1 (picker/context không ghi) |
| `ui/src/lib/commands/breadcrumb.test.ts` | 7 | **đỏ 6**; xanh 1 (không window ⇒ `[]`) |
| `ui/src/lib/commands/jump.goto.test.ts` | 4 | **đỏ 3**; xanh 1 (kind trần / gvr key giữ CS-16a) |
| `ui/src/lib/commands/palette.goto.test.ts` | 25 | **đỏ 22**; xanh 3 (object search tắt = CS-16a; chưa connect; recent chỉ khi text rỗng + connect) |
| `ui/src/lib/commands/registry.goto.test.ts` | 4 | xanh 4 (descriptor frozen đã commit) |
| `ui/src/components/palette/CommandPalette.goto.test.tsx` | 11 | **đỏ 9**; xanh 2 (không `loadObjects` = CS-16a; đóng trước debounce ⇒ 0 load) |
| `ui/src/components/shell/Breadcrumb.test.tsx` | 4 | **đỏ 3**; xanh 1 (không crumb ⇒ null) |
| `ui/src/components/ResourceTable.select.test.tsx` | 7 | **đỏ 6**; xanh 1 (không `select` ⇒ không đổi gì) |
| `ui/src/App.goto.test.tsx` | 13 | **đỏ 13** |
| `ui/src/lib/commands/jump.test.ts` (S1) | 7 | **đỏ 1** (khẳng định đã supersede); xanh 6 |
| `ui/src/lib/commands/palette.test.ts` (S2) | 24 | xanh 24 |
| Toàn bộ test UI cũ khác | 819 | xanh, phải giữ xanh |

Tổng mới: **111 test (94 đỏ, 17 xanh guard)** + S1 đỏ 1. Không có reference implementation commit (planner không implement logic chính).

## Constraints

- Không `throw` ra khỏi render/effect/handler/loader path; lỗi loader thành state (`error` với `reason` của IpcError hoặc "request failed") — tương đương no-`unwrap`/`panic!`.
- Không `console.*`; không log query/tên object/selector; không `dangerouslySetInnerHTML`; không `eval`/`new Function`; `new RegExp` chỉ từ `pattern` descriptor (đã có) — grammar go-to không dựng regex từ input.
- UXR-10: 1 trang `GOTO_PAGE_LIMIT` (200)/list, không theo `continue`; ≤ 3 in-flight; ≤ 1 in-flight/kind; ≤ 18 list/lần mở palette; đổi tên không request; debounce 150 ms; unmount huỷ timer + bỏ kết quả.
- Secret: không nằm trong `GOTO_KINDS`; ô Table của Secret **không bao giờ** được đọc; không gọi API đọc data.
- DECISIONS #34: không lệnh/arg mới mang cluster/context/kubeconfig; `switchContext` chỉ do user (palette/menu); `parseGoto` từ chối mọi cờ ngoài `-n`/`--namespace`/`-A`/`--all-namespaces`.
- Màu qua token (eslint C1); mọi phần tử tương tác dùng được 100% bằng bàn phím; chuỗi cluster render text-only.
- Không IPC mới, không đổi `lib/api.ts`, không đổi keybinding/when, không lệnh registry mới.

## Definition of Done

- [x] Toàn bộ acceptance test mới xanh **không sửa test**; S1/S2 xanh; mọi test UI cũ khác xanh không sửa (111 + 850)
- [x] `just ui-check` + `BASE_REF=4cfccc3 just guard` xanh (zoneA = 0, zoneB = 0; test-integrity OK); `just check` xanh
- [x] Không dependency mới; không chạm file ngoài danh sách
- [x] Không request `pods` khi tab Pods live phủ scope (cache); Secret không lộ ô (test App)
- [x] Evidence EVD-cs-16b-1 (log) + EVD-cs-16b-2 (deferred pre-demo); PR template (Zone C, AI disclosure)

## Trạng thái implement (2026-11-13 — BLOCKED, escalate planner)

- Implementation commit `2dd73ba` (9 file UI được phép; không `[green]` vì B111). Test mới: **110/111 xanh**; S1/S2 + toàn bộ 850 test UI cũ xanh không sửa (đo thật: vitest 960/961, 89 file).
- **B111** (`App.goto.test.tsx:263`, `expect(tabsIn("right")).toHaveLength(0)`) đòi `zone-right` tồn tại trong DOM với 0 tab; CS-18a **B93** (merged, `feature.md:160`, `App.tsx:1843-1844` không đổi) bắt buộc zone rỗng vắng mặt khỏi DOM (neo xanh: `App.logs.test.tsx:180` + `App.shell.test.tsx`). Không implementation nào trong scope §App wiring 1–8 thoả cả hai ⇒ dừng, escalate planner (design.md:204), không sửa test. Đề xuất: đổi dòng 263 thành `expect(screen.queryByTestId("zone-right")).toBeNull()` hoặc supersede B93 tường minh.
- Gates (log thật trong `evidence/EVD-cs-16b-1.txt`): `CARGO_BUILD_JOBS=2 just check` EXIT 0 (434/434 Rust, fmt/clippy/deny sạch); `BASE_REF=4cfccc3 just guard` EXIT 0 (changed=33, zoneA=0, zoneB=0, test-integrity OK); `just ui-check` EXIT 1 — tsc + eslint xanh, vitest chỉ fail B111. Flake hiệu năng `search.hardening` (pre-existing, chỉ đỏ khi chạy song song cargo) đã disclose, không sửa.
- Không dependency mới, không IPC mới, không Rust, không file ngoài danh sách; `bindings.ts` drift EOL-only sau gen-types đã restore, không commit.

## Resolution (Claude, 2026-11-13)

- B111 was a planner test bug. The spec-owner ruling `7eda5b0` fixed line 263: it now accepts an absent `zone-right` (as CS-18a B93 requires) or a `zone-right` without tabs. No production code changed.
- Gates were measured again at HEAD after the ruling:
  - `just ui-check` passes: 961/961 tests in 89 files, tsc and eslint clean.
  - `BASE_REF=4cfccc3 just guard` passes: changed=35, zoneA=0, zoneB=0, test-integrity OK.
  - The verifier ran `just check`: 434/434.
- Claude review: Zone C only. Registry changes are limited to the frozen additive args. `select` is never placed in a request. The `switchContext` handler is unchanged (DECISIONS #34). No security review is needed.
- Steps 9, 10 and 12 and the DoD are complete. The earlier "BLOCKED" section above is kept as history.
