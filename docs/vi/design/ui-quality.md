# UI quality — nguyên tắc chất lượng giao diện k8x

Trạng thái: v0.2 (2026-11-23; v0.1 2026-11-13). Nguồn tham khảo: [pbakaus/impeccable](https://github.com/pbakaus/impeccable) (Apache-2.0), pin tại commit merge PR #1426 (skill/CLI 4.9.0, 2026-11-13). Đánh giá đầy đủ: [`../research/2026-11-13-impeccable.md`](../research/2026-11-13-impeccable.md) — chọn phương án (b): **diễn giải thành text của k8x, không dependency, không tooling**. Nội dung dưới đây là diễn giải theo ngữ cảnh k8x, không chép nguyên văn.
v0.2 thêm §2.9 và một phần §2.7/§3 diễn giải từ skill `frontend-design` của Anthropic (Apache-2.0), và §7 cho rule học từ maintainer qua skill `/learn-taste` (`.claude/skills/learn-taste/`, chuyển thể từ emilkowalski/skills, MIT) — DECISIONS #53.
Checklist cho agent: [`docs/agent/ui-quality-checklist.md`](../../agent/ui-quality-checklist.md). Nền: [`ui-shell.md`](ui-shell.md) (§7 states, §8 theme, §9 untrusted, §10 a11y).

## 1. Mục đích & phạm vi

k8x là IDE dày đặc, keyboard-first, dành cho người vận hành cluster — không phải trang marketing. Mục tiêu: chính xác, kiềm chế, dễ quét bằng mắt.

- Chỉ dùng **design token** (C1; ESLint cấm hex). Không hard-code màu, cỡ chữ, thời lượng motion.
- **WCAG 2.2 AA** ở cả `k8x-dark` và `k8x-light`.
- Text từ cluster/log/event/LLM là **DATA**: chỉ render dạng text (§9 của `ui-shell.md`).
- Doc này chỉ thêm **delta** so với các rule đã có (C1, D3, D6, D7, §7, §9); không lặp lại chúng.

## 2. Nên áp dụng

### 2.1 Màu
- **Accent** chỉ cho primary action, selection hiện tại, focus và state. Không trang trí.
- Chrome (activity bar, sidebar, panel) dùng **các bậc neutral** riêng, tách khỏi vùng nội dung; item không active dùng neutral, không dùng màu đậm.
- Một bộ affordance thống nhất: nút save ở hai nơi phải trông giống nhau. Style mới (button/chip/badge) cần lý do.

### 2.2 Typography
- Một type scale **cố định theo rem**, tỉ lệ ~1.125–1.2, đặt thành token. Không fluid type.
- Mono dành cho tên resource, UID, image ref, YAML, log, số liệu (hợp lệ trong k8x).
- Cột số (age, restarts, CPU/mem): `font-variant-numeric: tabular-nums`, căn phải; định dạng số/đơn vị qua `Intl`.

### 2.3 Motion
- Chỉ để báo đổi state, **150–250 ms**; không có choreography lúc load.
- `prefers-reduced-motion`: bỏ chuyển động nhưng **giữ phản hồi không-chuyển-động** (đổi màu/opacity, nhãn). Cấm kiểu "mọi duration = 0.01ms" làm mất feedback.

### 2.4 Component & overlay
- Mọi control tương tác có đủ default/hover/focus-visible/active/disabled (+ loading/error nếu có); disabled kèm lý do (D6).
- **Skeleton** đúng hình dạng nội dung, không spinner giữa màn hình. Empty state nêu bước tiếp theo (D7).
- **Modal là lựa chọn cuối**: ưu tiên inline, Inspector, palette. Dialog/popover render qua portal/popover để không bị clip bởi `overflow`; nêu focus target khi mở/đóng.

### 2.5 Harden (bảng và Inspector)
- Chuỗi dài/không ngắt (name 100+ ký tự, UID, image có digest, label value 63+, annotation): ellipsis + giá trị đầy đủ ở tooltip/Inspector + copy. Không cột/panel nào nở vô hạn. Chỉ áp dụng cho giá trị đã qua IPC; giá trị bị che (Secret data, `ui-shell.md` §9.4) vẫn che ở tooltip/Inspector/copy — copy Secret chỉ qua `reveal` có audit.
- Flex/grid item chứa text đặt `min-width: 0`; layout đứng được ở **zoom 200%** và cỡ cửa sổ tối thiểu.
- 1000+ row: virtualize (đã có). Lỗi một component không chặn cả UI.
- Dọn listener/subscription khi unmount.

### 2.6 Bề mặt mặc định của browser
- Theme từ token: **scrollbar, `::selection`, caret, focus ring**. Không để WebView2 hiện style mặc định ở dark mode.
- Text nội dung (tên, message, event, label) **chọn/copy được**; `user-select: none` chỉ cho chrome (nút, tab, rail).

### 2.7 Copy
- Nút gọi tên hành động ("Delete pod", không "OK"). Lỗi theo mẫu **what broke + why + next step**, ánh xạ `IpcError.kind` (§7).
- Một động từ cho một hành động trên toàn app ("Delete" ở mọi nơi, không lẫn Delete/Remove); câu chủ động; từ ngữ đơn giản, chỉ dùng thuật ngữ Kubernetes khi cần.
- Không đặt nhãn lặp lại điều nội dung đã thể hiện (không "Name:" trên heading tên resource, không caption "Status" trên badge đã có chữ).
- Đoạn văn xuôi (help text, empty state, thân dialog, chi tiết lỗi) giới hạn ~80 ký tự/dòng (`max-width` theo `ch`); ô bảng và log không áp dụng.
- Đánh số (1., Bước 1) chỉ khi là chuỗi thao tác thật sự có thứ tự.

### 2.8 Khung audit
5 chiều, mỗi chiều 0–4 (tổng /20): A11y, Performance, Theming, Responsive, Implementation integrity. Severity: **P0** chặn task · **P1** vi phạm WCAG AA/lỗi lớn · **P2** nhỏ · **P3** polish. Tách **deterministic finding** (lint, axe, test) khỏi **visual judgment**. Dùng cho `design-review.md` và review UI trước demo (DECISIONS #32).

### 2.9 Quy trình thiết kế (từ `frontend-design`)
1. **Token plan trước wireframe:** trong `ui-ux.md` nêu token có sẵn nào dùng cho vai trò nào (surface, text, accent, status, vai trò chữ). Token mới phải có lý do hoặc ghi vào open questions.
2. **Wireframe ASCII** (đã bắt buộc trong template `ui-ux.md`).
3. **Tự review bản nháp** đối chiếu `ui-shell.md` + component sẵn có: tìm chỗ lệch pattern, không tìm sự "khác biệt".
4. **Sau khi build:** implementer so UI thật với wireframe + token plan, chụp cả hai theme (chỉ dữ liệu fixture, che theo `04-evidence.md`), ghi khác biệt vào PR. Chưa là điều kiện merge khi EVD còn hoãn (DECISIONS #32).

Brief, `ui-shell.md` và DECISIONS luôn thắng gợi ý chung của skill.

## 3. Không áp dụng

| Mục (impeccable, trừ khi ghi nguồn khác) | Lý do bỏ |
|---|---|
| "Một authored motion moment", "commit to bold" | Dành cho trang Persuade/Experience; IDE cần kiềm chế |
| Card radius 12–16px, chiến lược shadow, hero metric, eyebrow, numbered section | Khuyến khích whitespace lớn, không hợp density compact (DECISIONS #9) |
| "World/seeded world" mượn texture từ sản phẩm | IDE trung tính, không cần |
| 401 → redirect to login | k8x không có login; ánh xạ `IpcError.kind` (`auth`/403 → `forbidden`) |
| Touch target 44px | Desktop dùng WCAG 2.2 SC 2.5.8 (tối thiểu **24×24**), khớp row ~32px |
| i18n Ả Rập/RTL | Ngoài phạm vi (k8x: EN + VI) |
| Cấm monospace như "costume" | Mono hợp lệ cho tên resource/UID/YAML/log/số |
| Tooling: `npx impeccable`, hooks, live mode, `generate`, catalog, PRODUCT.md/DESIGN.md | Vi phạm "no new dependency", có network/telemetry; `ui-shell.md` + DECISIONS là nguồn duy nhất |
| `frontend-design`: "distinctive", tránh mặc định, aesthetic táo bạo | k8x ưu tiên nhất quán với design system có sẵn, không tìm sự khác biệt |
| `frontend-design`: hero-first, layout bất đối xứng, motion dàn dựng khi load trang | Dành cho landing page; IDE dày đặc, motion chỉ báo state (§2.3) |
| `frontend-design`: tuỳ chọn font/palette mới mỗi dự án | Token C1 + DECISIONS #9 đã cố định |

(Rule "cấm emoji/unicode thay icon" của impeccable thì **áp dụng** — xem §4.)

## 4. Icons

Maintainer chốt (2026-11-13, DECISIONS #36): **không dùng emoji/unicode glyph làm icon** (✦, 🔒, ⚠ …).

- Dùng **inline SVG icon component** (React, không thêm dependency), `aria-hidden="true"`, luôn kèm **text label** (hoặc `aria-label` trên control cha khi icon-only + tooltip). SVG viết bằng JSX trong repo: không dựng SVG từ chuỗi / `dangerouslySetInnerHTML`, không `src` từ xa, không thêm thư viện icon.
- Áp dụng cho ✦ (Ask AI / AI status) và 🔒 (overlay gutter terminal) trong `ui-shell.md`, và mọi icon về sau. Màu icon lấy từ token; status vẫn là màu + icon + chữ (D3).
- Ký tự trong ASCII mockup chỉ là placeholder vị trí, không phải spec glyph.

## 5. Known gaps — to be fixed in change `cs-ui-q1`

Đối chiếu code tại `ace44f4` (code đổi sau đó thì cập nhật số dòng):

| # | Gap | Vị trí | Hướng sửa |
|---|---|---|---|
| 1 | `body { user-select: none }` — tên pod, lỗi, event ngoài `.mono` không copy được | `ui/src/index.css:38` (`.mono` ở `:45`) | Bỏ ở vùng nội dung; giữ ở chrome |
| 2 | Reduced-motion ép `animation/transition-duration: 0.01ms !important` mọi phần tử | `ui/src/index.css:56–62` | Thay bằng phương án giữ đổi màu/opacity, bỏ chuyển động |
| 3 | Thiếu token `k8x-light` (§8 hứa, mới có dark) | `ui/src/index.css` (`@theme`) | Thêm token light (có thể gộp CS-07) |
| 4 | Chưa theme scrollbar, `::selection`, `caret-color`; chưa có `tabular-nums` | `ui/src/index.css` (không có rule) | Thêm rule từ token |

Cũng thuộc `cs-ui-q1`: component SVG thay ✦/🔒 (§4) và type-scale token (hiện chỉ có `body font-size: 13px`, `index.css:36`).

**Trạng thái (2026-11-14):** gap 1–4 + icon SVG được lên kế hoạch trong `openspec/changes/cs-ui-q1-quality-gaps/` (test đỏ trên `ai/oc/cs-ui-q1-quality-gaps`, base `2027e5a`) — chưa implement. Phát hiện thêm: token dark `--color-faint` chỉ 3.19:1 trên `bg` (2.71:1 trên `panel2`) ⇒ nâng lên ≥ 4.5:1 trong cùng change. ✦/🔒 chưa được render ở `2027e5a` ⇒ icon của chúng thêm khi bề mặt đó xuất hiện (CS-10 / AI); thay vào đó cs-ui-q1 thay mọi glyph-icon đang render (⚠ ✕ ● ◌ ◆ ⟳ ⬤ ⓘ ✓ ▸ ⋯ ×, ↑/↓). **Type-scale token** (và căn phải cột số, checklist #8) tách sang follow-up `cs-ui-q2`. Cơ chế theme: `ui-shell.md` §8/§26.

## 6. Audit frame cho UI review trước demo

1. Chạy các mục `[doc]` của checklist trên `ui-ux.md` (qwen doc-reviewer + Claude).
2. Chạy mục `[code/EVD]` trên code + screenshot **cả hai theme**.
3. Pass keyboard-only, zoom 200%, Windows high contrast, axe.
4. Báo cáo theo 5 chiều + P0–P3; tách deterministic vs visual.
5. Không demo khi còn P0/P1.

## 7. Rule học từ maintainer

Rule rút ra từ các lần maintainer sửa/bác UI qua skill `/learn-taste`. Bản tiếng Anh (chuẩn cho agent): mục "Learned taste rules" trong [`docs/agent/ui-quality-checklist.md`](../../agent/ui-quality-checklist.md); cùng nhóm theo §2, cùng số `L<n>`. Chỉ ghi sau khi maintainer duyệt từng mục.

_Chưa có rule._
