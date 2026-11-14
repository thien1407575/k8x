# CS-06b-2c-1 — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.
> Branch: `ai/oc/cs-06b-2c-columns-autocomplete` (base = `[red]` commits on `ai/cc/cs-06b-2c-columns-autocomplete`, planned on integration `1b0fa2f`).

## Allowed files (exact) — Zone per file

UI (**Zone C** — tất cả):
- `ui/src/lib/filter/route.ts` — **chỉ** kiểm ký tự điều khiển/bidi trong `routeToFilter` (design D-S1; vòng `charCodeAt`, không regex `\u0000` — eslint `no-control-regex`). Giữ 3 hằng số message đã khai báo ở `[red]`; không đổi `ROUTE_PARAMS`/encode/decode khác.
- `ui/src/lib/closeWait.ts` — thân `awaitPendingCloses` (design §closeWait). Giữ hằng số/kiểu/chữ ký.
- `ui/src/lib/liveMulti.ts` — thân `bufferPending`, `forceCollapse` (design §liveMulti); được tách helper chung với `collapseMulti` nếu kết quả `collapseMulti` không đổi. Không đổi export khác.
- `ui/src/lib/table/podColumns.ts` — thân `toggleColumnHidden`, `setColumnWidth`, `resetColumnWidth`, `normalizeColumnState` (+ helper nội bộ). Giữ hằng số/kiểu/chữ ký.
- `ui/src/lib/shell/shellStore.ts` — thân `setColumns` (reducer case) + `openOutcome` (design §shellStore). Không đổi action/semantics khác.
- `ui/src/lib/shell/activity.ts` — không cần sửa thêm (field `columns?` đã thêm ở `[red]`); chỉ doc nếu cần.
- `ui/src/components/PodsTable.tsx` — ẩn cột, độ rộng, tay nắm resize (chuột + bàn phím), `<th aria-label>` khi có tay nắm, `Object.hasOwn` cho `HEADER_SORT_COLUMN` (design §PodsTable). Giữ mọi cột/test id/hành vi cũ khi không truyền `columns`/`onColumnsChange`.
- `ui/src/components/PodsColumnsMenu.tsx` — component theo header của file (không icon mới, không glyph).
- `ui/src/App.tsx` — App wiring 1–6 (design §App wiring).
- `openspec/changes/cs-06b-2c-columns-autocomplete/**` trừ `design.md`, `proposal.md`, `specs/**` và các mục Allowed/READ-ONLY/FORBIDDEN của file này (evidence, tick Steps/DoD).

Planner / design-gate scope (không phải implementer): `openspec/changes/cs-06b-2c-columns-autocomplete/{proposal,design,tasks}.md`, `specs/pods-columns-route-hardening/spec.md`, `openspec/changes/cs-06b-2c-2-autocomplete-views/proposal.md`, `docs/vi/TASKS.md`; `feature.md` + `ui-ux.md` (designer); `design-review.md` (Claude).

READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn):
- mới: `ui/src/lib/filter/route.control.test.ts`, `ui/src/lib/shell/shellStore.open.test.ts`, `ui/src/lib/shell/shellStore.columns.test.ts`, `ui/src/lib/liveMulti.pending.test.ts`, `ui/src/lib/closeWait.test.ts`, `ui/src/lib/table/podColumns.test.ts`, `ui/src/components/PodsTable.columns.test.tsx`, `ui/src/components/PodsColumnsMenu.test.tsx`, `ui/src/App.route.agent.test.tsx`, `ui/src/App.close.test.tsx`, `ui/src/App.columns.test.tsx`
- cũ: mọi `ui/src/**/*.test.ts(x)`, mọi `crates/**/tests/**`, `ui/src/lib/mock-data.ts`, `ui/src/testing/**`

