# CS-06b-1 — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.

## Allowed files (exact)

UI (Zone C):
- `ui/src/lib/filter/columns.ts` (thân stub; giữ hằng số/kiểu/chữ ký)
- `ui/src/lib/filter/sort.ts` (thân stub; giữ `SORT_PATHS`/kiểu/chữ ký)
- `ui/src/lib/filter/kubectl.ts` (thân stub; giữ kiểu/chữ ký)
- `ui/src/lib/filter/route.ts` (thân stub; giữ hằng số/kiểu/chữ ký)
- `ui/src/lib/filter/parse.ts` — grammar v2 (caps, paste mode, column terms, `--sort-by`, `-o`), chips sort/output, doc header; **không** đổi kiểu/hằng số đã khai báo, **không** đổi hành vi CS-06 ngoài design.md §Behaviour changes; field AST v2 phải **vắng mặt** khi mặc định
- `ui/src/lib/filter/apply.ts` — chỉ doc header (nhánh `column` đã nối ở `[red]`)
- `ui/src/lib/clipboard.ts` (thân stub)
- `ui/src/components/FilterBar.tsx` — `filter-ignored`, `copy-kubectl`, `copy-kubectl-status`, placeholder; giữ mọi hành vi/test id CS-06
- `ui/src/App.tsx` — **chỉ** `sortRows(...)` trên `visibleRows` + prop `kubectlTarget` cho `FilterBar` (+ import)
- `openspec/changes/cs-06b-1-filter-kubectl/**` trừ `design.md`, `proposal.md`, `specs/**` và các mục Allowed/READ-ONLY/FORBIDDEN của file này (evidence, tick Steps/DoD)

Planner / design-gate scope (không phải implementer): `docs/vi/TASKS.md`, `docs/vi/design/ui-shell.md`, `feature.md` + `ui-ux.md` (designer), `design-review.md` (Claude).

READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn):
- mới: `ui/src/lib/filter/columns.test.ts`, `ui/src/lib/filter/sort.test.ts`, `ui/src/lib/filter/kubectl.test.ts`, `ui/src/lib/filter/route.test.ts`, `ui/src/lib/filter/parse.kubectl.test.ts`, `ui/src/components/FilterBar.kubectl.test.tsx`, `ui/src/App.kubectl.test.tsx`
- cũ: mọi `ui/src/**/*.test.ts(x)` (kể cả `parse.test.ts` đã được planner cập nhật — design.md §Superseded tests), `ui/src/lib/mock-data.ts`

