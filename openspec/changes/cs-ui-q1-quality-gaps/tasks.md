# CS-UI-Q1 — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.
> Branch: `ai/oc/cs-ui-q1-quality-gaps` (base `2027e5a` = `ai/cc/p1-integration`).

## Allowed files (exact) — Zone per file

UI (**Zone C** — tất cả):
- `ui/src/index.css` — R1 (chrome-only `user-select`), R2 (reduced motion), R3 (`:root` `color-scheme` + `:root[data-theme="k8x-light"]` đủ mọi token, trong `@layer base`), R4 (dark `--color-faint` ≥ 4.5:1; giá trị token chỉ ở `@theme`/block light), R5 (selection/caret/focus/scrollbar/tabular). Giữ mọi tên token hiện có; không thêm màu literal ngoài 2 block token.
- `ui/src/main.tsx` — **chỉ** gọi `applyTheme(DEFAULT_THEME_PREFERENCE)` trước `createRoot(...)` (R3).
- `ui/src/lib/theme/theme.ts` — thân hàm; giữ hằng số/kiểu/chữ ký đã khai báo ở `[red]`.
- `ui/src/lib/theme/contrast.ts` — thân hàm; giữ chữ ký/hằng số.
- `ui/src/components/icons/Icon.tsx` — thân `Icon` + các hình vẽ JSX (R6); giữ `ICON_NAMES`, `IconName`, `IconProps`, export default.
- Thay glyph → `<Icon>` (**chỉ** thay glyph + class bố cục icon/text như `inline-flex items-center gap-1`/`shrink-0`; giữ nguyên test id, role, aria-label, text, class mang nghĩa — design.md §Glyph inventory):
  `ui/src/App.tsx`, `ui/src/components/FilterBar.tsx`, `ui/src/components/PodsTable.tsx`, `ui/src/components/ResourceTable.tsx`, `ui/src/components/inspector/InspectorEvents.tsx`, `ui/src/components/inspector/InspectorPodSpec.tsx`, `ui/src/components/inspector/InspectorUsage.tsx`, `ui/src/components/inspector/InspectorView.tsx`, `ui/src/components/logs/LogsView.tsx`, `ui/src/components/palette/CheatSheet.tsx`, `ui/src/components/shell/Breadcrumb.tsx`, `ui/src/components/shell/TabStrip.tsx`
- `openspec/changes/cs-ui-q1-quality-gaps/**` trừ `design.md`, `proposal.md`, `specs/**` và các mục Allowed/READ-ONLY/FORBIDDEN của file này (evidence, tick Steps/DoD).

Planner / design-gate scope (không phải implementer): `openspec/changes/cs-ui-q1-quality-gaps/{proposal,design,tasks}.md`, `specs/ui-quality/spec.md`, `docs/vi/TASKS.md`, `docs/vi/design/ui-shell.md`, `docs/vi/design/ui-quality.md`; test infra `ui/src/testing/{cssRules,glyphs}.ts`, `ui/vite.config.ts`; `feature.md` + `ui-ux.md` (designer); `design-review.md` (Claude).

READ-ONLY (acceptance tests + test infra — không sửa, không skip; test-integrity chặn):
- mới: `ui/src/index.css.test.ts`, `ui/src/noGlyphIcons.test.ts`, `ui/src/App.icons.test.tsx`, `ui/src/lib/theme/theme.test.ts`, `ui/src/lib/theme/contrast.test.ts`, `ui/src/components/icons/Icon.test.tsx`, `ui/src/components/icons/usage.test.tsx`, `ui/src/testing/cssRules.ts`, `ui/src/testing/glyphs.ts`, `ui/vite.config.ts`
- cũ: mọi `ui/src/**/*.test.ts(x)` (kể cả 3 file đã supersede S1–S3 — design.md §Superseded tests), mọi `crates/**/tests/**`, `ui/src/lib/mock-data.ts`

