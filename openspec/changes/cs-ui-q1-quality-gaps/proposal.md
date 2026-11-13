# CS-UI-Q1 — Sửa 4 lỗ hổng chất lượng UI + icon SVG thay glyph

> Nguồn: DECISIONS #36, `docs/vi/design/ui-quality.md` §4 (Icons), §5 (Known gaps), checklist `docs/agent/ui-quality-checklist.md` (#7, #9, #11, #12, #14), research `docs/vi/research/2026-11-13-impeccable.md`. Base `2027e5a` (`ai/cc/p1-integration`). Branch `ai/oc/cs-ui-q1-quality-gaps`.

## Why

ui-quality §5 ghi 4 lỗ hổng có trong code hiện tại, cộng với quy tắc icon của DECISIONS #36:

1. `body { user-select: none }` — tên pod, message lỗi, event (ngoài `.mono`) **không chọn/copy được**.
2. Reduced-motion ép mọi `animation/transition-duration: 0.01ms !important` — xoá luôn phản hồi trạng thái không-chuyển-động (đổi màu/opacity).
3. Chưa có token `k8x-light` (ui-shell §8 hứa 2 theme built-in; §13 #7 chốt mặc định `auto` theo `prefers-color-scheme`).
4. Scrollbar, `::selection`, caret, focus ring chưa theme; cột số chưa `tabular-nums`.
5. ~40 chỗ dùng **unicode glyph làm icon** (⚠ ✕ ● ◌ ◆ ⟳ ⬤ ⓘ ✓ ▸ ⋯ × ↑ ↓) — DECISIONS #36 cấm; phải là inline SVG component viết bằng JSX, `aria-hidden`, kèm text label.

Thêm (phát hiện khi planning): token dark `--color-faint` chỉ đạt **3.19:1** trên `bg` (2.71:1 trên `panel2`) trong khi đang mang nội dung thật (cột Age/Node, timestamp log, số đếm, freshness) — vi phạm WCAG 2.2 AA (checklist #12 "cả hai theme"). Change này nâng `faint` dark lên ≥ 4.5:1.

## What Changes

- `ui/src/index.css`:
  - bỏ `user-select: none` khỏi `body`; chỉ áp cho chrome (`button`, `[role="tab"]`, `nav`, `th`, …) trong `@layer base`;
  - reduced-motion mới: `animation: none`, `transition-property` chỉ còn màu/opacity/box-shadow, `scroll-behavior: auto`. Không ép duration;
  - block `:root[data-theme="k8x-light"]` (trong `@layer base`) override **đủ mọi** `--color-*` của `@theme`, cùng `color-scheme` theo theme;
  - `::selection`, `caret-color`, `:focus-visible` outline, `scrollbar-color` + `::-webkit-scrollbar-thumb` lấy từ token;
  - `table { font-variant-numeric: tabular-nums }`;
  - `--color-faint` (dark) nâng lên ≥ 4.5:1 trên 4 surface.
- `ui/src/lib/theme/theme.ts` (mới): `resolveTheme`, `applyTheme` (ghi `data-theme` lên `<html>`; `auto` theo `matchMedia`), `isThemePreference`. `main.tsx` gọi `applyTheme("auto")` trước render.
- `ui/src/lib/theme/contrast.ts` (mới): helper WCAG thuần (`parseHexColor`, `relativeLuminance`, `contrastRatio`, `blendOver`) — test contrast token chạy trên nó.
- `ui/src/components/icons/Icon.tsx` (mới): `<Icon name=… />` — 13 icon SVG viết bằng JSX; thay mọi glyph-icon trong 13 file component (danh sách đầy đủ: design.md §Glyph inventory).
- Test infra (planner): `ui/src/testing/{cssRules,glyphs}.ts`, `ui/vite.config.ts` (`test.css.include` để đọc `index.css?raw`).
- Docs: `ui-shell.md` §8 + §26, `ui-quality.md` §5 (trạng thái), `TASKS.md` (dòng CS-UI-Q1).

## Out of scope (ghi lại, không làm ở đây)

- Type-scale token (ui-quality §5 dòng cuối) và căn phải cột số (checklist #8) → follow-up `cs-ui-q2` (Open question 1).
- Lưu lựa chọn theme / setting `workbench.theme` / UI chọn theme → **CS-07**.
- Theme user (`themes/*.json`), OKLCH → CS-07 theme engine; high-contrast → P4.
- Icon ✦ (Ask AI) và 🔒 (gutter terminal) **chưa được render** ở `2027e5a` → thêm vào `ICON_NAMES` khi CS-10 / bề mặt AI render chúng (không làm icon chưa dùng).

## Impact

- Zone **C** thuần (`ui/**`, docs). Không Rust, không IPC, không dependency, `bindings.ts` không đổi.
- **Zone A: không chạm.** Follow-up Claude Zone A: `crates/k8x-app/tauri.conf.json` đặt window `"theme": "Dark"` — nhiều khả năng ép `prefers-color-scheme: dark` trong WebView ⇒ `auto` luôn ra dark trong app desktop tới khi CS-07 bỏ/điều khiển window theme (design.md §Theme). CSP không cần đổi (SVG inline qua React DOM, không `style` attr, không URL).
- Supersede có chủ đích (3 assertion, design.md §Superseded tests): `InspectorView.events.test.tsx` (⚠ → svg), `InspectorView.podSpec.test.tsx` (⚠ → svg), `Breadcrumb.test.tsx` (▸ → svg chevron).
- Thay đổi hiển thị: `faint` dark sáng hơn; accessible name nút Refresh đổi từ "⟳ Refresh" → "Refresh" (tốt hơn cho screen reader).
- Implementer đề xuất: **model rẻ (OpenCode qwen)** — thay thế cơ học + CSS + helper thuần; escalation **Sonnet**. Design gate DECISIONS #28 (`feature.md` + `ui-ux.md` + `design-review.md` APPROVED) trước khi code.