FORBIDDEN: Zone A (`crates/k8x-app/capabilities/**`, `crates/k8x-app/tauri.conf.json`, `crates/k8x-kube/src/{auth,kubeconfig}/**`, `crates/k8x-kube/src/client.rs`, `*redact*`, `docs/agent/**`, `zones.toml`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`); mọi file Rust (`crates/**`) và `ui/src/lib/bindings.ts` (không IPC mới); `ui/src/lib/api.ts`; `ui/package.json`, `ui/pnpm-lock.yaml` (không dependency mới — kể cả `@tauri-apps/plugin-clipboard-manager`); `ui/src/lib/filter/regex.ts` (tái dùng `compileSafeRegex` nguyên trạng); `ui/src/components/PodsTable.tsx` (resize/ẩn cột = CS-06b-2); `ui/src/lib/shell/**`; `ui/src/lib/liveStore.ts`; thực thi/shell-out/`eval`/`new Function` dưới mọi hình thức; `dangerouslySetInnerHTML`; đọc clipboard.

## Steps (mỗi layer xanh riêng trước khi sang layer sau)

- [x] 0. Planner: acceptance tests + stub (đỏ) + docs — commit `[red]` `cf9cb96`. `BASE_REF=ai/cc/p1-integration just guard` tại `cf9cb96`: `zone-guard: changed=22 zoneA=0 zoneB=0` · `test-integrity: OK` (sửa superseded trong `parse.test.ts` không bị gắn cờ). Branch do dispatcher đặt: `ai/oc/cs-06b-filter-slice2` (lệch quy ước `ai/oc/<change-id>` — giữ nguyên).
- [ ] 1. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED
- [ ] 2. `columns.ts` → `pnpm -C ui exec vitest run src/lib/filter/columns.test.ts` (12/12)
- [ ] 3. `sort.ts` → `pnpm -C ui exec vitest run src/lib/filter/sort.test.ts` (7/7)
- [ ] 4. `parse.ts` grammar v2 → `pnpm -C ui exec vitest run src/lib/filter` (`parse.kubectl` 18/18 + `parse`/`apply`/`regex*` cũ vẫn xanh)
- [ ] 5. `kubectl.ts` → `pnpm -C ui exec vitest run src/lib/filter/kubectl.test.ts` (8/8)
- [ ] 6. `route.ts` → `pnpm -C ui exec vitest run src/lib/filter/route.test.ts` (6/6)
- [ ] 7. `clipboard.ts` + `FilterBar.tsx` → `pnpm -C ui exec vitest run src/components/FilterBar` (kubectl 9/9 + CS-06 5/5)
- [ ] 8. `App.tsx` → `pnpm -C ui exec vitest run src/App` (`App.kubectl` 4/4 + mọi App test cũ xanh **không sửa**)
- [ ] 9. `just ui-check` (tsc + eslint + vitest) · `BASE_REF=ai/cc/p1-integration just guard`
- [ ] 10. Evidence EVD-cs-06b-1-1…3 vào `openspec/changes/cs-06b-1-filter-kubectl/evidence/` (EVD-3 output thật; EVD-1/2 = "manual check needed" + quy trình quay nếu không có GUI)
- [ ] 11. Claude review (Zone C; khuyến nghị chạy `security-reviewer` vì có parse input untrusted + output đi vào shell/clipboard)

## Verification

```
pnpm -C ui exec tsc --noEmit
pnpm -C ui lint
pnpm -C ui exec vitest --run
just ui-check && BASE_REF=ai/cc/p1-integration just guard
pnpm -C ui dev        # mock mode: lọc cột, sort, dán lệnh, Copy as kubectl
```
Không có thay đổi Rust → không cần `just check`/`cargo nextest` cho change này (chạy nếu muốn xác nhận không drift: `just gen-types && git diff --exit-code ui/src/lib/bindings.ts`).

## Trạng thái test lúc commit `[red]` (đo thật — `pnpm -C ui exec vitest --run`)

| File | Test | Với stub |
|---|---|---|
| `ui/src/lib/filter/columns.test.ts` | 12 | **đỏ 10**; xanh 2 guard (tên lạ vẫn là text; duration sai → `null`) |
| `ui/src/lib/filter/sort.test.ts` | 7 | **đỏ 7** |
| `ui/src/lib/filter/parse.kubectl.test.ts` | 18 | **đỏ 14**; xanh 4 guard (tên lạ `:`/`=` vẫn text; `-L`/`--show-labels`/`-w` gõ tay vẫn unsupported; cờ lạ báo theo tên không echo value; `kubectl`/`k`/`oc` đơn lẻ vẫn text) |
| `ui/src/lib/filter/kubectl.test.ts` | 8 | **đỏ 7**; xanh 1 guard (từ chối control char / context rỗng) |
| `ui/src/lib/filter/route.test.ts` | 6 | **đỏ 5**; xanh 1 guard (AST rỗng → `""`) |
| `ui/src/components/FilterBar.kubectl.test.tsx` | 9 | **đỏ 7**; xanh 2 guard (không notice khi gõ tay; không nút khi thiếu target) |
| `ui/src/App.kubectl.test.tsx` | 4 | **đỏ 4** |
| UI cũ (32 file, gồm `parse.test.ts` đã supersede 1 phần tử) | 287 | xanh, phải giữ xanh — planner đã rà mọi chuỗi filter trong test cũ (`ok/err/applyFilter/submit/setup`): **không** chuỗi nào rơi vào §Behaviour changes 2–5 (không bắt đầu bằng `kubectl/kubecolor/oc/k get`, không term trần `<cột><op>`, không `<chữ>`+`>`/`<`, đều ≤ 8192/128) ⇒ không có superseded test nào khác |

Tổng: **UI 351 test (54 đỏ, 297 xanh)**. Sau implement: 351/351. Rust: không đổi (không chạy ở `[red]` — change không chạm `crates/**`).

## Constraints

- Thuần TS, không I/O ngoài `navigator.clipboard.writeText` (chỉ trong `clipboard.ts`, chỉ khi click).
- Không dựng `RegExp` từ input người dùng ngoài `compileSafeRegex`; duration/column/sort = scan tay + whitelist.
- Bounds: input ≤ 8192 ký tự, ≤ 128 token; column value ≤ 253; duration ≤ 32; sort path ≤ 256; route query ≤ 8192; selector ≤ 4096 (CS-06).
- Không bao giờ đưa value của cờ bị bỏ (paste) vào AST/chip/lỗi/route/clipboard; thông báo lỗi chỉ nêu **tên** cờ.
- Render text-only; màu qua token (eslint C1); mọi control là phần tử thật, dùng được bằng bàn phím.

## Definition of Done

- [ ] Toàn bộ acceptance test xanh **không sửa test**; test cũ vẫn xanh (UI 351/351)
- [ ] `just ui-check` + `BASE_REF=ai/cc/p1-integration just guard` xanh (zoneA = 0, test-integrity OK, 0 manifest đổi)
- [ ] Không dependency mới; không chạm file ngoài danh sách; không file Rust/bindings đổi
- [ ] Copy as kubectl kiểm thủ công trên webview thật (Windows WebView2 tối thiểu): clipboard nhận đúng lệnh, dán vào shell chạy ra cùng tập pod (EVD-2)
- [ ] Review Claude (+ `security-reviewer` khuyến nghị) — kết quả trong PR
- [ ] Evidence EVD-cs-06b-1-1…3; PR template (Zone C, AI disclosure)
