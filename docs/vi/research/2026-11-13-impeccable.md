# Research: pbakaus/impeccable — có nên áp dụng cho UI k8x?

Ngày: 2026-11-13 · Người làm: Claude (subagent research, read-only) · Nguồn đọc của k8x: worktree `k8x-wt/cs-06b2b` @ `ace44f4`
Phiên bản impeccable tham chiếu: nhánh `main` tại commit merge PR #1426 (release skill + CLI **4.9.0**, engine 0.1.23, 2026-11-13). Trang Releases trống, nên trích commit thay cho tag.

## Tóm tắt

- Impeccable là một **skill/command pack về thiết kế frontend cho coding agent**. Nó gồm 24 command (audit, polish, harden…), các file reference (craft-floor, operate, audit…) và một detector "AI slop" có 62 rule. License Apache-2.0, repo rất hoạt động.
- Đây **không phải thư viện runtime**. Tuy vậy, cách cài chính thức (`npx impeccable install`, hooks, binary engine) kéo theo **network call, telemetry, hook và chế độ live chạy `claude`/`codex` với approval tắt**. Điều này xung đột với rule "no new dependency" và với mô hình approval của k8x.
- Phần có giá trị thật cho k8x là **nội dung hướng dẫn**: mode *Operate* (app UI/dashboard), checklist *harden* (chuỗi dài, empty/error, keyboard), *audit* (5 chiều, P0–P3) và một phần *craft-floor*.
- Khuyến nghị **(b)**: diễn giải (paraphrase) chọn lọc thành doc k8x trong `docs/vi/design/`, rồi gắn checklist ≤ 15 mục vào prompt doc-reviewer (qwen) và bước design review của Claude. **Không** cài, **không** vendor skill ở bước đầu.
- Đối chiếu còn lộ ra 4 gap cụ thể trong code k8x: `user-select: none` toàn body, reduced-motion kiểu "0.01ms blanket", chưa có token cho light theme, và scrollbar/selection/caret chưa được theme hoá.

## Impeccable là gì

**Bản chất.** README mô tả đây là "design vocabulary for your coding agent". Nó gồm ba phần:
- Một **skill** (`skill/SKILL.src.md`) cùng khoảng 41 file `skill/reference/*.md`. Skill route tới 24 command chia theo nhóm:
  - Build: `shape`, `init`, `document`, `extract`
  - Evaluate: `critique`, `audit`
  - Refine: `polish`, `bolder`, `quieter`, `distill`, `harden`, `onboard`
  - Enhance: `animate`, `colorize`, `typeset`, `layout`, `delight`, `overdrive`
  - Fix: `clarify`, `adapt`, `optimize`
  - Iterate: `live`, `generate`
- Hai file ngữ cảnh dự án: `PRODUCT.md` và `DESIGN.md` (sinh bởi `init` / `document`).
- Một **detector** deterministic gồm 62 rule, không dùng LLM, gọi bằng `npx impeccable detect`. Nó quét thư mục hoặc URL và xuất annotation GitHub Actions; exit code 2 nghĩa là có finding.

**Agent hỗ trợ.** Claude Code, Cursor, Codex CLI, GitHub Copilot, Gemini CLI, **OpenCode**, Kiro, Trae, Devin và khoảng 10 agent khác. Repo có thư mục skill riêng cho từng tool (`.claude/`, `.cursor/`, `.agents/skills/`, `.gemini/`…).

**Cách cài.**
1. `npx impeccable install`, sau đó `/impeccable init`.
2. Plugin marketplace của Claude Code, extension VS Code Copilot.
3. Git submodule kết hợp `impeccable link`.
4. **Copy tay thư mục skill.** Cách này không cần Node, nhưng mất hook và subagent.
5. Chrome extension để overlay finding lên trang đang chạy.

