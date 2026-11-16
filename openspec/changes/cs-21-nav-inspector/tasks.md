# CS-21 — Tasks

> Gate (DECISIONS #28): trước khi code mỗi slice phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG tạo/sửa `design-review.md`. Mỗi slice = 1 branch `ai/oc/cs-21-<slice>` (21-2b: `ai/cc/cs-21-2b-object-view`) từ HEAD integration lúc bắt đầu. **Một heavy worker tại một thời điểm.** Thứ tự: 21-0 → 21-1 → 21-2a → 21-2b (song song được) → 21-2c.

Acceptance tests đang đỏ (commit `[red]` trên `ai/cc/cs-21-nav-inspector`): xem bảng cuối. Test của slice sau (21-2c, 21-2b Rust) do planner viết khi slice được xếp lịch.

## Allowed files (exact)

### 21-0 Demo fixtures (OpenCode)
- `ui/src/lib/mock/demo.ts` (thân hàm; **không** đổi chữ ký/`DEMO_GVRS`) và `ui/src/lib/mock/*.ts` mới (dữ liệu tách file)
- `ui/src/lib/api.ts` — **chỉ** nhánh `isMockMode()` của `discoverResources`, `listResourceTable`
- `ui/src/lib/manifest/manifest.ts` — **chỉ** nhánh mock của `viewManifest`
- `openspec/changes/cs-21-nav-inspector/**` — evidence + tick checkbox
- READ-ONLY: `ui/src/lib/mock/demo.test.ts`, `ui/src/lib/discovery/fixtures.ts`, `ui/src/lib/mock-data.ts`, mọi test cũ

### 21-1 Navigation (OpenCode; escalation Sonnet)
- `ui/src/lib/nav/tree.ts`, `ui/src/lib/nav/navState.ts` (thân hàm)
- `ui/src/components/shell/Sidebar.tsx`
- `ui/src/App.tsx` — **chỉ** design.md §21-1 "App wiring" 1–6
- `ui/src/components/ResourceTable.tsx` — **chỉ** bố cục header (tiêu đề kind + count), không đổi test id/hành vi
- `ui/src/index.css` — chỉ token nếu thật cần (không hex)
- **(ruling A, 2026-11-16)** `ui/src/lib/commands/registry.ts` (thêm id thứ 28 `workbench.toggleSideBar` ở cuối + descriptor), `ui/src/lib/commands/keybindings.ts` (thêm 1 hàng `mod+b`), `ui/src/App.tsx` (thêm handler `workbench.toggleSideBar` trong bảng handlers — nới "chỉ wiring 1–6")
- **(ruling B, 2026-11-16)** `ui/src/lib/api.ts` — **chỉ** nhánh `isMockMode()` của `discoverResources` (đọc `VITE_K8X_DEMO`); không đụng `isMockMode()`
- READ-ONLY: `ui/src/lib/commands/{registry.sidebar,registry.goto,registry,keybindings}.test.ts`, `ui/src/App.navToggle.test.tsx`, `ui/src/lib/api.demo.test.ts`, `ui/src/lib/discovery/fixtures.ts`, `ui/src/lib/mock/demo.ts` (không append MOCK_DISCOVERY), `ui/src/lib/nav/{tree,navState}.test.ts`, `ui/src/components/shell/Sidebar.test.tsx`, `ui/src/App.nav.test.tsx`, mọi test cũ (đặc biệt `App.*.test.tsx`, `Breadcrumb.test.tsx`, `ResourceTable*.test.tsx`)

### 21-2a Mở panel + ObjectInspector (OpenCode; escalation Sonnet)
- `ui/src/lib/inspect/object.ts`, `ui/src/components/inspector/ObjectInspector.tsx` (thân)
- `ui/src/components/PodsTable.tsx` — **chỉ** `openOnClick` (nhánh `onRowClick`)
- `ui/src/components/ResourceTable.tsx` — **chỉ** `onRowAction` (`onKeyDown` + `onRowClick`); `onSelectionChange` nếu kickoff chốt
- `ui/src/App.tsx` — **chỉ** wiring 21-2a (snapshot map, `openInspector`/`openYaml` generic, nhánh `inspector`/`yaml` render, truyền `openOnClick`/`onRowAction`)
- `ui/src/lib/commands/registry.ts` + `schema.ts` — **chỉ** arg additive `gvr?` đã chốt ở commit `[red]` kickoff (implementer không tự sửa)
- READ-ONLY: `ui/src/lib/inspect/object.test.ts`, `ObjectInspector.test.tsx`, `PodsTable.click.test.tsx`, `ResourceTable.rowaction.test.tsx` + mọi test cũ

### 21-2b Backend (Sonnet + security-reviewer) — Zone B
- `crates/k8x-kube/src/object_view.rs` (mới), `crates/k8x-kube/src/lib.rs` (chỉ `mod`), `crates/k8x-app/src/object_view.rs` (mới), `crates/k8x-app/src/lib.rs` (chỉ đăng ký lệnh), `crates/k8x-kube/tests/object_view*.rs`, `ui/src/lib/bindings.ts` (regenerate)
- FORBIDDEN: mọi Zone A (`client.rs`, `auth/*`, `capabilities/*`, `tauri.conf.json`…), sửa `resource_events`/`resource_manifest_view`/`manifest.rs`/`events.rs` có sẵn (chỉ import helper nếu cần ⇒ nếu phải sửa, dừng + escalate)

### 21-2c Thân panel (OpenCode) — tạo file khi kickoff
- `ui/src/components/inspector/object/*.tsx` (mới), `ui/src/lib/inspect/objectView.ts` (mới, JSON parse + cap), `ui/src/lib/api.ts` (wrapper 2 lệnh + nhánh mock dùng `demoEvents`/`demoManifest`), `ui/src/components/inspector/ObjectInspector.tsx`, `ui/src/App.tsx` (nối loader)

### FORBIDDEN (mọi slice Zone C)
- Zone A (`zones.toml`, `docs/agent/**`, `AGENTS.md`…); mọi `crates/**`; `ui/src/lib/bindings.ts`; `ui/package.json`/lockfile (không dependency mới); `registry.ts`/`schema.ts`/`keybindings.ts` ngoài ngoại lệ ghi ở 21-2a; `ui/src/lib/discovery/**`, `ui/src/lib/shell/**`, `ui/src/lib/filter/**`, `ui/src/lib/liveStore.ts`, `ContextPicker`, `NamespacePicker`, `FilterBar`, `components/{logs,terminal,yaml,mutation}/**`, `Breadcrumb.tsx`/`TabStrip.tsx` (trừ khi design gate ghi rõ).

## Steps

- [x] 0. Planner: spec + acceptance tests `[red]` + stub (commit này)
- [ ] 21-0.1 Design gate (`feature.md`/`ui-ux.md` → `design-review.md` APPROVED) → 21-0.2 `demo.ts` + dữ liệu → `vitest run src/lib/mock` xanh → 21-0.3 nối nhánh mock `api.ts`/`manifest.ts` → `just ui-check` → 21-0.4 **web demo: `pnpm -C ui build` + `pnpm -C ui preview`, maintainer review** → merge
- [ ] 21-1.1 Design gate → 21-1.2 `tree.ts`, `navState.ts` → `vitest run src/lib/nav` xanh → 21-1.3 `Sidebar.tsx` → `Sidebar.test.tsx` xanh → 21-1.4 `App.tsx` wiring → `App.nav.test.tsx` **và** toàn bộ `App.*.test.tsx` cũ xanh không sửa → 21-1.5 `just ui-check` + `just guard` → 21-1.6 **web demo review** → merge
- [x] 21-2a.1 Planner kickoff: test registry `gvr?` + `onSelectionChange` `[red]` (xong, xem "21-2a.1 kickoff" cuối file); Design gate → 21-2a.2 `object.ts` → 21-2a.3 `ObjectInspector.tsx` → 21-2a.4 Pods/ResourceTable props → 21-2a.5 `App.tsx` wiring + toàn bộ test cũ xanh → 21-2a.6 `just ui-check` + `just guard` → 21-2a.7 **web demo review** → merge
- [x] 21-2b.1 Planner viết Rust red tests + `security-reviewer` đọc threat model → 21-2b.2 implement → `cargo nextest run -p k8x-kube object_view` + `just check && just guard` (+ `just it object_view` trên kind) → 21-2b.3 `security-reviewer` APPROVE → merge (không có web demo — backend; demo cùng 21-2c)
- [ ] 21-2c.1 Planner viết red tests; Design gate → 21-2c.2 implement → `just ui-check` + `just guard` → 21-2c.3 **web demo review** → merge

## Verification

```
pnpm -C ui exec vitest run src/lib/mock src/lib/nav src/lib/inspect/object.test.ts \
  src/components/shell/Sidebar.test.tsx src/components/inspector/ObjectInspector.test.tsx \
  src/components/PodsTable.click.test.tsx src/components/ResourceTable.rowaction.test.tsx src/App.nav.test.tsx
pnpm -C ui exec vitest run src/App                    # mọi test App cũ phải xanh không sửa
just ui-check && BASE_REF=<base> just guard
pnpm -C ui build && pnpm -C ui preview                # web demo (fixture mode) — maintainer review
just check                                            # chỉ bắt buộc cho 21-2b (CARGO_BUILD_JOBS=4)
```

## Constraints

- Không `unwrap/expect/panic!` ở production path (Rust 21-2b); không `unsafe`; không log body/token/Secret value; không dependency mới.
- Không sửa acceptance test để xanh; escalate sau 2 lần CI đỏ.
- Mọi chuỗi từ cluster = text; cap độ dài; không auto-link; Secret không reveal.
- Navigation không bao giờ mang cluster/context (DECISIONS #34).

## Definition of Done (mỗi slice)

- [ ] Acceptance tests của slice xanh; test cũ xanh không sửa; `just ui-check` + `just guard` xanh
- [ ] Không dependency/`unsafe` mới; Zone đúng (21-2b: `security-reviewer` APPROVE)
- [ ] **Web demo (`pnpm build` + `pnpm preview`) đã được maintainer xem và duyệt**
- [ ] PR từ template: AI disclosure + Zone + checklist + Evidence (EVD GUI thủ công hoãn theo DECISIONS #32)

## Gap đã biết (planner ghi thẳng, không giấu)

- Chưa có red test cho: registry `gvr?` (21-2a), `onSelectionChange` (21-2a), RBAC "no permission" group (21-1, nếu Q-rbac được duyệt), Rust 21-2b, toàn bộ 21-2c — theo nguyên tắc spec just-in-time; kickoff của slice đó thêm.
- `resource.delete` cho kind cluster-scoped: không hỗ trợ (backend), follow-up.

## Trạng thái test lúc commit `[red]` (đo thật — vitest, worktree `cs-21`)

| File | Test | Với stub |
|---|---|---|
| `ui/src/lib/mock/demo.test.ts` | 10 | **đỏ 10** (stub ném lỗi) |
| `ui/src/lib/nav/tree.test.ts` | 12 | **đỏ 12** |
| `ui/src/lib/nav/navState.test.ts` | 9 | **đỏ 9** |
| `ui/src/components/shell/Sidebar.test.tsx` | 9 | **đỏ 9** (stub render `null`) |
| `ui/src/App.nav.test.tsx` | 4 | **đỏ 4** |
| `ui/src/lib/inspect/object.test.ts` | 8 | **đỏ 8** |
| `ui/src/components/inspector/ObjectInspector.test.tsx` | 9 | **đỏ 9** |
| `ui/src/components/PodsTable.click.test.tsx` | 5 | **đỏ 2** (click mở; click đổi đích); xanh 3 (nút Logs không mở; mặc định chỉ chọn; ↑↓ không mở + Enter mở) |
| `ui/src/components/ResourceTable.rowaction.test.tsx` | 4 | **đỏ 2** (click mở; Enter/y/d); xanh 2 (phím khác vẫn hint; không prop = cũ) |

## Trạng thái 21-0 (implementer OpenCode, 2026-11-16 — worktree `cs-21`)

- **21-0.1** Design gate: APPROVED sẵn (commit `843a8fa`, Reviewed-Commit `e9d2754`).
- **21-0.2 XONG**: thân `demo.ts` (chữ ký + `DEMO_GVRS` giữ nguyên) + 10 file dữ liệu `ui/src/lib/mock/demo*.ts` mới. `vitest run src/lib/mock` **10/10 xanh** (đỏ 10 ở `b4e7e2e`); superset đúng luật ghim (certs/nodes/deployments/configmaps giữ nguyên hàng/cột; pods từ `MOCK_PODS`); YAML tự viết, không dependency; Secret luôn `<masked>`; IP `10.0.x.x`, host `example.com/.svc/.local`; timestamp từ `DEMO_ANCHOR` cố định.
- **21-0.3 XONG (1 ngoại lệ escalate)**: nhánh mock `listResourceTable` (api.ts) dùng `demoDiscovery()` + `demoTable()`; nhánh mock `viewManifest` (manifest.ts) giữ JSON pod CS-09, GVR khác → `demoManifest()` (lạ → 404). **`discoverResources` KHÔNG nối superset**: `api.discovery.test.ts` ghim `toEqual(MOCK_DISCOVERY)` tuyệt đối ⇒ xung đột test cũ theo design.md §21-0 ("dừng, escalate planner, không sửa test") — nhánh giữ nguyên + comment giải thích; **planner quyết định trước 21-1** (sidebar cần superset). `tsc` + `eslint` exit 0; toàn suite: **1557 xanh / 55 đỏ = đúng bảng đỏ slice khác ở trên** (không test cũ nào đỏ).
- **21-0.4 CHỜ**: `pnpm -C ui build` exit 0; `pnpm -C ui preview` + maintainer duyệt bằng mắt = **manual check needed** (agent không tự duyệt được). Chưa merge.
- Gates: `just check` exit 0 (815 Rust tests passed; bindings regen identical, không commit); `BASE_REF=ai/cc/p1-integration just guard` exit 0 (zoneA=0 zoneB=0, test-integrity OK). `just it` không yêu cầu cho 21-0.
- Evidence: `evidence/EVD-cs-21-nav-inspector-1.txt` (red→green + suite + escalation), `evidence/EVD-cs-21-nav-inspector-2.txt` (check/guard/build + manual check).
- Commits: `7cc935f` `feat(ui): … [green]` (code) + commit docs kèm evidence này. Không sửa test/Zone A/dependency; không push.

## Trạng thái 21-1 (implementer OpenCode, 2026-11-16 — worktree `cs-21`)

- **21-1.1** Design gate: APPROVED sẵn (commit `843a8fa`, Reviewed-Commit `e9d2754`).
- **21-1.2 XONG**: thân `tree.ts` (GROUP_SLOTS + `buildNavTree` kể cả nhóm custom/crd, `navRequest`, `activeNavId`) + `navState.ts` (đủ 6 hàm). `vitest run src/lib/nav` **21/21 xanh** (đỏ 21 ở `b4e7e2e`).
- **21-1.3 XONG**: `Sidebar.tsx` đúng DOM contract (group/item, roving tabindex, `navKey`, rail + nút toggle). `Sidebar.test.tsx` **9/9 xanh**. Icon đóng băng → chỉ dùng `chevron-right` có sẵn; không sửa `Icon.tsx`.
- **21-1.4 XONG**: `App.tsx` wiring đúng 1–6 của design.md §21-1 (state nav, effect discovery theo `[pinned?.id]`, navTree memo + activeNav + reveal, `onNavOpen` dispatch `source:"menu"`, Sidebar thay nav placeholder P0 khi `pinned !== null`, titlebar chỉ className). `App.nav.test.tsx` **4/4 xanh**; **toàn bộ `App.*.test.tsx` cũ xanh không sửa**. Header `ResourceTable.tsx` chỉ bố cục (title + count cạnh nhau), không đổi test id/hành vi.
- **21-1.5 XONG (2 ngoại lệ escalate)**: `tsc` + `eslint` exit 0; toàn suite **1591 xanh / 21 đỏ = đúng bảng đỏ slice khác** (object 8 + ObjectInspector 9 + PodsTable.click 2 + ResourceTable.rowaction 2; không test cũ nào đỏ). `just ui-check` nguyên lệnh exit≠0 chỉ vì vitest gồm 21 đỏ slice khác — ghi từng bước như 21-0.
  - **Escalate 1 — superset MOCK_DISCOVERY**: làm đúng ruling SPEC-OWNER (append 11 entry EXTRA_RESOURCES vào `fixtures.ts`, append-only) → đo được **9 test cũ đỏ** ghim đúng tập/thứ tự kind của MOCK_DISCOVERY (`kinds.test.ts` 4, `goto.test.ts` 1, `palette.goto.test.ts` 1, `CommandPalette.goto.test.tsx` 3) ⇒ theo điều kiện dừng của ruling: **revert append, không sửa test**, viết escalation. Thêm xung đột: `demoDiscovery()` (demo.ts đóng băng) = `[...MOCK_DISCOVERY.resources, ...EXTRA_RESOURCES]` ⇒ append sẽ nhân đôi entry trong demo superset. Sidebar hiện dựng từ `discoverResources()` = MOCK_DISCOVERY cơ bản; **planner quyết định** (nới 9 pin trong kickoff `[red]`, hoặc entry point discovery riêng cho demo, hoặc dedupe demo.ts) — tất cả ngoài allowed files 21-1. Chi tiết: EVD-3 §D.
  - **Escalate 2 — `workbench.toggleSideBar` (Ctrl+B)**: lệnh registry thứ 28 KHÔNG implement được ở 21-1: `registry.ts`/`keybindings.ts` FORBIDDEN, chưa có kickoff `[red]` của planner, `registry.goto.test.ts` ghim `COMMAND_IDS` length 27. Đã giao nút toggle trên rail (navState.setCollapsed, có test); không acceptance test 21-1 nào cần lệnh registry. **Planner kickoff cần thiết** trước khi Ctrl+B land. Chi tiết: EVD-3 §E.
- **21-1.6 CHỜ**: `pnpm -C ui build` exit 0; `pnpm -C ui preview` (port 4173) + maintainer duyệt bằng mắt = **manual check needed** (agent không tự duyệt được; smoke check tự động bị permission chặn 2 lần → ghi manual theo luật 2 lần). Chưa merge.
- Gates: `just check` exit 0 (815 Rust tests passed; bindings regen identical, không commit); `BASE_REF=ai/cc/p1-integration just guard` exit 0 (zoneA=0 zoneB=0, test-integrity OK; chạy 2 lần trước/sau commit [green], changed=41→42). `just it` không yêu cầu cho 21-1.
- Evidence: `evidence/EVD-cs-21-nav-inspector-3.txt` (red 34/34→green + suite + 2 escalation), `evidence/EVD-cs-21-nav-inspector-4.txt` (check/guard/build + manual check).
- Commits: `df09e85` `feat(ui): … [green]` (code) + commit docs kèm evidence này. Không sửa test/Zone A/dependency; không push.

### 21-1 chạy tiếp (implementer OpenCode, 2026-11-16 — worktree sạch tại `4d9ea6d`)

- Đối chiếu lại spec: code `df09e85` khớp design.md §21-1 (wiring 1–6, DOM contract, navState in-memory, titlebar chỉ className, ResourceTable chỉ bố cục header) — **không cần sửa code**.
- **Escalation 1 đo lại lần 2** (ruling SPEC-OWNER): append 11 entry vào `MOCK_DISCOVERY` → **đúng 9 test cũ đỏ** như EVD-3 §D (kinds 4, goto 1, palette.goto 1, CommandPalette.goto 3; file ghim không đổi từ lần đo trước); `demo.test.ts` + `api.discovery.test.ts` vẫn xanh → **revert theo điều kiện dừng của ruling**, không sửa test. Chờ planner quyết định (nới pin / entry point discovery riêng / dedupe demo.ts).
- **Escalation 2 xác nhận lại**: không có `toggleSideBar` trong `ui/src` (chưa kickoff `[red]`); `registry.goto.test.ts:26` ghim 27, `registry.test.ts:202` ghim id cuối = `workbench.openSettings`; `registry.ts`/`keybindings.ts` FORBIDDEN ở 21-1 → chờ planner kickoff (supersede 27→28 theo proposal Q-toggle).
- Gates chạy lại mới: acceptance **34/34 xanh**; full suite **1591 xanh / 21 đỏ = đúng đỏ slice khác** (8+9+2+2, đo lại bằng targeted run); `tsc`/`eslint` exit 0; `just check` exit 0 (815 Rust tests, deny ok, bindings regen identical); `BASE_REF=ai/cc/p1-integration just guard` exit 0 (changed=44, zoneA=0 zoneB=0, test-integrity OK); `pnpm -C ui build` exit 0. `just it` không yêu cầu cho 21-1.
- Evidence: `evidence/EVD-cs-21-nav-inspector-5.txt`. Checkbox step/DoD giữ chưa tick vì còn 2 escalation + maintainer web-demo review (manual). Không commit code mới; không push.

### Spec-owner ruling (Opus) — 2026-11-16, giải quyết 2 escalation của 21-1

**RULING A — `workbench.toggleSideBar` (Ctrl+B), registry id thứ 28 (maintainer chốt Q1 trong proposal.md).** Planner kickoff `[red]` đã thêm: (1) test cũ tiến hoá, mỗi chỗ có comment `// evolved by cs-21 (planner edit)`: `registry.goto.test.ts` 27→28, `registry.test.ts` pin id cuối `openSettings` → `COMMAND_IDS[length-2]` (id cuối nay là `toggleSideBar`), `keybindings.test.ts` thêm hàng `mod+b`; (2) test mới đỏ `registry.sidebar.test.ts` (id #28 cuối, descriptor, binding `mod+b` when `!terminalFocus`, dispatch mọi source, từ chối arg cluster/context) và `App.navToggle.test.tsx` (Ctrl+B thu gọn/mở lại qua `navState.collapsed`, chung state với nút rail, no-op khi focus terminal). `agentAllowed: true` — theo quyết định đã chốt trong proposal.md Q-toggle (đối xứng `toggleAuxBar`; KHÔNG giống `toggleTerminal`, vì không spawn process). Ctrl+B conflict: không có binding `mod+b` nào trong `keybindings.ts`; xung đột duy nhất là readline/tmux Ctrl+B trong terminal ⇒ khoá bằng `when: "!terminalFocus"` (cùng mẫu `mod+p`). Implementer 21-1: thêm id/descriptor/keybinding/handler đúng thiết kế trên, không sửa test.

**RULING B — demo discovery.** Phương án append vào `MOCK_DISCOVERY` bị rút (làm đỏ 9 test cũ). `MOCK_DISCOVERY` giữ nguyên; `discoverResources()` nhánh mock trả `demoDiscovery()` chỉ khi `VITE_K8X_DEMO` đúng `"1"`/`"true"`, còn lại `MOCK_DISCOVERY`; cờ chỉ đọc trong nhánh `isMockMode()` hiện có, không đổi `isMockMode()`/build Tauri. Test đỏ mới: `ui/src/lib/api.demo.test.ts` (cờ bật ⇒ superset `demoDiscovery()`; cờ tắt/giá trị lạ ⇒ MOCK_DISCOVERY; cờ bật + Tauri ⇒ IPC thật). Web demo: `VITE_K8X_DEMO=1 pnpm -C ui build`. Implementer phải **revert mọi thay đổi còn dư** của phương án cũ trong `fixtures.ts`/`demo.ts`/`kinds.test.ts`/`goto.test.ts`/`palette.goto.test.ts`/`CommandPalette.goto.test.tsx` (nếu có) về HEAD trước khi làm.

**integrity-ack needed (maintainer):** test cũ bị tiến hoá bởi cs-21 — `ui/src/lib/commands/registry.goto.test.ts`, `ui/src/lib/commands/registry.test.ts`, `ui/src/lib/commands/keybindings.test.ts` (test-integrity guard sẽ báo; cần xác nhận). File test mới (không cần ack): `registry.sidebar.test.ts`, `App.navToggle.test.tsx`, `api.demo.test.ts`.

Đo lúc commit `[red]` kickoff: `registry.sidebar` đỏ 5, `App.navToggle` đỏ 2 (+1 xanh canh no-op terminal), `api.demo` đỏ 2 (6 xanh canh: cờ tắt/giá trị lạ, isMockMode, Tauri path), test cũ tiến hoá đỏ 3 (`registry.goto`, `registry.test` openSettings, `keybindings` bảng).

### 21-1 chạy tiếp — rulings A+B (implementer OpenCode, 2026-11-16 — worktree sạch tại `dc2db00`)

- **Đo lại red baseline**: 13 đỏ / 60 xanh (bảng kickoff ghi 12 — thực đo `api.demo` đỏ **3**, thêm test notFound+deep-copy cũng cần nhánh cờ). Danh sách đầy đủ: EVD-6 §A.
- **RULING A XONG**: `registry.ts` thêm id thứ 28 `workbench.toggleSideBar` ở cuối + descriptor đúng design (`agentAllowed: true`, `EMPTY_ARGS`, không mutating); `keybindings.ts` thêm 1 hàng `mod+b` when `!terminalFocus` handledBy global (sau hàng `mod+,`, đúng thứ tự bảng ghim); `App.tsx` thêm handler `setNavState((s) => setCollapsed(s, !s.collapsed))` — chung state với nút rail, in-session. `registry.sidebar` 5/5, `App.navToggle` 3/3, 3 test cũ tiến hoá xanh lại.
- **RULING B XONG**: `api.ts` — chỉ nhánh `isMockMode()` của `discoverResources` đọc `import.meta.env.VITE_K8X_DEMO`, so sánh chính xác `"1"`/`"true"` ⇒ `structuredClone(demoDiscovery())`, còn lại `structuredClone(MOCK_DISCOVERY)` nguyên vẹn; `isMockMode()`/nhánh Tauri không đổi. `api.demo` 8/8 xanh; `api.discovery.test.ts` (pin MOCK_DISCOVERY) xanh. **Không sửa** `MOCK_DISCOVERY`/`fixtures.ts`/`demo.ts`; worktree sạch tại kickoff nên không còn dư append cũ để revert.
- **Không sửa test nào**; chỉ 4 file allowed: `App.tsx`, `api.ts`, `keybindings.ts`, `registry.ts` (33+/7-).
- Gates: targeted **73/73 xanh**; full suite **1610 xanh / 21 đỏ = đúng bảng đỏ 21-2a** (object 8 + ObjectInspector 9 + PodsTable.click 2 + ResourceTable.rowaction 2; không test cũ nào đỏ); `tsc`/`eslint` exit 0; `just check` exit 0 (815 Rust tests, bindings regen identical — không commit); `BASE_REF=ai/cc/p1-integration just guard` exit 0 (changed=51, zoneA=0 zoneB=0, test-integrity OK — không finding); `VITE_K8X_DEMO=1 pnpm -C ui build` exit 0. `just ui-check` nguyên lệnh exit 1 chỉ vì vitest gồm 21 đỏ slice khác (đo từng bước như trên). `just it` không yêu cầu cho 21-1.
- **integrity-ack (maintainer)**: 3 test cũ tiến hoá bởi planner ở `dc2db00` (`registry.goto.test.ts`, `registry.test.ts`, `keybindings.test.ts`) — guard báo OK, ack thuộc maintainer theo ghi chú ruling.
- Evidence: `evidence/EVD-cs-21-nav-inspector-6.txt` (red→green + suite), `evidence/EVD-cs-21-nav-inspector-7.txt` (gates + build + manual check).
- Checkbox step 21-1 / DoD giữ chưa tick: còn **21-1.6 web demo maintainer review** (`VITE_K8X_DEMO=1 pnpm -C ui build && pnpm -C ui preview` — manual check needed, agent không tự duyệt được). Chưa merge; không push.

### 21-2a chạy tiếp — PARTIAL + ESCALATION kickoff (implementer OpenCode, 2026-11-16 — retry sau ECONNRESET, HEAD `e9600a5`)

- **Giữ partial edit của worker trước** trong `object.ts` (3 hàm đã đúng test frozen) + hoàn thành `overviewRows`; sửa lint `no-control-regex` thành code-unit loop (convention `lib/filter/parse.ts`). `ObjectInspector.tsx` bị flush edit hàng đợi của worker cũ ghi đè lúc 15:08 (một lần, ổn định sau đó) — đã review từng dòng theo DOM contract frozen, giữ nguyên bản trên đĩa, đo lại 9/9.
- **XONG 21-2a.2/.3/.4** (commit `f69cfa5` `[green]`, 4 file allowed, KHÔNG sửa test): `object.ts` **8/8**, `ObjectInspector.tsx` **9/9**, `PodsTable.click` **5/5** (`openOnClick`, default false), `ResourceTable.rowaction` **4/4** (`onRowAction` Enter/y/d + click; phím khác giữ hint). Full suite **1631/1631 xanh** (hết đúng 21 đỏ 21-2a; không test cũ nào đỏ). `tsc`/`eslint` exit 0.
- **DỪNG ở 21-2a.5 (App wiring) + retarget — ESCALATION, cần planner kickoff `[red]` (21-2a.1 chưa hề có):**
  - **Xung đột 1 (đo thật, EVD-8 §C):** design.md "App truyền `openOnClick=true`" làm **đỏ 3 test cũ** `App.inspector.test.tsx` (`y opens a YAML tab…`, `Shift+F opens the port-forward dialog…`, `no destructive or chord key…` — đều `selectPod()` = CLICK hàng rồi ghim `tabsIn("right")` rỗng, dòng 181/197/214). Đã revert phép đo; không sửa test (READ-ONLY).
  - **Xung đột 2 (đo thật, EVD-8 §D):** additive `gvr?` cho `resource.editYaml` làm **đỏ 1 test cũ** `registry.test.ts:103` (pin `Object.keys(args.properties).sort()` = `["name","namespace"]`). `resource.openInspector` không có pin cũ, nhưng thay đổi là MỘT đơn vị planner chốt ở kickoff; tasks.md ghi "implementer không tự sửa" `registry.ts`/`schema.ts`. Không có kickoff ⇒ `validateArgs` (additionalProperties:false) từ chối `gvr` và POD_ARGS bắt buộc `namespace` (kind cluster-scoped không có) ⇒ wiring generic theo design bất khả thi nếu không phá pin cũ hoặc bypass registry (cấm). Đã revert phép đo.
  - **Thiếu 3 (EVD-8 §E):** `onSelectionChange` + test đỏ chưa có ("nếu kickoff chốt") ⇒ chưa thêm prop, chưa làm retarget 150 ms. Ngoài ra design chưa chốt nguồn `columns` cho snapshot Map của App (chữ ký frozen `onRowAction(action, row)` không có columns; ResourceTable không lộ columns) — kickoff cần chỉ định.
  - **Kickoff cần làm (EVD-8 §F):** evolve 3 pin `App.inspector.test.tsx` + pin editYaml `registry.test.ts` (comment "// evolved by cs-21 (planner edit)" + integrity-ack maintainer, như ruling A của 21-1); thêm test đỏ `gvr?` (default `v1/pods`, namespace optional/`"*"` cho cluster-scoped, tương thích ngược) + `onSelectionChange`/debounce; chốt nguồn columns snapshot. Sau đó implementer nối App (các file đã allowed sẵn).
- Gates (EVD-9): `just ui-check` **exit 0** (1631/1631); `just check` **exit 0** (815 Rust tests, bindings regen identical — không commit, deny ok); `BASE_REF=ai/cc/p1-integration just guard` **exit 0** (changed=55, zoneA=0 zoneB=0, test-integrity OK — không finding). `VITE_K8X_DEMO=1 pnpm -C ui build` exit 0; preview smoke HTTP OK (title k8x) — **maintainer visual review = manual check needed**; lưu ý demo CHƯA mở được panel từ hàng (App wiring đang escalate) nên review 21-2a có ý nghĩa sẽ sau khi nối xong. `just it` không yêu cầu (Zone C).
- Evidence: `evidence/EVD-cs-21-nav-inspector-8.txt` (red→green + 3 escalation đo thật), `evidence/EVD-cs-21-nav-inspector-9.txt` (gates + build + manual).
- Checkbox 21-2a / DoD giữ chưa tick (slice chưa xong: kickoff + wiring + demo review). Không Zone A, không dependency, không sửa test, không push.

### 21-2a.1 kickoff `[red]` — rulings R1-R4 (planner, Opus)

Rulings (đã chốt, implementer KHÔNG tự quyết lại):
- **R1** App truyền `openOnClick` cho PodsTable. **R2** `resource.openInspector`/`resource.editYaml` thêm `gvr?` (vắng ⇒ `v1/pods`); `namespace` optional trong schema (`required: ["name"]`), dispatch từ chối `invalidArgs` khi gvr vắng/`v1/pods` mà thiếu namespace; không sentinel `"*"` trong args; editYaml vẫn agent-forbidden/mutating/không CLI. **R3** `onSelectionChange` (ResourceTable `(row)`, PodsTable `(pod)`) bắn khi phím mũi tên đổi selection (không bắn lúc mount); App retarget panel đang mở sau debounce 150 ms, không mở panel khi chưa có. **R4** `onRowAction(action, row, columns?)` — `columns` = các cột đang render (`visibleColumns` theo wide toggle, không gồm cột Namespace).

Test mới `[red]` (14 đỏ, đã đo; lý do đều là thiếu prop/arg/hành vi, không phải lỗi cú pháp/import):
- `App.inspector.test.tsx`: "clicking a pod row opens the inspector…no second tab" (right zone rỗng — chưa `openOnClick`); 2 test retarget (`no retarget at 149 ms, retargets at 150 ms`, `rapid moves…last target`) đỏ vì click chưa mở panel nên `tabsIn("right")` rỗng. Guard `with no panel open, arrows do not open one` xanh sẵn (cố ý, giữ xanh).
- `registry.gvr.test.ts` (mới): 6 đỏ (schema thiếu `gvr`/`required` ≠ `["name"]`; "accepts explicit gvr"; "cluster-scoped without namespace" — cho cả 2 id). Các case default v1/pods, pod thiếu namespace, key lạ, editYaml agent-forbidden, openInspector agent-allowed đã xanh sẵn (guard tương thích ngược).
- `ResourceTable.rowaction.test.tsx`: 2 đỏ R4 (`call[2]` undefined) + 1 đỏ `onSelectionChange` (prop chưa tồn tại).
- `PodsTable.selection.test.tsx` (mới): 1 đỏ (`onSelectionChange` chưa tồn tại).
- `tsc --noEmit`: chỉ 2 lỗi, đều `onSelectionChange` chưa có trong `PodsTableProps`/`ResourceTableProps` (dự kiến, hết khi 21-2a.4/.5). eslint sạch.

Pin cũ TIẾN HOÁ (comment `// evolved by cs-21 (planner edit)`; **integrity-ack cho maintainer** — `docs/vi/TASKS.md` không liệt kê pin theo change nên ghi tại đây, như ruling A của 21-1 `dc2db00`):
1. `ui/src/App.inspector.test.tsx` — `y opens a YAML tab…`, `Shift+F opens the port-forward dialog…`, `no destructive or chord key…`: `selectPod()` (click) → `selectPodByKeyboard()` (helper mới; giữ nguyên ý: right zone rỗng). Hiện vẫn xanh.
2. `ui/src/lib/commands/registry.test.ts` pin `resource.editYaml` (~dòng 102-103): `required` `["namespace","name"]` → `["name"]` và keys → `["gvr","name","namespace"]` (R2 buộc cả `required`, không chỉ keys). **Đỏ cho tới khi implement R2** (21-2a.5) — đây là tiến hoá có chủ đích.
3. `ui/src/components/mutation/AppWiring.test.tsx` (RBAC check, xem dưới): `toEqual` 2 mục → duyệt theo target duy nhất, mỗi target xuất hiện 1..2 lần.

Quyết định RBAC count: theo `evidence/app-wiring-21-2a.patch.txt`, click hàng deployments/daemonsets giờ mở ObjectInspector có toolbar `ResourceActions` (namespaced) — mỗi instance gọi `mutationAccess` đúng 1 lần cho CÙNG target ⇒ tối đa 4 (mỗi target 2). Đây là hệ quả by-design của inspector mới nên pin được tiến hoá (order-agnostic vì thứ tự effect giữa zone main/right không đo được trước). Nếu implementer thấy extra check đến từ nguồn khác ⇒ escalate, không tự sửa.

Việc còn lại cho implementer: 21-2a.4 thêm `onSelectionChange` (+ `columns` ở `onRowAction`), 21-2a.5 nối App (`openOnClick`, snapshot Map từ `columns` arg, retarget 150 ms, registry `gvr?` cần sửa `registry.ts` — ngoại lệ đã ghi ở 21-2a), 21-2a.6/.7 như trên.

### 21-2a chạy tiếp — kickoff R1-R4 + App wiring (implementer OpenCode, 2026-11-16 — HEAD `6c86b20`)

- **Đo lại red baseline tại `6c86b20`**: targeted 5 file = **14 đỏ / 51 xanh (65)** — đúng bảng kickoff (App.inspector 3, registry.gvr 6, ResourceTable.rowaction 3, PodsTable.selection 1, registry.test editYaml pin tiến hoá 1). Guard "no panel open, arrows do not open one" xanh sẵn, giữ xanh.
- **R2 XONG** (`registry.ts`, ngoại lệ đã ghi ở 21-2a): `INSPECTOR_ARGS` cho cả `resource.openInspector` + `resource.editYaml` — `gvr?` (GVR_KEY_PATTERN, 3..317), `namespace?` (DNS1123 label, KHÔNG `"*"`), `name` required (OBJECT_NAME_PATTERN, cho phép `:`), `required:["name"]`, `additionalProperties:false`; dispatch bước 3b từ chối pod (gvr vắng/`v1/pods`) thiếu namespace → `invalidArgs` "invalid argument namespace: missing", audit args null. `validateArgs` không inject default ⇒ pin handler editYaml `{namespace,name}` xanh. **`schema.ts` KHÔNG sửa** (pattern có sẵn). `registry.gvr` 14/14 + `registry.test` 30/30.
- **R3 XONG**: `PodsTable`/`ResourceTable` `onSelectionChange` chỉ bắn khi phím move ĐỔI selection (không mount/click); App `retargetInspector` — MỘT timer chung 150 ms, check right-zone active `inspector` LÚC đặt hẹn VÀ LÚC nổ (không mở panel khi chưa có), retarget không snapshot (manifest-only). `PodsTable.selection` 1/1 + 2 test retarget App xanh (149 ms chưa retarget, 150 ms retarget; rapid moves chỉ đích cuối).
- **R4 XONG**: `onRowAction(action, row, columns?)` — `columns` = `visible.map(i => table.columns[i])` (thứ tự render, không cột Namespace, theo `effectiveWide`). 2 test R4 xanh.
- **21-2a.5 XONG** (`App.tsx` chỉ wiring): `openOnClick` + `onSelectionChange` truyền qua `PodsUsageTable` (file này KHÔNG sửa — forward `...tableProps`); row actions resources ĐI QUA registry source `"menu"` (generic inspect/describe → `resource.openInspector` có `gvr`, không steal focus; yaml → `resource.editYaml`; nhánh phòng thủ `v1/pods` không gvr); snapshot `Map<dedupeKey,ObjectSnapshot>` ghi TRƯỚC dispatch qua helper chung `objectInspectorRequest` (key khớp handler); nhánh render `inspector` obj/ → `ObjectInspector` + toolbar YAML (dispatch `resource.editYaml`) / Copy (`copyText`) / `ResourceActions` chỉ khi connected + namespaced (cluster-scoped không Delete); nhánh `yaml` obj/ → `objectRefOf` cho ManifestEditor; handler 2 lệnh route gvr vắng/`v1/pods` → đường pod cũ (giữ guard pinned + R4 dirty-guard). `App.inspector` 13/13.
- **RBAC count (pin tiến hoá AppWiring)**: đo đúng tiên đoán kickoff — mỗi target 2 lần (row toolbar + inspector toolbar), uniq 2 target, không nguồn extra nào khác ⇒ không escalate. `App.mutation.test` (access đúng 1 entry pod) xanh: click+Enter dedupe 1 tab/1 instance.
- **Không sửa test nào**; chỉ 4 file allowed (`App.tsx`, `registry.ts`, `ResourceTable.tsx`, `PodsTable.tsx`; 336+/17-). Full suite **1653/1653 xanh (190 file)** = 1631 trước kickoff + 22 test mới; không test cũ nào đỏ. `tsc`/`eslint` exit 0.
- Gates: `just check` **exit 0** (815 Rust tests passed, 1 leaky annotation có sẵn; bindings regen identical — không commit; deny ok); `BASE_REF=ai/cc/p1-integration just guard` **exit 0** (changed=62, zoneA=0 zoneB=0, test-integrity OK — không finding); `just ui-check` **exit 0** (tsc + eslint + 1653/1653); `VITE_K8X_DEMO=1 pnpm -C ui build` **exit 0**. `just it` không yêu cầu (Zone C).
- **21-2a.7 CHỜ**: `pnpm -C ui preview` + maintainer duyệt bằng mắt = **manual check needed** (agent không tự duyệt được; demo giờ đã mở panel từ hàng — hết trạng thái escalate của EVD-9). Chưa merge; không push.
- Evidence: `evidence/EVD-cs-21-nav-inspector-10.txt` (red 14→green + suite + RBAC count), `evidence/EVD-cs-21-nav-inspector-11.txt` (gates + build + manual check).
- Commits: `a9191ca` `feat(ui): … [green]` (code) + commit docs kèm evidence này.
- Checkbox step 21-2a / DoD giữ chưa tick theo precedent (EVD-5/7/9): DoD mục 1–2 ĐÃ đạt cho 21-2a (đo thật ở trên), mục 3 (maintainer web demo review) + 4 (PR/merge) còn chờ ⇒ slice chưa xong. **integrity-ack (maintainer)**: 3 pin tiến hoá do planner commit `6c86b20` (`App.inspector.test.tsx`, `registry.test.ts`, `AppWiring.test.tsx`) — guard OK, ack thuộc maintainer như ghi chú kickoff. Không Zone A, không dependency, không unsafe, không push.

### 21-2b.1 kickoff — object_view red tests (planner, 2026-11-16)

- **Branch**: 21-2b branch cut from `ai/cc/cs-21-nav-inspector`, not integration, because the cs-21 change folder is not on integration yet (maintainer 2026-11-16). Worktree `k8x-wt/cs-21`, branch `ai/cc/cs-21-2b-object-view`, base `cf87175`.
- **Files added (this commit)**: `crates/k8x-kube/src/object_view.rs` (compile stub: `ObjectView` + `view_object` / `object_events` returning a static `K8s { Unknown, "not implemented" }` error — no `todo!`/`unimplemented!`), `crates/k8x-kube/src/lib.rs` (`pub mod object_view;` only), `crates/k8x-kube/tests/object_view.rs`. `crates/k8x-app/*` and `bindings.ts` are NOT touched yet (21-2b.2 does them; no app-level tests: `k8x-app` has no test targets).
- **Implementer allowed files (21-2b.2)**: unchanged from the 21-2b list above. `tests/object_view.rs` is READ-ONLY. `manifest.rs`/`events.rs` stay untouched: reuse only their `pub` items (`ResourceRef`, `normalize_for_display`, `render`-free JSON via `serde_json`, `sanitize_event_text`, `fetch_capped`, `map_kube_error`, consts). `events_of` is pod-only (filters `involvedObject.kind == "Pod"`), so `object_events` needs its own reduction in `object_view.rs`.

**Red tests** (`cargo nextest run -p k8x-kube object_view`):
- `wire_shape_is_camel_case_with_five_fields` (green on stub by construction — pins the serde shape).
- view: `view_object_returns_compact_json_of_any_gvr_with_one_get`, `…_cluster_scoped_node_is_ok`, `…_masks_secret_values_everywhere`, `…_masks_a_secret_document_behind_a_non_secret_gvr`, `…_masks_before_capping_so_a_huge_secret_is_not_truncated`, `…_text_over_cap_is_truncated_not_an_error`, `…_response_over_cap_is_response_too_large`, `…_errors_are_static_and_never_echo_the_server_message` (403/404/garbage/timeout), `…_hostile_refs_make_zero_requests`.
- events: `events_namespaced_uses_namespace_path_and_exact_field_selector`, `events_fetch_is_bounded_by_the_events_fetch_limit`, `events_cluster_scoped_lists_all_namespaces_by_kind_and_name`, `events_namespaced_drops_foreign_namespace_and_mismatched_objects`, `events_over_the_cap_are_truncated_newest_first`, `events_text_is_sanitized_and_secret_events_do_not_fetch_the_secret`, `events_errors_are_static_and_never_echo_the_server_message`, `events_hostile_inputs_make_zero_requests`, `both_entry_points_are_get_only_on_the_connections_own_server`.
- e2e (gated `K8X_E2E=1`, skips otherwise): `e2e_kind_object_view_configmap_and_cluster_scoped_namespace`.

**Pins chosen by the planner where design.md is silent (ratify or override)**:
1. `view_object`: JSON via `serde_json` after `normalize_for_display` (so mask happens BEFORE the text cap); `truncated` iff compact JSON > `MAX_MANIFEST_TEXT_BYTES` (then `json.len() <= cap`); response > `MAX_MANIFEST_RESPONSE_BYTES` is an ERROR (`"response too large"`), not `truncated`. Garbage body ⇒ `"invalid response"`.
2. `object_events` selector is exactly `involvedObject.kind=<kind>,involvedObject.name=<name>`; namespaced ⇒ `/api/v1/namespaces/<ns>/events`, cluster-scoped ⇒ `/api/v1/events`; `limit=MAX_EVENTS_FETCH`; response client-filtered again by kind/name (and namespace when namespaced); newest first; error hint mentions `events`.
3. `kind` must be a plain Kind identifier (`[A-Za-z][A-Za-z0-9]*`, ≤ 63); `name` containing `,` `=` `\` is rejected for events (it stays valid for `view_object`) — both `IpcValidation`, zero requests.
4. Result cap is only pinned as `100 <= len <= 200` with `truncated = true` for 250 matches (see OQ2).
5. `ObjectView` has a custom `Debug` (no `json` content) in the stub; keep it.

**Threat-model notes for `security-reviewer`**:
- Inputs: `ResourceRef` (UI, untrusted) and `kind` (design says it must come from the sanitized `view_object` response or an allowlist, NOT from UI input — see OQ1); cluster response bodies (untrusted: object JSON, event text).
- Trust boundaries: IPC → `ResourceRef::validate()` (+ kind/name selector validation) before any request; k8x → API server (GET/list only, own connection, no context/cluster param); API response → UI (capped, sanitized).
- Redaction points: (a) `normalize_for_display` on the parsed document before serialization and before the cap (GVR OR document `kind=Secret`; `data`, `stringData`, last-applied annotation) — `managedFields` of a Secret hold key names only; (b) event text through `sanitize_event_text` (control/bidi chars, URL userinfo) — free-text event messages cannot be proven value-free; (c) error paths static (no body echo, `map_kube_error`); (d) `Debug` of `ObjectView` must not print `json` (ConfigMap data is not masked); (e) tracing: no body/values (not testable — `tracing` is not a dev-dep of k8x-kube; reviewer to check by reading).
- DoS: 2xx body ≤ 4 MiB (events list ≤ `MAX_EVENTS_LIST_BYTES`), 4xx/5xx ≤ 64 KiB, one timeout over send + read, events decoded with a bounded `items` cap, depth/nodes of the object must not overflow the stack when serialized/truncated.
- Injection: field selector built only from validated `kind` and `name`; paths from `ResourceRef::collection_path` after `validate()`.

**Open questions (do not guess in 21-2b.2; maintainer/architect to answer)**:
- OQ1: `object_events(conn, target, kind, timeout)` takes `kind`, but `resource_object_events(state, cluster_id, target)` (app) has no kind. Where does the app get it? Options: (a) app calls `view_object` first and passes the response `kind` (double GET, trustworthy); (b) discovery lookup by GVR (needs the discovery cache API from k8x-app); (c) UI passes it (rejected by design: untrusted). Tests only pin the k8x-kube layer validation either way.
- OQ2: events cap — `events::MAX_EVENTS` is 100 but feature.md says "at most 200". `object_events` needs its own cap/constant; confirm 200 (and the "showing latest 200" UI note) or 100.
- OQ3: design says "`managedFields` giữ nhưng UI thu gọn", but `normalize_for_display` strips `managedFields` and `resourceVersion` (and we may not modify `manifest.rs`). Tests do not pin either way. Confirm: accept stripping (UI shows resourceVersion/managedFields hidden anyway) or keep them (then 21-2b.2 must not call `normalize_for_display` as-is — would need a manifest.rs change = escalate).
- OQ4: when text > cap, what is in `json`? A byte-cut string is not valid JSON, so the UI `JSON.parse` fails. Proposal: on truncation return a valid minimal document (e.g. `{"apiVersion":…,"kind":…,"metadata":{name,namespace,labels,…}}` without `spec`/`status`) or an empty string; tests pin only `truncated` and `json.len() <= cap`. Confirm before 21-2c depends on it.
- OQ5: cluster-scoped events — Node events usually have an empty `involvedObject.namespace`; events with a non-empty namespace for the same kind/name are currently neither required nor forbidden by tests.

Measured red baseline (`cargo nextest run -p k8x-kube -E 'binary(object_view)'`): **20 tests, 18 FAIL, 2 PASS** (`wire_shape_…` by construction; `e2e_kind_…` skips without `K8X_E2E=1`). Note: the plain filter `object_view` matches test names only (1 test) — use the `binary(object_view)` filter.

### 21-2b.1 Opus rulings (interactive 060af4bf, 2026-11-16)
- Pins P1–P5 RATIFIED as written by the planner.
- OQ1 → `resource_object_events` derives `kind` server-side, never from the UI: prefer an existing discovery cache (gvr→kind) if reachable without touching frozen files; otherwise GET the object via `view_object` and use its `kind` (double GET accepted, bounded by the 4 MiB cap).
- OQ2 → new constant `MAX_OBJECT_EVENTS = 200` in `object_view.rs` (do not change `events::MAX_EVENTS`); P4 range 100–200 still holds.
- OQ3 → accept `normalize_for_display` stripping `managedFields`/`resourceVersion` (`manifest.rs` stays frozen); design note superseded; revisit in a later slice if users need managedFields.
- OQ4 → when truncated, return `json = ""` with `truncated = true` (UI shows a "too large — open YAML" notice). Evolved pin: 21-2b.2 may add `assert!(v.json.is_empty())` to the truncation test (tightening only; integrity-ack).
- OQ5 → for a cluster-scoped target keep events whose `involvedObject.namespace` is empty, regardless of the Event's own `metadata.namespace`; drop the rest.
- **Amended after security-reviewer threat-model review (CHANGES REQUIRED, F4/F5):**
  - OQ1 (supersedes above) → discovery (gvr→kind via `AppState.discovery` / `ApiResourceInfo.kind`) is MANDATORY; GVR missing from discovery → static error. NEVER GET an object (esp. a Secret) to learn its kind — no double GET. Optional static allowlist for core types (`v1/secrets → Secret`) only. Discovery-derived kind still goes through `object_events` validation.
  - OQ4 → "may" becomes MUST: `truncated ⇒ json.is_empty()`, asserted in the test, plus a multi-byte filler variant (no char-boundary slicing).
  - F9 → in `object_view.rs`, when `masked`, replace non-object `data`/`stringData` with `SECRET_MASK` (manifest.rs stays frozen).
  - Reviewer's 10 additional tests (F1–F3, F5–F10) to be added by the planner before 21-2b.2 (integrity-ack).

**21-2b.1b security-reviewer tests (added before 21-2b.2; integrity-ack)** — 10 new/tightened in `tests/object_view.rs`: `object_view_debug_never_prints_json` (green on stub by design), `events_response_over_list_cap_is_response_too_large`, `events_garbage_body_is_invalid_response_without_echo`, `events_text_fields_are_capped` (uses existing `MAX_EVENT_MESSAGE_BYTES`/`MAX_EVENT_REASON_BYTES`), `events_selector_is_url_encoded_for_odd_but_valid_names`, `view_object_text_over_cap_is_truncated_not_an_error` (tightened: `json.is_empty()`), `view_object_truncation_with_multibyte_filler_is_empty_json`, `view_object_kind_and_api_version_are_sanitized_and_capped`, `events_cluster_scoped_keeps_empty_involved_namespace_only`, `view_object_deeply_nested_body_is_invalid_response`, `view_object_masks_non_object_secret_data`. The stub doc on `object_events` now states kind comes from discovery (OQ1); no assertion weakened.
Measured (`binary(object_view)`): **30 tests, 27 FAIL, 3 PASS** (wire shape, Debug redaction, e2e skip).

### 21-2b.3 security-reviewer code review (2026-11-16) — VERDICT: APPROVE
- Scope `3507e07..3035a34`; zoneA=0, zoneB=3 (`k8x-app/src/lib.rs`, `k8x-app/src/object_view.rs`, `k8x-kube/src/object_view.rs`); `bindings.ts` adds only `resourceObjectView`, `resourceObjectEvents`, `ObjectView`.
- Opus ratifies the 21-2b.2 implementer provisional decisions (command shape mirrors `resource_manifest_view`, copied lock-free discovery-miss logic, `OBJECT_VIEW_TIMEOUT`/`OBJECT_EVENTS_TIMEOUT`, own `RawEvent` reduction, 2 MiB events cap + 500-item parse, serde_json recursion limit) — provisional until maintainer CS-21 batch review.
- Follow-ups (non-blocking, Low/Info):
  - F1 commands are not bound to the calling window's cluster (pre-existing, same as `resource_manifest_view`) → CS-23 (DECISIONS #34/#43).
  - F2 repeated full discovery per events call while discovery keeps failing → reuse per-cluster throttle / cache failures (CS-H2 candidate).
  - F3 events body parsed to full `Value` before 500-item cap (bounded ≤2 MiB) → optional streaming decode.
  - Nit: hard-coded `253` in cluster-id error text → use `MAX_CLUSTER_ID_CHARS`.
  - 21-2c MUST render `json` as text only (no `dangerouslySetInnerHTML`).

### 21-2c kickoff - red tests (planner, 2026-11-16)

- **Branch**: `ai/oc/cs-21-2c-object-panel`, cut from the tip of `ai/cc/cs-21-nav-inspector` = `00e93c5`. The kickoff named `842bebd` (merge "21-2b object_view backend"); that commit is on no local branch but `git diff 842bebd 00e93c5` is empty (identical tree), so the base is equivalent.
- **Files added (this commit)**:
  - Tests (READ-ONLY for the implementer): `ui/src/lib/inspect/objectView.test.ts`, `ui/src/lib/api.objectView.test.ts`, `ui/src/components/inspector/object/ObjectEvents.test.tsx`, `ui/src/components/inspector/object/ObjectBody.test.tsx`, `ui/src/components/inspector/ObjectInspector.body.test.tsx`.
  - Type-only/compile stubs (bodies trivial, implementer replaces): `ui/src/lib/inspect/objectView.ts` (`parseObjectView`, `capObjectEvents`, `CHIP_MAX=128`, `OBJECT_EVENTS_MAX=200`, types), `ui/src/components/inspector/object/ObjectBody.tsx`, `.../object/ObjectEvents.tsx` (render `null`), `ui/src/lib/api.ts` (appended `resourceObjectView` / `resourceObjectEvents` that throw static `invalid`), `ui/src/components/inspector/ObjectInspector.tsx` (only two optional props `loadObject?`, `loadEvents?`, unused).
  - No file discarded: the stray-worker alert listed exactly these paths and the diff of the two modified files is only my stubs (+6 / +27 lines).
- **Implementer allowed files (21-2c.2)**: `ui/src/components/inspector/object/*.tsx` (non-test), `ui/src/lib/inspect/objectView.ts`, `ui/src/lib/api.ts` (the two wrappers + mock branches only), `ui/src/components/inspector/ObjectInspector.tsx`, `ui/src/App.tsx` (pass `loadObject={resourceObjectView}` `loadEvents={resourceObjectEvents}`, and the A1 fix below), a NEW `ui/src/lib/mock/demoObject.ts` ONLY IF OQ-c is answered "yes". READ-ONLY: all new tests, `ObjectInspector.test.tsx`, `object.test.ts`, `demo.test.ts`, `ui/src/lib/mock/demo.ts` (frozen), `bindings.ts`. FORBIDDEN as in the shared list above.
- **Pins** (`cd ui && pnpm vitest run <files>`): measured red baseline 5 files, **54 failed / 10 passed (64)**; the 10 passing are trivial on the stub (loading shown, invalid-target alert, loader-not-called, legacy path). Existing `ObjectInspector.test.tsx` + `object.test.ts` stay 17/17 green; `tsc --noEmit` and eslint clean.
  - `objectView.test.ts`: `parseObjectView` ok/tooLarge/invalid (truncated wins; `json===""`; garbage/array/scalar/null/no-metadata invalid, no throw); metadata (name, namespace null for cluster-scoped, createdAt, deletedAt, labels, annotations, finalizers); chip cap 128; bidi stripped; `__proto__` safe; `capObjectEvents` cap 200 + truncated.
  - `ObjectEvents.test.tsx` (testids `object-events*`, `object-event-<i>`): loading, once-per-target (inline loader does not reload), order, "Warning:" prefix, hostile text literal, null fields, "No events found.", cap 200 + "Showing latest 200 events.", static error alert + retry (server text never echoed), after-unmount drop, **A to B to A out-of-order guard**, retarget clears old events.
  - `ObjectBody.test.tsx` (testids `object-body*`): Overview/JSON/Events order, labels first 3 + "+N more", namespace omitted for cluster-scoped, Deleted row, text-only (no `<img>`), masked note, `object-body-toolarge` (/too large/i + /YAML/, no JSON, events still load), invalid alert, error alert + Retry reloads only the view, events failure does not hide the object, **A to B to A out-of-order guard** + retarget shows loading never A under B.
  - `ObjectInspector.body.test.tsx`: BOTH `loadObject`+`loadEvents` given => ObjectBody, `loadManifest` never called, ref/cluster passed, header/Esc/close/invalid keep working; only `loadObject` => legacy manifest path (additive props keep old tests green).
  - `api.objectView.test.ts`: `VITE_K8X_DEMO` "1"/"true": compact JSON (no newline), kind/apiVersion, cluster-scoped, Secret all `<masked>` + `masked:true`, every `DEMO_GVRS` first row kind == discovery kind, unknown/`constructor` => `{kind:"k8s",code:404}`, deep copy; events == `demoEvents(ns, kind-from-discovery, name)`, cluster-scoped resolves; Tauri path delegates to `commands.resourceObjectView/Events`, `IpcError` rejects as-is.
- **A1 review-21-2a split**: component half (stale response out-of-order) is pinned above for both loaders. The App half (`objectSnapshotRef` never pruned: click A, down B, up A shows A's stale overview) is NOT pinned - no App-level test (heavy; see OQ-a). The implementer should still fix it in `App.tsx` (delete the key on retarget and tab close) and the reviewer checks it by reading.
- **Open questions (not guessed)**:
  - OQ-a: add an App-level red test for the snapshot leak (A1 second half)? Needs an App harness with a demo table + keyboard retarget; proposal: a follow-up planner commit if the maintainer wants it pinned, otherwise review-by-reading.
  - OQ-b: should the legacy YAML `object-inspector-manifest` section be removed once `App.tsx` passes the new loaders? Tests pin only "not rendered when both new loaders given". Is the `loadManifest` prop to become optional/removed (would force editing the read-only `ObjectInspector.test.tsx`)?
  - OQ-c: `demo.ts` is frozen and exposes only YAML (`demoManifest`), while `ObjectView.json` must be JSON and the demo `DOCS` are private. Options: (1) additive export from `demo.ts` (unfreezes it), (2) new `lib/mock/demoObject.ts` that rebuilds JSON from `demoTable` + a small YAML-free builder, (3) tiny YAML subset parser (new code, no dependency). Needs a ruling; tests only pin the observable JSON.
  - OQ-d: mock mode WITHOUT `VITE_K8X_DEMO`: reject like `MANIFEST_NEEDS_DESKTOP`, or serve fixtures? Not pinned.
  - OQ-e: unknown demo object error shape pinned as `{kind:"k8s",code:404}` (mirrors `podEvents`); confirm vs `notFound`.
  - OQ-f: scope. Only Overview(Metadata)/JSON/Events are pinned. The ui-ux 5.2 kind sections (Pod reuse, Deployment, Service, ConfigMap/Secret keys, Node), Controlled By link (`view.showResource`), Annotations/Finalizers rows, UID/resourceVersion collapse and the CRD spec/status tree (depth 6, 200 nodes, string 512) have NO tests: 21-2c as scoped here or a follow-up slice? Also `managedFields`/`resourceVersion` are stripped by the backend (OQ3 ruling), so the "Show UID, resourceVersion, managed fields" fold cannot show them.
  - OQ-g: exact copy for the too-large notice and the error alerts is only loosely pinned (/too large/i, /YAML/, non-empty static text). Events copy is exact (ui-ux). "Retarget shows loading, never old data" is a planner pin (not in ui-ux).
  - OQ-h: `ObjectMeta` in `objectView.ts` carries no `ownerReferences`/`uid`; add when OQ-f is answered.

### 21-2c Opus provisional rulings (headless ops tick, 2026-11-16 ~21:00; maintainer ratifies per CS batch)

- OQ-a: NO App-level red test now. Implementer fixes A1 (prune `objectSnapshotRef` on retarget and tab close) in `App.tsx`; the 21-2c review checks it by reading.
- OQ-b: KEEP the legacy YAML `object-inspector-manifest` section as fallback (rendered only when the new loaders are absent). `loadManifest` stays as-is; `ObjectInspector.test.tsx` stays read-only. Removal is a later cleanup.
- OQ-c: Option (2): NEW `ui/src/lib/mock/demoObject.ts` builds JSON from `demoTable` with a small YAML-free builder. `demo.ts` stays frozen. No YAML parser.
- OQ-d: Mock mode WITHOUT `VITE_K8X_DEMO` rejects like `MANIFEST_NEEDS_DESKTOP` (no fixtures outside demo).
- OQ-e: Confirmed: unknown demo object -> `{kind:"k8s",code:404}` (mirrors `podEvents`).
- OQ-f: 21-2c scope = the pinned surface only (Overview/Metadata, JSON, Events, too-large notice, errors). Kind sections, Controlled By link, Annotations/Finalizers rows and the CRD spec/status tree move to a follow-up slice 21-2d (planner kickoff after 21-2c merges). The UID/resourceVersion/managedFields fold is dropped (backend strips them, OQ3).
- OQ-g: Loose pins accepted. Use ui-ux copy where ui-ux defines it; otherwise short static text. "Retarget shows loading, never old data" stays pinned.
- OQ-h: Deferred with OQ-f to 21-2d (`ownerReferences`/`uid` added there).

## Trạng thái 21-2c (implementer OpenCode, 2026-11-16 — worktree `cs-21`, branch `ai/oc/cs-21-2c-object-panel`)

- **Design gate**: APPROVED sẵn (`design-review.md`, Reviewed-Commit `e9d2754`). Red tests + stub của planner ở `87e3236`; rulings OQ-a..h ở `f2ddc34`.
- **21-2c.2 XONG**: thân 7 allowed files — `objectView.ts` (`parseObjectView` truncated-wins/invalid-safe + sanitize + cap chip 128/name 253; `capObjectEvents` 200), `ObjectEvents.tsx` + `ObjectBody.tsx` (load keyed-by-value + runRef guard A→B→A, retarget hiện loading đồng bộ, text-only, error tĩnh + Retry, tooLarge vẫn load events), `api.ts` (2 wrapper: demo flag đúng "1"/"true", không cờ ⇒ `invalid` OQ-d, unknown ⇒ `{kind:"k8s",code:404}` OQ-e, events kind từ `demoDiscovery()`), NEW `mock/demoObject.ts` (OQ-c option 2: JSON từ `*_DOCS` builders đã export + `demoTable`, `demo.ts` đóng băng, không YAML parser), `ObjectInspector.tsx` (nhánh ObjectBody khi BOTH loaders, gate effect legacy — OQ-b giữ fallback YAML), `App.tsx` (truyền loader + **A1 fix**: prune `objectSnapshotRef` lúc retarget timer nổ VÀ lúc đóng tab inspector — OQ-a review-by-reading, không App test).
- **Đo thật**: red baseline kickoff **54 đỏ / 10 xanh (64)** → targeted 8 file **91/91 xanh** (64 mới + 27 đóng băng `ObjectInspector.test`/`object.test`/`demo.test`); full suite **1717/1717** (195 file = 1653 cũ + 64 mới, không test cũ nào đỏ). `tsc` + `eslint` exit 0. Hai sửa nhỏ trong lúc làm: bỏ `title` tooltip (React không escape `<`/`>` trong attribute — pin đóng băng `innerHTML not.toContain("<img")`); import type `ObjectView`/`ResourceEvents` từ `lib/api` alias `_Serialize` thay union bindings (tsc TS2322).
- **Gates**: `just check` exit 0 (**845** Rust tests passed = 815 cũ + 30 object_view 21-2b; bindings regen identical — chỉ stat-dirty LF/CRLF, đã khôi phục, KHÔNG commit); `just ui-check` exit 0; `BASE_REF=ai/cc/p1-integration just guard` exit 0 (changed=80, zoneA=0, zoneB=5 = backend 21-2b đã merge + security APPROVE §21-2b.3, KHÔNG thuộc diff 21-2c; test-integrity OK — không finding). `VITE_K8X_DEMO=1 pnpm -C ui build` exit 0 (156 modules). `just it` không yêu cầu cho 21-2c (Zone C).
- **21-2c.3 CHỜ**: `pnpm -C ui preview` + maintainer duyệt bằng mắt = **manual check needed** (agent không tự duyệt được; precedent EVD-2/4/7/9/11). Chưa merge; không push.
- Evidence: `evidence/EVD-cs-21-nav-inspector-12.txt` (red→green + suite + chi tiết implement), `evidence/EVD-cs-21-nav-inspector-13.txt` (check/guard/ui-check/build + manual check).
- Commits: `de9f169` `feat(ui): CS-21-2c object panel body [green]` (code, 7 file) + commit docs kèm evidence này. Không sửa test/Zone A/dependency; không push.
- Checkbox step 21-2c + DoD giữ CHƯA tick theo precedent (EVD-5/7/9/11): còn maintainer web-demo review (21-2c.3) + merge; tick khi maintainer duyệt.

### 21-2d kickoff - red tests (planner, 2026-11-16)

- **Branch**: `ai/oc/cs-21-2d-object-sections` (cut from `e2f20a1`, includes merged 21-2c). Scope: UI only (Zone C). Backend check: `object_view` strips only `managedFields`/`resourceVersion` (`manifest.rs` `DISPLAY_STRIPPED_METADATA`), so `ownerReferences` and `uid` ARE present in `json` - no Zone B work needed.
- **Steps**: 21-2d.1 planner red tests (this commit) -> 21-2d.2 implement -> `just ui-check` + `just guard` -> 21-2d.3 web demo review (batched with the CS-21 batch) -> merge.
- **Tests added (READ-ONLY for the implementer)**: `ui/src/lib/inspect/objectSections.test.ts`, `ui/src/components/inspector/object/ObjectBody.sections.test.tsx`, `ui/src/components/inspector/object/ObjectEvents.type.test.tsx`.
- **Stubs added (implementer replaces)**: NEW `ui/src/lib/inspect/objectSections.ts` (`kindSections`, `buildTree`, `genericSections`, caps `TREE_MAX_DEPTH=6`, `TREE_MAX_NODES=200`, `TREE_STRING_MAX=512`, types); `objectView.ts` (`ObjectMeta.uid`, `ObjectMeta.ownerReferences`, `ParsedObjectView.ok.sections` + `.generic`, stubbed values); `ObjectBody.tsx` + `ObjectInspector.tsx` (optional props `resolveOwner`, `onShowResource`, unused).
- **Implementer allowed files (21-2d.2)**: `ui/src/lib/inspect/objectSections.ts`, `ui/src/lib/inspect/objectView.ts`, `ui/src/components/inspector/object/ObjectBody.tsx`, `ui/src/components/inspector/object/ObjectEvents.tsx`, NEW non-test `ui/src/components/inspector/object/*.tsx` helpers if needed (e.g. `ObjectTree.tsx`), `ui/src/components/inspector/ObjectInspector.tsx` (pass-through only), `ui/src/App.tsx` (wire `resolveOwner` from the discovery kinds list and `onShowResource` -> registry `view.showResource`; nothing else), `ui/src/lib/mock/demoObject.ts` ONLY to add owner refs/uid to demo docs if OQ-k is "yes". READ-ONLY: all tests (new and 21-2c), `bindings.ts`, `demo.ts`. FORBIDDEN as in the shared list above (Zone A/B, deps, push).
- **Pins** (`cd ui && pnpm vitest run <3 files>`): measured red baseline **32 failed / 7 passed (39)**; the 7 passing are trivial on stubs (constants, gating `[]`, empty-input `null`, missing uid => null, no-controller row absent, too-large hides section, generic-empty). `pnpm tsc --noEmit` clean. Existing 21-2c tests stay green.
  - Sections (pure): Deployment `Replicas` = "N desired, N updated, N ready, N unavailable" (missing counts = 0), `Strategy`, `Selector` = "k=v, k=v"; Service `Type`, `Cluster IP`, one `Port` row per port "name 80/TCP \u2192 targetPort" (name omitted when absent), `Selector`, `Session affinity`; ConfigMap `Keys` chips (sorted, data + binaryData) + notice "Read-only. Open YAML to see values."; Secret `Type`, `Keys` chips, notice "Secret values are hidden. Only key names are shown." (values never appear, even if the backend ever sends them); Node `Conditions` chips `Type=Status`, `Taints` chips `key=value:Effect` / `key:Effect`, `Addresses`, `OS`, `Kubelet`, `Runtime`, `Capacity`, `Allocatable` ("cpu 4, memory 8Gi"). Gating by kind AND group: only core `v1` and `apps/v1`; a CRD named Service/Secret gets none.
  - Tree: `buildTree` nodes `{key, kind: leaf|object|array, value?, count?, children?}`; leaves stringified, strings sanitized + 512; depth cap exactly 6 levels emitted; 200-node cap counted in preorder across descendants with `more` = dropped nodes; `managedFields` excluded at any depth; `__proto__` is data; `null` for non-container/empty. `genericSections`: only kinds WITHOUT a section; `conditions` chips `Type=Status`, `spec`/`status` trees.
  - `parseObjectView`: `meta.uid`, `meta.ownerReferences` (`{apiVersion, kind, name, controller}`, sanitized, entries without string kind+name skipped), `sections`, `generic`.
  - `ObjectBody` DOM: `object-body-annotations` (first 2 chips `object-body-annotation`, `last-applied-configuration` excluded, "+N more" `object-body-annotations-more`, em dash when none), `object-body-finalizers` (`object-body-finalizer` chips or em dash), `object-body-controlledby` (button; controller owner only; click => `onShowResource({gvr, namespace, select})`, child's namespace or "*" when owner not namespaced), `object-body-controlledby-text` (not served / no resolver; no click), row absent without controller owner, `object-body-ids` closed `<details>` with `object-body-uid`, `object-body-section-<id>` (+ `object-body-chip`, `object-body-section-notice`) between Overview and JSON, `object-body-conditions`, `object-body-tree-spec|status` (`object-body-tree-node`, `object-body-tree-more` "\u2026 N more"), all text nodes (no `<a>`, no `<img>`). `ObjectInspector` passes `resolveOwner`/`onShowResource` through.
  - NITs: `ObjectEvents` meta line wraps `e.type` in `displayText`; too-large/invalid copy says "Open YAML" (toolbar button), never "YAML tab" (existing 21-2c pin `/YAML/` still holds).
- **Open questions (proposed defaults; Opus rules)**:
  - OQ-i: Pod "reuse" - pods keep their own `pod/<name>` + `InspectorView` path; the generic panel gets NO Pod section in 21-2d (a Pod opened via `obj/` falls to the generic tree). Confirm.
  - OQ-j: deferred, need extra loads (not UI-only): Deployment `Conditions`/`ReplicaSets`/`Pods` links, Service `Endpoints`/LB ingress, CRD printer-column Summary. Proposal: Deployment conditions chips only if trivial (not pinned), the rest a later slice.
  - OQ-k: demo mode owner refs - should `demoObject.ts` add `ownerReferences`/`uid` so the web demo shows Controlled By? Not pinned; proposal yes for pod -> ReplicaSet only if cheap.
  - OQ-l: `resolveOwner` source = discovery kinds (apiVersion+kind -> gvr key, `namespaced`) in `App.tsx`; owner kinds missing from discovery render plain text. Confirm; `view.showResource` goes through the registry (R2), not a direct dispatch.
  - OQ-m: UID fold keeps UID only (resourceVersion/managedFields stripped by backend, last-applied excluded from Annotations and not shown elsewhere in 21-2d). Confirm dropping the "last-applied configuration" line of ui-ux 5.2 item 9.
  - OQ-n: tree node expand/collapse is native `details` (first level open); not pinned beyond node count/text.
- **Opus provisional rulings (2026-11-16, interactive 060af4bf; maintainer ratifies in CS-21 batch)**:
  - OQ-i: CONFIRMED - no Pod section in 21-2d; pods keep `pod/<name>` + InspectorView.
  - OQ-j: CONFIRMED deferred to a later slice (21-2e or P2); Deployment condition chips optional, not required.
  - OQ-k: YES, cheap only - add `uid` + one controller ownerReference (pod -> ReplicaSet/Deployment) to demo docs in `demoObject.ts`; no new demo kinds.
  - OQ-l: CONFIRMED - discovery kinds in App.tsx; registry `view.showResource`; unknown owner kinds plain text.
  - OQ-m: CONFIRMED - UID only; drop the last-applied line.
  - OQ-n: CONFIRMED - native `details`, first level open.

## Trạng thái 21-2d (implementer OpenCode, 2026-11-16 — worktree `cs-21`, branch `ai/oc/cs-21-2d-object-sections`)

- **21-2d.2 XONG**: thân 7 allowed files — `objectSections.ts` (kindSections gate kind AND group: Deployment apps/v1, Service/ConfigMap/Secret/Node v1; Secret/ConfigMap chỉ KEY, không bao giờ đọc value; buildTree cap depth 6 / 200 node preorder + `more` / string 512, managedFields loại mọi depth, `__proto__` là data; genericSections chỉ kind không có section; `sanitizeStripped` = sanitizeLogText + bỏ U+FFFD — control/bidi LOẠI chứ không thay, dùng chung cho uid/owners/e.type), `objectView.ts` (meta.uid + ownerReferences sanitized/strip, entries thiếu kind+name string bị bỏ; sections/generic nối kindSections/genericSections; trường 21-2c giữ nguyên), `ObjectBody.tsx` (Annotations 2 chip + loại last-applied + "+N more", Finalizers, Controlled By chỉ controller owner — button khi resolveOwner serve + có onShowResource, namespace child's hoặc "*" cho owner cluster-scoped, plain text ngược lại, không row khi không controller; `object-body-ids` details ĐÓNG chỉ UID — OQ-m; sections giữa Overview và JSON; generic conditions + spec/status trees native details level 1 open — OQ-n; copy too-large/invalid "Open YAML" không "YAML tab"), `ObjectEvents.tsx` (e.type qua sanitizeStripped — NIT), `ObjectInspector.tsx` (chỉ pass-through), `App.tsx` (chỉ wiring OQ-l: resolveOwner từ navKindIndex.entries preferred+listable, showOwnerResource qua registry `view.showResource` source "menu"), `demoObject.ts` (OQ-k cheap: uid đã có từ builders; pod thêm 1 controller ownerReference — Deployment cùng app+ns nếu có hàng demo, ngược lại ReplicaSet plain-text; không demo kind mới).
- **Rulings áp dụng**: OQ-i không Pod section; OQ-j không extra loads (conditions/ReplicaSets/Pods/Endpoints/printer columns = slice sau); OQ-k yes-cheap; OQ-l discovery kinds + registry; OQ-m UID only; OQ-n native details.
- **Đo thật**: red baseline kickoff **32 đỏ / 7 xanh (39)** → targeted 8 file **99/99 xanh** (39 mới + 60 đóng băng 21-2a/2c); full suite **1756/1756** (198 file = 1717 cũ + 39 mới, không test cũ nào đỏ). `tsc` + `eslint` exit 0.
- **Gates**: `just ui-check` exit 0; `just check` exit 0 (845 Rust tests passed, 1 leaky có sẵn; bindings regen identical — stat-dirty LF/CRLF đã khôi phục, KHÔNG commit; deny ok); `BASE_REF=ai/cc/p1-integration just guard` exit 0 chạy 2 lần trước/sau commit (changed=87, zoneA=0, zoneB=5 = backend 21-2b đã merge + security APPROVE, KHÔNG thuộc diff 21-2d; test-integrity OK — không finding, không dependency mới). `VITE_K8X_DEMO=1 pnpm -C ui build` exit 0. `just it` không yêu cầu (Zone C).
- **21-2d.3 CHỜ**: `pnpm -C ui preview` + maintainer duyệt bằng mắt = **manual check needed** (batched CS-21 batch; precedent EVD-2/4/7/9/11/13). Chưa merge; không push.
- Evidence: `evidence/EVD-cs-21-nav-inspector-14.txt` (red→green + suite + chi tiết implement), `evidence/EVD-cs-21-nav-inspector-15.txt` (gates + build + manual check).
- Commits: `b206361` `feat(ui): CS-21-2d object sections [green]` (code, 7 file) + commit docs kèm evidence này. Không sửa test/Zone A/dependency; không push.
- Checkbox step/DoD giữ CHƯA tick theo precedent (EVD-5/7/9/11/12): DoD mục 1–2 ĐÃ đạt cho 21-2d (đo thật ở trên), mục 3 (maintainer web demo review, batched) + 4 (PR/merge) còn chờ.