FORBIDDEN: **Zone A** (toàn bộ `zones.toml` `[zone_a]` — đặc biệt `crates/k8x-app/tauri.conf.json` (window theme = Claude follow-up, design R3), `crates/k8x-app/capabilities/**`, `*redact*`, `docs/agent/**`, `.github/**`, `scripts/ci/**`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`, `zones.toml`); **mọi file Zone B** (`crates/**`, `Cargo.toml`, `Cargo.lock`, `ui/package.json`, `ui/pnpm-lock.yaml`) — không Rust, không IPC, không dependency; `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`; `ui/index.html`; mọi icon library / SVG file / SVG dựng từ chuỗi / `dangerouslySetInnerHTML` / `style` attribute trên icon; thêm `ICON_NAMES` ngoài 13 tên (✦/🔒 chưa render — design §Glyph inventory); command/setting/persist theme (CS-07); đổi text/test id/role/aria-label hiện có ngoài việc bỏ glyph; `console.*`.

## Steps (mỗi layer xanh riêng trước khi sang layer sau)

- [x] 0. Planner: acceptance tests + stub (đỏ) + docs — commit `[red]` (SHA trong báo cáo planner). `BASE_REF=2027e5a just guard` phải `zoneA=0`, `zoneB=0`.
- [x] 1. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED
- [x] 2. `contrast.ts` + `theme.ts` → `pnpm -C ui exec vitest run src/lib/theme` (`contrast` 9/9, `theme` 11/11)
- [x] 3. `Icon.tsx` → `pnpm -C ui exec vitest run src/components/icons/Icon.test.tsx` (17/17)
- [x] 4. `index.css` → `pnpm -C ui exec vitest run src/index.css.test.ts` (22/22)
- [x] 5. `main.tsx` (`applyTheme`) → `pnpm -C ui exec tsc --noEmit`
- [x] 6. Thay glyph trong 12 file component/App → `pnpm -C ui exec vitest run src/noGlyphIcons.test.ts src/App.icons.test.tsx src/components/icons src/components/inspector src/components/shell` + **mọi** test App/component cũ xanh không sửa
- [x] 7. `just ui-check` · `BASE_REF=2027e5a just guard`
- [x] 8. Evidence EVD-cs-ui-q1-1…2 vào `evidence/` (EVD-1 = `deferred (pre-demo)` theo DECISIONS #32)
- [ ] 9. Claude review (checklist `[code/EVD]` #12–#14; threat model design.md) — kết quả trong PR

## Verification

```
just ui-check                    # tsc + eslint + vitest
BASE_REF=2027e5a just guard      # zone-guard (zoneA=0, zoneB=0) + test-integrity
pnpm -C ui dev                   # mock mode: OS light/dark → theme follows; select + copy a pod name / event message;
                                 # OS "reduce motion" → hover colours still change, skeleton static
```
`just check` (Rust) không bắt buộc — change không được chạm Rust.

## Evidence

- **EVD-cs-ui-q1-1 (GUI) — `deferred (pre-demo)`** (DECISIONS #32): screenshot pods view + Inspector + palette ở **k8x-dark và k8x-light** (light: devtools `document.documentElement.dataset.theme = "k8x-light"` tới khi có CS-07), **zoom 200%**, chọn + copy tên pod/message event, OS reduce-motion bật (hover vẫn đổi màu, skeleton đứng yên), scrollbar/selection/focus ring có theme ở cả hai theme, axe không lỗi contrast.
- **EVD-cs-ui-q1-2** — log thật `just ui-check` + `BASE_REF=2027e5a just guard`.

## Trạng thái test lúc commit `[red]` (đo thật — `pnpm -C ui test --run`)

| Suite / file | Test | Với stub |
|---|---|---|
| `ui/src/index.css.test.ts` | 22 | **đỏ 17**; xanh 5 guard (không rule nào bắt nội dung non-selectable; có block reduced-motion; dark giữ đủ token; mọi token là hex; C1 màu ngoài token) |
| `ui/src/noGlyphIcons.test.ts` | 3 | **đỏ 1**; xanh 2 guard (phạm vi quét; detector) |
| `ui/src/App.icons.test.tsx` | 3 | **đỏ 3** |
| `ui/src/lib/theme/theme.test.ts` | 11 | **đỏ 9**; xanh 2 (hằng số; không `matchMedia` ⇒ `null`) |
| `ui/src/lib/theme/contrast.test.ts` | 9 | **đỏ 6**; xanh 3 (từ chối input sai ⇒ `null`; `null` khi không parse; ngưỡng AA) |
| `ui/src/components/icons/Icon.test.tsx` | 17 | **đỏ 15**; xanh 2 (tập tên; nguồn không có chuỗi SVG/raw HTML) |
| `ui/src/components/icons/usage.test.tsx` | 2 | **đỏ 2** |
| UI cũ — 3 assertion supersede S1–S3 (`InspectorView.events`, `InspectorView.podSpec`, `Breadcrumb`) | 3 | **đỏ 3** (xanh sau khi thay glyph) |
| UI cũ còn lại | 1101 | xanh, phải giữ xanh |
| Rust | — | không đổi (không file Rust nào trong diff) |

Tổng UI: **1171 (56 đỏ, 1115 xanh)** = 67 mới (53 đỏ, 14 xanh) + 1104 cũ (3 supersede đỏ). Sau implement: 1171/1171 xanh.

## Constraints

- Không I/O mới; không IPC/command; không dependency; `bindings.ts` không đổi; không `console.*`.
- Màu chỉ qua token (ESLint C1 + test); giá trị token chỉ trong `@theme` và `:root[data-theme="k8x-light"]`.
- Rule mới trong `@layer base` (để utilities Tailwind vẫn thắng); body/`.mono`/`tr.err` hiện có giữ nguyên ngoài việc bỏ `user-select: none` khỏi `body`.
- Icon: JSX tĩnh trong `Icon.tsx`, `aria-hidden`, text label giữ nguyên; masking không đổi.

## Definition of Done

- [x] Toàn bộ acceptance test xanh **không sửa test**; test cũ vẫn xanh (UI 1171/1171; Rust không đổi)
- [x] `just ui-check` + `BASE_REF=2027e5a just guard` xanh (zoneA = 0, zoneB = 0, test-integrity OK, 0 manifest đổi)
- [x] Không dependency mới; không chạm file ngoài danh sách; `bindings.ts` không đổi
- [x] Evidence EVD-cs-ui-q1-2 (log thật); EVD-1 `deferred (pre-demo)`
- [ ] Review Claude — kết quả trong PR; PR template (AI disclosure)
