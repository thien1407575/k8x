# CS-06b-2b — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.
> Branch: `ai/oc/cs-06b-2b-columns-views` (base `2adb22f (rebased; planned on ace44f4)` = `ai/cc/p1-integration`).

## Allowed files (exact) — Zone per file

UI (**Zone C** — tất cả):
- `ui/src/lib/filter/sort.ts` — thân `sortPathOf`, `nextHeaderSort`; `parseSortPath` nhận `-` đứng đầu (desc); `sortRows` desc (design §sort.ts). Giữ mọi hằng số/kiểu/chữ ký đã khai báo ở `[red]`; spec tăng dần **không** có key `desc`.
- `ui/src/lib/filter/parse.ts` — **chỉ** nhãn chip sort (`--sort-by=-<path>` khi desc). Không đổi grammar khác.
- `ui/src/lib/filter/kubectl.ts` — **chỉ** từ chối sort giảm dần (message chứa `descending`).
- `ui/src/lib/filter/route.ts` — encode/decode `L`, `sl`, `sort=-<path>`; `q` guard thêm `labelColumns`/`showLabels`; thân `canonicalFilter`. Giữ `ROUTE_PARAMS` (đã đặt ở `[red]`).
- `ui/src/lib/liveMulti.ts` — thân `partLoad`, `collapseMulti`; luật 0–3 của `multiView` theo header (design D1). Giữ `subscribeMulti`/`applyMultiBatch` (chỉ được thêm short-circuit cho state `collapsed` nếu cần — kết quả phải như header).
- `ui/src/lib/shell/shellStore.ts` — thân `setRoute` + `OpenRequest.route` (design §shellStore). Không đổi action/semantics khác.
- `ui/src/lib/shell/activity.ts` — không cần sửa thêm (field `route?` đã thêm ở `[red]`); chỉ doc nếu cần.
- `ui/src/lib/commands/registry.ts` — không cần sửa thêm (arg `route` đã thêm ở `[red]`); chỉ doc nếu cần.
- `ui/src/components/PodsTable.tsx` — header sort (`sort`, `onSort`, nút `pods-sort-<column>`, `aria-sort`); giữ mọi cột/test id/hành vi cũ; mũi tên hướng **chỉ bằng CSS** (không thêm text node).
- `ui/src/App.tsx` — App wiring 1–6 (design §App wiring).
- `openspec/changes/cs-06b-2b-columns-views/**` trừ `design.md`, `proposal.md`, `specs/**` và các mục Allowed/READ-ONLY/FORBIDDEN của file này (evidence, tick Steps/DoD).

Planner / design-gate scope (không phải implementer): `openspec/changes/cs-06b-2b-columns-views/{proposal,design,tasks}.md`, `specs/filter-sort-route/spec.md`, `openspec/changes/cs-06b-2c-columns-autocomplete/proposal.md`, `docs/vi/TASKS.md`, `docs/vi/design/ui-shell.md`; `feature.md` + `ui-ux.md` (designer); `design-review.md` (Claude).

READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn):
- mới: `ui/src/lib/filter/sort.desc.test.ts`, `ui/src/lib/filter/route.labels.test.ts`, `ui/src/lib/liveMulti.cap.test.ts`, `ui/src/lib/shell/shellStore.route.test.ts`, `ui/src/lib/commands/registry.route.test.ts`, `ui/src/components/PodsTable.sort.test.tsx`, `ui/src/App.sort.test.tsx`, `ui/src/App.route.test.tsx`, `ui/src/App.subset.close.test.tsx`
- cũ: mọi `ui/src/**/*.test.ts(x)` (kể cả `route.test.ts` đã supersede S1 — design.md §Superseded tests), mọi `crates/**/tests/**`, `ui/src/lib/mock-data.ts`