FORBIDDEN: **Zone A** (toàn bộ `zones.toml` `[zone_a]` — `docs/agent/**`, `.github/**`, `scripts/ci/**`, `crates/k8x-app/tauri.conf.json`, `crates/k8x-app/capabilities/**`, `*redact*`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`, `zones.toml`); **mọi file Zone B** (`crates/**`, `Cargo.toml`, `Cargo.lock`, `ui/package.json`, `ui/pnpm-lock.yaml`) — không Rust, không IPC, không dependency; `ui/src/lib/bindings.ts` (không commit kể cả khi hiện "modified" do CRLF), `ui/src/lib/api.ts`, `ui/src/lib/liveStore.ts`, `ui/src/lib/commands/**` (không command id mới, không đổi schema), `ui/src/components/icons/**` (không icon mới — `ICON_NAMES` bị assert), `ui/src/components/FilterBar.tsx`, `ui/src/components/PodsUsageTable.tsx`, `ui/src/lib/filter/{parse,sort,kubectl,columns,regex,apply}.ts`; đưa cột vào `Activity.route`/`toRouteQuery`; lưu/gửi `appliedText`; trả message codec/giá trị đã giải mã cho agent; `console.*`/log route, filter hay trạng thái cột; `dangerouslySetInnerHTML`; `throw` không bắt ở đường production (handler registry phải trả outcome).

## Steps (mỗi layer xanh riêng trước khi sang layer sau)

- [x] 0. Planner: acceptance tests + stub (đỏ) + docs — commits `[red]` `c1d98bf`, `056554a`. `BASE_REF=1b0fa2f just guard` phải `zoneA=0`.
- [x] 1. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED
- [x] 2. `route.ts` → `pnpm -C ui exec vitest run src/lib/filter` (`route.control` 4/4 + mọi test filter cũ)
- [x] 3. `closeWait.ts` + `liveMulti.ts` → `pnpm -C ui exec vitest run src/lib/closeWait src/lib/liveMulti` (`closeWait` 4/4, `liveMulti.pending` 4/4 + cũ)
- [x] 4. `podColumns.ts` + `shellStore.ts` → `pnpm -C ui exec vitest run src/lib/table src/lib/shell` (`podColumns` 7/7, `shellStore.columns` 4/4, `shellStore.open` 4/4 + cũ)
- [x] 5. `PodsTable.tsx` + `PodsColumnsMenu.tsx` → `pnpm -C ui exec vitest run src/components` (`PodsTable.columns` 6/6, `PodsColumnsMenu` 3/3 + cũ)
- [x] 6. `App.tsx` → `pnpm -C ui exec vitest run src/App` (`App.route.agent` 4/4, `App.close` 3/3, `App.columns` 3/3 + mọi App test cũ xanh **không sửa**)
- [x] 7. `just ui-check` · `BASE_REF=1b0fa2f just guard`
- [x] 8. Evidence EVD-cs-06b-2c-1-1…2 vào `evidence/` (EVD-1 = `deferred (pre-demo)` theo DECISIONS #32)
- [ ] 9. Claude review + **`security-reviewer` (bắt buộc — đóng L1–L4 review 2b; L2/L4 chặn CS-20)** — kết quả trong PR

## Verification

```
just ui-check                    # tsc + eslint + vitest
BASE_REF=1b0fa2f just guard      # zone-guard (zoneA=0, zoneB=0) + test-integrity
pnpm -C ui dev                   # mock mode: Columns menu, drag/keyboard resize, Alt+← / Alt+→
```
`just check` (Rust) không bắt buộc — 2c-1 không được chạm Rust.

## Trạng thái test lúc commit `[red]` (đo thật — `vitest run`, `tsc --noEmit` + `eslint src` sạch)

| Suite / file | Test | Với stub |
|---|---|---|
| `ui/src/lib/filter/route.control.test.ts` | 4 | **đỏ 3**; xanh 1 guard (unicode thường + param lạ vẫn decode) |
| `ui/src/lib/shell/shellStore.open.test.ts` | 4 | **đỏ 3**; xanh 1 guard (open bị từ chối ⇒ id null, cùng state) |
| `ui/src/lib/shell/shellStore.columns.test.ts` | 4 | **đỏ 4** |
| `ui/src/lib/liveMulti.pending.test.ts` | 4 | **đỏ 3**; xanh 1 guard (đã collapse ⇒ cùng reference) |
| `ui/src/lib/closeWait.test.ts` | 4 | **đỏ 3**; xanh 1 guard (set rỗng ⇒ settled) |
| `ui/src/lib/table/podColumns.test.ts` | 7 | **đỏ 6**; xanh 1 guard (hằng số) |
| `ui/src/components/PodsTable.columns.test.tsx` | 6 | **đỏ 5**; xanh 1 guard (không prop ⇒ bảng cũ) |
| `ui/src/components/PodsColumnsMenu.test.tsx` | 3 | **đỏ 3** |
| `ui/src/App.route.agent.test.tsx` | 4 | **đỏ 4** |
| `ui/src/App.close.test.tsx` | 3 | **đỏ 1**; xanh 2 guard (unmount đóng mọi watch; buffer tràn ⇒ cảnh báo + đóng hết) |
| `ui/src/App.columns.test.tsx` | 3 | **đỏ 3** |
| UI cũ | 1222 | xanh, phải giữ xanh |
| Rust | — | không đổi (không file Rust nào trong diff) |

Tổng UI: **1268 (38 đỏ, 1230 xanh)**. Sau implement: 1268/1268 xanh (đã chứng minh bằng reference implementation không commit).

## Constraints

- Không I/O mới; không IPC/command mới; không dependency; `bindings.ts` không đổi.
- Route chỉ qua `toRouteQuery(ast)` — **không bao giờ** `appliedText`; cột **không** vào route.
- Agent: lỗi route = `INVALID_ROUTE_MESSAGE`; `ok: true` chỉ khi route canonical đã nằm trên tab; không `allowLarge`, không connect, không đổi cluster/context.
- Bounds: route ≤ 8192 (và canonical ≤ 8192 mới báo ok); buffer mở subset ≤ 50 000 upsert; chờ đóng ≤ 5 000 ms; độ rộng cột 48–640 px (bước 16/64); `hidden` untrusted ≤ 32 mục.
- Đổi cột không bao giờ gọi `startWatch`, không đổi route, không đổi `lastAppliedRef`.
- Render text-only; màu qua token (eslint C1); không glyph/icon mới (DECISIONS #36); tay nắm resize không có text, `<th aria-label>` giữ tên header.

## Definition of Done

- [x] Toàn bộ acceptance test xanh **không sửa test**; test cũ vẫn xanh (UI 1268/1268; Rust không đổi)
- [x] `just ui-check` + `BASE_REF=1b0fa2f just guard` xanh (zoneA = 0, zoneB = 0, test-integrity OK, 0 manifest đổi)
- [x] Không dependency mới; không chạm file ngoài danh sách; `bindings.ts` không đổi
- [x] Evidence EVD-cs-06b-2c-1-2 (log thật); EVD-1 `deferred (pre-demo)`
- [ ] Review Claude + `security-reviewer` APPROVE — kết quả trong PR; PR template (AI disclosure)