**Dependencies và supply-chain** (theo README và SKILL):
- Toolchain: Bun, Rust (`crates/`, `Cargo.toml`) và Node/npx.
- **Engine binary tải một lần** về `~/.impeccable/bin/`.
- SKILL chạy `npx impeccable context|pin|hooks|doctor` qua Bash ngay ở đầu mỗi phiên.
- **Network:** khi bắt đầu design mới, skill tải "visual directions" từ catalog `impeccable.style`. Opt-out **không chặn** request này; opt-out chỉ dừng việc ghi lại (ẩn danh) hướng nào được hiện và được chọn.
- **Telemetry:** tắt bằng `npx impeccable telemetry off`, `DO_NOT_TRACK=1` hoặc `"telemetry": false`.
- **Live mode:** nút "Apply" có thể chạy CLI `codex`/`claude` với **approvals và sandbox bị tắt**. Chính README cảnh báo cần xem kỹ trước khi dùng trên repo lạ.
- **Hooks đã cài vẫn chạy kể cả khi lệnh của model bị deny.**

**License.** Apache-2.0, trùng license của k8x (DECISIONS #2). `NOTICE.md` cho biết `reference/ios.md` và `reference/android.md` được rút từ `ehmo/platform-design-skills` (MIT). k8x không cần hai file đó.

**Mức hoạt động.** Khoảng 109k stars, 6.5k forks, khoảng 2.9k commit. Repo có nhiều commit mỗi ngày (ví dụ 10 commit trong 12–13/11/2026), nên nội dung thay đổi nhanh. Đó là lý do phải **pin theo commit**, không link `main` trôi nổi.

**Nội dung cốt lõi liên quan k8x** (diễn giải):
- **Modes.** Skill chia bề mặt UI thành Persuade, Operate, Read và Experience. Với bề mặt **Operate** (app UI, dashboard, settings, data table) nó đòi "precision and restraint".
- **`operate.md`**:
  - Typography: một họ sans duy nhất, **fixed rem scale** (không fluid), tỉ lệ bước **khoảng 1.125–1.2**. Bảng được phép dài hơn 120 ký tự.
  - Color: palette restrained. **Accent chỉ dành cho primary action, selection và state**. Có một bộ state color đầy đủ (hover/focus/active/disabled/selected/loading/error/warning/success/info). Thêm **neutral thứ hai** cho sidebar/toolbar/panel.
  - Components: mọi component tương tác cần đủ state default/hover/focus/active/disabled/loading/error. Dùng **skeleton thay spinner**. Empty state phải dạy cách dùng. Dùng **một bộ affordance thống nhất** ("nếu nút save trông khác ở hai chỗ thì một chỗ sai").
  - Overlay trong container có `overflow` sẽ bị clip, nên dùng `<dialog>`, popover, `position: fixed` hoặc portal.
  - Motion: **150–250ms, chỉ để báo state**, không có chuỗi animation lúc load trang.
  - Tránh: motion trang trí, component thiếu nhất quán, control chuẩn bị chế lại (custom scrollbar, modal lạ), màu đậm ở state inactive, và **dùng modal làm lựa chọn đầu tiên**.
- **`harden.md`**:
  - Overflow: ellipsis, line-clamp, `overflow-wrap`, `min-width: 0` cho flex/grid item, giữ được ở **zoom 200%**.
  - Chuỗi dài: thử 100+ ký tự, chuỗi không có khoảng trắng (URL/ID), số lớn.
  - i18n: chừa 30–40% chỗ cho text dài ra, định dạng qua `Intl`, plural rules.
  - Error theo status code. Lỗi của một component không được chặn cả UI. Phân biệt no-view, no-edit và read-only.
  - Danh sách lớn: virtualize, thử với 1000+ item. Dọn listener/subscription khi unmount.
  - Keyboard: mọi chức năng đều tới được bằng phím, modal quản lý focus, dùng live region, kiểm tra Windows high contrast, chạy axe.
- **`audit.md`**:
  - 5 chiều (A11y, Performance, Theming, Responsive, Implementation Integrity), mỗi chiều chấm 0–4, tổng /20. Severity từ **P0** (chặn task) đến **P3** (polish).
  - Chiều A11y flag **reduced-motion kiểu "blanket near-zero duration" làm mất feedback trạng thái**.
  - Chiều Theming kiểm tra hard-coded color và token khi đổi theme.
  - Ghi chú cho Tauri: trên macOS/Linux không có DevTools connection, nên detector chỉ quét được source.
- **`craft-floor.md`**:
  - Contrast tối thiểu 4.5:1 / 3:1.
  - **Theme hoá các bề mặt mặc định của browser** (selection, caret, scrollbar, focus ring, tabular numerals).
  - Copy dùng từ vựng của sản phẩm, nút gọi tên hành động, error nêu vấn đề và cách sửa.
  - Danh sách cấm: nested card, gradient text, glass/blur trang trí, border-left màu dày hơn 1px, monospace dùng làm "costume", emoji/unicode thay icon set…
  - File này cũng đòi "một motion moment có chủ đích" và khuyên "commit to bold". Đây là phần hướng tới trang marketing.

## Đối chiếu với k8x

| Chủ đề | k8x hiện tại | Impeccable | Nhận xét |
|---|---|---|---|
| Token màu | C1: chỉ dùng token; ESLint cấm hex; `@theme` trong `ui/src/index.css` (chỉ k8x-dark) | Audit/Theming: không hard-code, token đúng khi đổi theme | **Khớp.** Nhưng `ui-shell.md` §8 hứa `k8x-light` mà `index.css` mới có token dark, nên chưa kiểm được "đúng khi đổi theme". |
| Density | compact mặc định + toggle (DECISIONS #9); row khoảng 32px | Operate: density là đúng khi user cần; fixed rem, scale 1.125–1.2 | Khớp. k8x chưa chốt **type scale** (hiện chỉ có `body font-size: 13px`, `index.css:36`). |
| Ma trận state | `ui-shell.md` §7 (loading skeleton, empty D7, error theo IpcError, forbidden D6, stale…) | Operate/harden: đủ state, skeleton, empty dạy cách dùng | k8x **đã chặt hơn** ở phần state. Impeccable bổ sung **state theo component** (hover/focus/active/disabled) và thử chuỗi dài. |
| Untrusted text | §9: chỉ render text, không `dangerouslySetInnerHTML`, strip ANSI/bidi, mask secret | harden: coi user content là data, thử chuỗi dài và nhiều hệ chữ | k8x mạnh hơn về bảo mật. Impeccable thêm góc **layout** (chuỗi không ngắt, `min-width: 0`). |
| A11y | §10: Base UI, roving tabindex, focus ring là token, axe trong CI, WCAG 2.2 AA, không chỉ dùng màu cho status | audit A11y + harden keyboard | Khớp. Bổ sung: **zoom 200%**, Windows high contrast, live region. |
| Reduced motion | `index.css:56–62` ép `animation/transition-duration: 0.01ms !important` cho mọi phần tử | audit flag đúng mẫu này vì làm mất feedback trạng thái | **Gap.** Nên chuyển sang thay thế có chủ đích (giữ đổi màu/opacity, bỏ chuyển động). |
| Chọn/copy text | `index.css:38` đặt `user-select: none` cho body; chỉ `.mono` mới được `user-select: text` (`index.css:45`) | craft-floor: theme selection; harden: text là data | **Gap UX.** Tên pod, message lỗi và event ngoài `.mono` không copy được. Với ops IDE đây là lỗi thật. |
| Bề mặt mặc định của browser | Không có rule nào cho scrollbar, `::selection` hay `caret-color` (grep `ui/src`) | craft-floor: theme selection, caret, scrollbar, focus ring, tabular nums | **Gap.** Scrollbar mặc định của WebView2 lộ rõ ở dark mode. |
| Design gate | DECISIONS #28: qwen viết `feature.md`/`ui-ux.md`, doc-reviewer (qwen, read-only) soát, Claude duyệt `design-review.md` | Skill tự thiết kế và sửa code (live/polish) | Mô hình khác nhau: impeccable cho agent **tự sửa**, còn k8x **tách designer / reviewer / implementer**. Chỉ nên lấy phần **tiêu chí**. |
| Tooling | Không dependency mới (`00-rules.md` §Dependencies); `.claude/*`, `.opencode/*`, `docs/agent/*` là Zone A | npx + Bun/Node/Rust + binary + hooks + network | **Xung đột** nếu cài hoặc vendor nguyên bản. |

**Cắm vào workflow** (hiện trạng):
- `run-designer.sh`: prompt tiếng Việt, chỉ cho sửa `feature.md`/`ui-ux.md`, bám `ui-shell.md` và `ipc-contract.md`. Chèn được một dòng "đọc `docs/vi/design/ui-quality.md`".
- `run-doc-review.sh` mode `design`: checklist 5 mục bằng tiếng Anh, output `FINDINGS` / `VERDICT`. Thêm được mục 6 "UI quality checklist" trỏ tới file checklist.
- **Lưu ý:** doc-reviewer chỉ đọc **doc**, không thấy UI render. Vì vậy mỗi mục checklist phải gắn tag **[doc]** (kiểm được từ `ui-ux.md`) hoặc **[code/EVD]** (Claude code review hoặc evidence). Nếu không, reviewer sẽ đánh PASS cho những mục nó không có cách kiểm.
- Template `docs/agent/templates/ui-ux.md`: §4 States, §6 Accessibility và §7 Untrusted là nơi tự nhiên để thêm dòng nhắc. File nằm trong `docs/agent/*` (Zone A), nên chỉ Claude được sửa.
- Hai script trên nằm ở `k8x-wt/`, **ngoài repo**, nên zone-guard không quản. Maintainer hoặc Claude sửa trực tiếp.
- OpenCode implementer chỉ cần `ui-ux.md` đã duyệt. Không cần đưa skill impeccable vào implementer, vì việc đó dễ gây "tự polish" ngoài phạm vi `tasks.md`.

## Phần nên áp dụng / không nên

**Nên áp dụng** (diễn giải, viết lại theo ngữ cảnh k8x):
1. Nguyên tắc **Operate**:
   - accent chỉ dành cho selection, primary action và state;
   - neutral thứ hai cho chrome (activity bar/sidebar/panel);
   - một bộ affordance thống nhất;
   - modal là lựa chọn cuối (ưu tiên inline/Inspector/palette);
   - overlay dùng portal/popover để không bị clip.
2. **Type scale cố định** bằng rem, tỉ lệ khoảng 1.125–1.2 cho compact, đưa vào token. Không dùng fluid type.
3. **Motion** 150–250ms, chỉ để báo state. Reduced-motion có phương án thay thế giữ đổi trạng thái thay cho kiểu 0.01ms blanket.
4. **Checklist harden** cho bảng và Inspector:
   - chuỗi dài hoặc không ngắt (UID, image ref có digest, label value 63+ ký tự, annotation dài);
   - `min-width: 0` cho flex child;
   - zoom 200%;
   - 1000+ row (đã có virtualize);
   - số lớn và đơn vị qua `Intl`.
5. **Theme hoá bề mặt mặc định**: scrollbar, `::selection`, caret, focus ring, `font-variant-numeric: tabular-nums` cho cột số/age/restarts.
6. **Text cluster chọn/copy được**: bỏ `user-select: none` trên vùng nội dung, chỉ giữ ở chrome.
7. **Khung báo cáo audit**: 5 chiều, severity P0–P3, tách "deterministic finding" khỏi "visual judgment". Có thể dùng cho `design-review.md` hoặc review UI trước demo.
8. Copy: nút gọi tên hành động, error theo template *what broke + why + next step* (đã có trong C/i18n, chỉ cần tham chiếu chéo).

**Không nên áp dụng** (xung đột với IDE dày đặc, keyboard-first):
- craft-floor đòi "một authored motion moment" và khuyên "commit to bold". Đó là triết lý cho trang Persuade/Experience.
- Card radius 12–16px, chiến lược shadow, các rule về hero metric, eyebrow label và numbered section. Không liên quan, hoặc khuyến khích whitespace lớn.
- Khái niệm "world/seeded world" trong `mode-operate.md` (mượn texture và màu từ "world" của sản phẩm). Không hợp với một IDE trung tính.
- `harden.md` "401 → redirect to login". k8x không có login (§7 `first-run`: không account gating), nên ánh xạ theo `IpcError.kind` (`auth`/`k8s` 401/403 → `forbidden`).
- Touch target 44px. Desktop dùng mức tối thiểu 24×24 của WCAG 2.2 SC 2.5.8, khớp row khoảng 32px.
- i18n tiếng Ả Rập/RTL. Ngoài phạm vi (k8x là EN + VI).
- Cấm emoji/unicode thay icon. **Mâu thuẫn mở**: `ui-shell.md` đang dùng ✦ ("Ask AI ✦") và 🔒 (overlay gutter terminal). Ghi vào open questions, không tự chốt ở đây.
- Rule "monospace là costume": phải giới hạn phạm vi. Ở k8x, mono là hợp lệ cho tên resource, UID, image, YAML, log và số liệu.
- Mọi phần tooling: `npx impeccable install`, hooks, live mode (Apply chạy agent với approval tắt), `generate`, catalog `impeccable.style`, PRODUCT.md/DESIGN.md riêng (k8x đã có `ui-shell.md` + DECISIONS làm nguồn duy nhất).

## Lựa chọn + chi phí/rủi ro

| Lựa chọn | Chi phí | Rủi ro | Đánh giá |
|---|---|---|---|
| (a) Không làm gì | 0 | Bỏ lỡ checklist harden/operate tốt. Các gap (copy text, reduced-motion, scrollbar) có thể tồn tại tới demo. | Không khuyến nghị |
| **(b) Diễn giải nguyên tắc chọn lọc vào `docs/vi/design/` + prompt designer/reviewer** | Khoảng 1–2 giờ Claude: một doc khoảng 150 dòng, 2 script ngoài repo, 1 dòng trong template (Zone A) | Thấp. Không dependency, không network. Viết lại bằng lời k8x nên không chép nguyên văn (không phát sinh NOTICE), chỉ ghi nguồn. Rủi ro còn lại là checklist dài làm qwen chậm hoặc bị content filter, nên giữ ngắn. | **Chọn** |
| (c) Vendor skill/reference vào `.claude/skills/` và `.opencode/skills/` (Zone A, chỉ Claude) | Khoảng 2–4 giờ cộng bảo trì đồng bộ với upstream (rất nhiều commit mỗi ngày) | Trung bình–cao. `SKILL.src.md` gọi `npx impeccable context` và tải binary, nên khi copy hoặc nó hỏng hoặc nó gọi mạng. Nếu chỉ vendor `reference/*.md` thì được, nhưng phải kèm LICENSE + NOTICE (Apache-2.0 §4). Khoảng 40 file phần lớn không liên quan (marketing, native). Agent có thể "tự polish" ngoài `tasks.md`. | Để sau, chỉ khi (b) chứng minh thiếu |
| (d) Thêm làm dependency (npx/plugin/hooks, hoặc `impeccable detect` trong CI) | Cần một dòng DECISIONS mới, cập nhật cargo-deny/pnpm, toolchain Bun/Node/Rust và binary | Cao. Telemetry và catalog fetch không tắt hết được. Hooks chạy cả khi lệnh bị deny. Live Apply tắt approval/sandbox, trái mô hình approval của k8x. Vi phạm `00-rules.md` "MUST NOT add any dependency". Detector trên Tauri macOS/Linux chỉ quét được source. | Không khuyến nghị. `detect` trong CI có thể xét riêng sau demo bằng một DECISIONS row |

## Khuyến nghị + bước tiếp theo

**Chọn (b).** Lấy nội dung, bỏ tooling. Impeccable là nguồn tham khảo được ghi nguồn và pin commit, không phải dependency.

Các bước (theo thứ tự, kèm owner và zone):
1. **Claude, không phải Zone A:** tạo `docs/vi/design/ui-quality.md` (tiếng Việt, thuật ngữ tiếng Anh) gồm:
   - phần "Nên áp dụng" ở trên, viết lại theo k8x;
   - bảng "Không áp dụng";
   - ghi nguồn impeccable kèm commit/4.9.0.

   Thêm dòng vào bảng `docs/vi/design/README.md`. Nếu đây là quyết định mới thì thêm một DECISIONS row ("UI quality guideline: tham khảo impeccable, không dependency"). Vì `docs/vi/` đổi, phải cập nhật `docs/agent/` tương ứng trong cùng PR (theo CLAUDE.md).
2. **Claude, Zone A** (`docs/agent/*`):
   - thêm `docs/agent/ui-quality-checklist.md` (tiếng Anh, chính là checklist bên dưới);
   - trong `docs/agent/templates/ui-ux.md`, thêm một dòng ở §4/§6 "Run `docs/agent/ui-quality-checklist.md` [doc] items".

   Chạy `security-reviewer` theo quy định Zone A, dù rủi ro thấp vì chỉ là doc.
3. **Maintainer/Claude, ngoài repo:**
   - `run-designer.sh`: thêm `docs/vi/design/ui-quality.md` vào "Nguồn bắt buộc đọc" khi `UI=yes`;
   - `run-doc-review.sh` mode `design`: thêm mục 6 "Apply the [doc] items of `docs/agent/ui-quality-checklist.md`; report each failing item as MAJOR/MINOR". Chỉ trỏ tới file, không dán nguyên checklist vào prompt.
4. **Claude design review:** trong `design-review.md` thêm phần "UI quality" (các mục [doc]). Trong code review hoặc EVD trước demo (DECISIONS #32), kiểm các mục [code/EVD] theo khung audit P0–P3.
5. **Change UI nhỏ để sửa gap** (qua task-planner → OpenSpec, implementer OpenCode, chạm `ui/src/index.css`):
   - bỏ `user-select: none` khỏi vùng nội dung;
   - viết lại reduced-motion;
   - theme scrollbar/selection/caret/tabular-nums;
   - thêm token `k8x-light` (có thể gộp vào CS-07 theme engine).

   Đưa thêm "✦/🔒 vs icon set" vào open questions của `ui-shell.md`.
6. **Không** cài `npx impeccable`, plugin, hooks hay live mode trên máy dev hoặc repo k8x. Nếu sau demo muốn chạy detector thì mở DECISIONS row riêng (dev-only, `DO_NOT_TRACK=1`, chạy trong sandbox, không chạy trên repo).

## Checklist đề xuất

Đề xuất nội dung `docs/agent/ui-quality-checklist.md` (tiếng Anh, vì `docs/agent/` và prompt reviewer viết tiếng Anh). Ý nghĩa tag:
- **[doc]**: doc-reviewer (qwen) và Claude design review kiểm từ `ui-ux.md`.
- **[code/EVD]**: Claude kiểm khi code review hoặc qua evidence/screenshot.

Các mục chỉ thêm phần **delta** so với rule đã có (C1, D3, D6, D7, §7, §9). Rule cũ chỉ được trích để tham chiếu.

1. **[doc]** Long and unbroken strings: the doc states truncation (ellipsis, full value in tooltip/Inspector, copy action) for 100+ char names, UIDs, image refs with digest, and long label/annotation values. No column or panel may grow without bound.
2. **[doc]** Accent color is used only for primary action, current selection, focus and state. It is never decorative. Inactive items use neutral tokens.
3. **[doc]** Reuses existing shell affordances (Inspector, palette, `:` bar, context menu) and existing component patterns. A new button/chip/badge style must be justified.
4. **[doc]** Modal is a last resort. Prefer inline, Inspector or palette. Every dialog/popover names its focus target on open and close and renders via portal/popover so it is not clipped.
5. **[doc]** Every interactive component lists default/hover/focus-visible/active/disabled states. Disabled controls give a reason (D6).
6. **[doc]** Loading skeleton matches the final content shape (rows/columns), with no centered spinner over content (extends §7). Empty states name the next action (D7).
7. **[doc]** Motion: only for state change, 150–250 ms, no load-in choreography. The reduced-motion behavior is stated and keeps the state change visible (no blanket zero-duration).
8. **[doc]** Typography uses the token type scale only (fixed rem, ratio ≈1.125–1.2). Monospace only for names, IDs, YAML, logs and numbers. Numeric columns (age, restarts, CPU/mem) use tabular numerals and right alignment.
9. **[doc]** Cluster-sourced text (names, messages, events, labels) is selectable and copyable. `user-select: none` only on chrome.
10. **[doc]** Copy: buttons name the action ("Delete pod", not "OK"). Error text follows *what broke + why + next step* and maps to an `IpcError.kind`. No login/redirect patterns.
11. **[code/EVD]** Contrast ≥ 4.5:1 (text) and ≥ 3:1 (UI parts, focus ring) in **both** k8x-dark and k8x-light. Evidence screenshots for both themes.
12. **[code/EVD]** Layout holds at 200% zoom and at the minimum window size. Flex/grid children that hold text set `min-width: 0`. No horizontal page scroll outside tables.
13. **[code/EVD]** Browser-default surfaces are themed from tokens: scrollbars, `::selection`, caret, focus ring. Nothing renders in default WebView styling in dark mode.
14. **[code/EVD]** Keyboard-only pass covers every action. Status changes that matter (connect, error, stale) are announced via a live region. Windows high-contrast mode keeps status readable (color + icon + text, D3).
15. **[code/EVD]** Review findings are reported with severity P0 (blocks task) / P1 (WCAG AA or major) / P2 (minor) / P3 (polish). Deterministic findings (lint, axe, tests) are kept separate from visual judgment.

## Nguồn (URLs)

Ghi chú: nội dung impeccable được đọc qua WebFetch, nên các trích dẫn ở trên là **diễn giải tại thời điểm fetch** (2026-11-13), không phải nguyên văn. Con số stars/forks cũng lấy từ trang repo tại thời điểm đó.

- https://github.com/pbakaus/impeccable (README, cấu trúc, stars, cách cài, network/telemetry, live mode, hooks)
- https://github.com/pbakaus/impeccable/commits/main (commit gần nhất: merge PR #1426, release 4.9.0, 2026-11-12/13)
- https://raw.githubusercontent.com/pbakaus/impeccable/main/skill/SKILL.src.md
- https://github.com/pbakaus/impeccable/tree/main/skill/reference
- https://raw.githubusercontent.com/pbakaus/impeccable/main/skill/reference/operate.md
- https://raw.githubusercontent.com/pbakaus/impeccable/main/skill/reference/mode-operate.md
- https://raw.githubusercontent.com/pbakaus/impeccable/main/skill/reference/craft-floor.md
- https://raw.githubusercontent.com/pbakaus/impeccable/main/skill/reference/audit.md
- https://raw.githubusercontent.com/pbakaus/impeccable/main/skill/reference/harden.md
- https://raw.githubusercontent.com/pbakaus/impeccable/main/NOTICE.md (Apache-2.0; ios/android reference là MIT từ ehmo/platform-design-skills)
- k8x (local, read-only):
  - `docs/vi/design/ui-shell.md` §7–§10
  - `docs/agent/02-conventions.md`
  - `docs/agent/00-rules.md`
  - `docs/vi/DECISIONS.md` #8, #9, #28, #32
  - `ui/package.json`, `ui/src/index.css`
  - `docs/agent/templates/ui-ux.md`
  - `zones.toml`
  - `k8x-wt/run-designer.sh`, `k8x-wt/run-doc-review.sh`