FORBIDDEN: **Zone A** (toàn bộ `zones.toml` `[zone_a]` — đặc biệt `crates/k8x-app/tauri.conf.json`, `crates/k8x-app/capabilities/**` (scheme `k8x://` = Claude Zone A follow-up), `*redact*`, `docs/agent/**`, `.github/**`, `scripts/ci/**`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`, `zones.toml`); **mọi file Zone B** (`crates/**`, `Cargo.toml`, `Cargo.lock`, `ui/package.json`, `ui/pnpm-lock.yaml`) — không Rust, không IPC, không dependency; `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `ui/src/lib/liveStore.ts`; `ui/src/components/FilterBar.tsx`, `ui/src/components/PodsUsageTable.tsx`; `ui/src/lib/filter/{columns,regex,apply}.ts`; mọi command id/test id mới ngoài design; lưu/gửi `appliedText` vào route/shell/audit; `console.*`/log của route hay filter; `dangerouslySetInnerHTML`; `unwrap`-tương đương ném lỗi không bắt ở đường production (`throw` trong handler registry — handler phải trả outcome).

## Steps (mỗi layer xanh riêng trước khi sang layer sau)

- [x] 0. Planner: acceptance tests + stub (đỏ) + docs — commit `[red]` (SHA trong báo cáo planner). `BASE_REF=2adb22f (rebased; planned on ace44f4) just guard` phải `zoneA=0`.
- [x] 1. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED
- [x] 2. `sort.ts` + chip `parse.ts` + `kubectl.ts` → `pnpm -C ui exec vitest run src/lib/filter` (`sort.desc` 9/9 + mọi test filter cũ)
- [x] 3. `route.ts` → `pnpm -C ui exec vitest run src/lib/filter/route` (`route.labels` 7/7 + `route.test` 6/6)
- [x] 4. `liveMulti.ts` → `pnpm -C ui exec vitest run src/lib/liveMulti` (`liveMulti.cap` 10/10 + `liveMulti` 13/13)
- [x] 5. `shellStore.ts` → `pnpm -C ui exec vitest run src/lib/shell src/lib/commands` (`shellStore.route` 7/7, `registry.route` 2/2 + cũ)
- [x] 6. `PodsTable.tsx` → `pnpm -C ui exec vitest run src/components/PodsTable` (`PodsTable.sort` 4/4 + cũ)
- [x] 7. `App.tsx` → `pnpm -C ui exec vitest run src/App` (`App.sort` 4/4, `App.route` 6/6, `App.subset.close` 3/3 + mọi App test cũ xanh **không sửa**)
- [x] 8. `just ui-check` · `BASE_REF=2adb22f (rebased; planned on ace44f4) just guard`
- [x] 9. Evidence EVD-cs-06b-2b-1…2 vào `evidence/` (EVD-1 = `deferred (pre-demo)` theo DECISIONS #32)
- [ ] 10. Claude review (+ `security-reviewer` khuyến nghị — đóng MEDIUM/LOW của 2a, thêm arg agent-reachable) — kết quả trong PR

## Verification

```
just ui-check                    # tsc + eslint + vitest
BASE_REF=2adb22f (rebased; planned on ace44f4) just guard      # zone-guard (zoneA=0, zoneB=0) + test-integrity
pnpm -C ui dev                   # mock mode: click headers; filter tab → Alt+← / Alt+→; -n a,b
```
`just check` (Rust) không bắt buộc — 2b không được chạm Rust; chạy nếu nghi ngờ.

## Trạng thái test lúc commit `[red]` (đo thật — `just ui-check`)

| Suite / file | Test | Với stub |
|---|---|---|
| `ui/src/lib/filter/sort.desc.test.ts` | 9 | **đỏ 8**; xanh 1 guard (dạng `-` sai bị từ chối) |
| `ui/src/lib/filter/route.labels.test.ts` | 7 | **đỏ 6**; xanh 1 (`ROUTE_PARAMS` — hằng số stub) |
| `ui/src/lib/liveMulti.cap.test.ts` | 10 | **đỏ 8**; xanh 2 guard (resubscribe không đếm trùng; không tooLarge ⇒ cùng reference) |
| `ui/src/lib/shell/shellStore.route.test.ts` | 7 | **đỏ 4**; xanh 3 guard (không chạm focus/history; id lạ/kind khác/quá dài ⇒ cùng state; route ở open kind khác bị bỏ) |
| `ui/src/lib/commands/registry.route.test.ts` | 2 | xanh 2 (schema `route` đã thêm ở `[red]` — guard) |
| `ui/src/components/PodsTable.sort.test.tsx` | 4 | **đỏ 3**; xanh 1 guard (không `onSort` ⇒ header cũ) |
| `ui/src/App.sort.test.tsx` | 4 | **đỏ 4** |
| `ui/src/App.route.test.tsx` | 6 | **đỏ 5**; xanh 1 guard (Esc xoá filter của tab) |
| `ui/src/App.subset.close.test.tsx` | 3 | **đỏ 3** |
| UI cũ (gồm `route.test.ts` supersede S1) | 1052 | xanh, phải giữ xanh |
| Rust | 486 | không đổi (không file Rust nào trong diff) |

Tổng UI: **1104 (41 đỏ, 1063 xanh)**. Sau implement: 1104/1104 xanh.

## Constraints

- Không I/O mới; không IPC/command Rust mới; không dependency; `bindings.ts` không đổi.
- Mọi thứ lưu/chia sẻ (route của tab, deep link, audit) đi qua `toRouteQuery(ast)` — **không bao giờ** `appliedText`.
- Restore/deep link luôn `allowLarge: false`; route untrusted luôn đi qua `routeToFilter` trước khi đổi state.
- Mở/đóng watch vẫn serialize trên `watchChain`; lượt mới **chờ mọi lần đóng đang treo** (D2); đóng mọi watch cũ trước khi mở watch mới.
- Bounds: route ≤ 8192; trần gộp 50 000 tính cả staging; ngưỡng 2000 tính snapshot dự kiến.
- Render text-only; màu qua token (eslint C1); mũi tên sort chỉ bằng CSS.

## Definition of Done

- [x] Toàn bộ acceptance test xanh **không sửa test**; test cũ vẫn xanh (UI 1104/1104; Rust không đổi)
- [x] `just ui-check` + `BASE_REF=2adb22f (rebased; planned on ace44f4) just guard` xanh (zoneA = 0, zoneB = 0, test-integrity OK, 0 manifest đổi)
- [x] Không dependency mới; không chạm file ngoài danh sách; `bindings.ts` không đổi
- [x] Evidence EVD-cs-06b-2b-2 (log thật); EVD-1 `deferred (pre-demo)`
- [ ] Review Claude (+ `security-reviewer` khuyến nghị) — kết quả trong PR; PR template (AI disclosure)
