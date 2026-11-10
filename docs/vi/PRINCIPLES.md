# k8x — Nguyên tắc thiết kế & vận hành (Ratified)

> **Trạng thái:** **RATIFIED v1.2.1** · **Ngày:** 2026-11-09 (v1.1: thêm C8 — một action đa bề mặt; v1.2: thêm D10 — dock/detach + window per cluster, ADR-010, theo DECISIONS mục E 🔁; v1.2.1: sửa lỗi thực tế, **không đổi nguyên tắc** — O2 trỏ đúng script, O4 bỏ label không tồn tại, đếm lại số nguyên tắc, C7 thêm tầng cluster profile cho khớp ADR-008, ghi chú evidence-check/duyệt theo DECISIONS #6) · **Owner:** maintainer
> Đây là văn bản **chốt** — mọi thay đổi phải qua PR sửa chính file này + ADR liên quan.
> Nền tảng chi tiết: [`PLAN.md`](./PLAN.md) · [`DEV-WORKFLOW.md`](./DEV-WORKFLOW.md) · [`research/ui-ux.md`](./research/ui-ux.md) · [`research/customization.md`](./research/customization.md)

---

## 0. Bốn cam kết gốc

1. **Evidence-first:** không thiết kế, không feature, không PR nào được coi là "xong" nếu thiếu bằng chứng nhìn thấy được (ảnh/video). *Chữ viết mô tả tính năng chưa phải là tính năng.*
2. **Customizable-by-default:** mọi thứ người dùng nhìn thấy hoặc chạm vào đều phải tuỳ chỉnh được qua **JSON config** (kiểu VS Code) hoặc **plugin cộng đồng**. Nếu một thứ không configurable, đó là bug thiết kế.
3. **Safe-by-default:** an toàn (RBAC, policy, redaction) là mặc định, không phải tuỳ chọn; tuỳ chỉnh không được phá vỡ an toàn.
4. **Spec-first:** code chỉ được viết sau khi có spec + test chấp nhận (fail) + evidence kế hoạch (mockup/diagram).

---

## A. Nguyên tắc thiết kế sản phẩm (Design Principles)

Kế thừa 12 nguyên tắc UX trong [`research/ui-ux.md`](./research/ui-ux.md) §2.5, chốt thành 9 nguyên tắc ràng buộc (D1–D8, D10 trong bảng; D9 — tuỳ chỉnh — ở mục riêng bên dưới):

| # | Nguyên tắc | Ràng buộc enforce được |
|---|---|---|
| **D1** | **Mật độ cao, phân cấp rõ** | Compact là mặc định; hàng 28–32px; mọi bảng có density toggle |
| **D2** | **Keyboard-first** | 100% action có command ID + default keybinding; command palette phủ toàn bộ chức năng |
| **D3** | **Không chỉ mã hoá bằng màu** | Status = màu + icon + chữ; CI có test a11y (axe) cho component status |
| **D4** | **Luôn biết đang ở đâu** | Cluster banner + prod accent hiển thị vĩnh viễn, không tắt được |
| **D5** | **Ma sát tỉ lệ thuận rủi ro** | ReadOnly: 0 click xác nhận · Mutating: confirm · Destructive: gõ tên resource + blast radius + dry-run diff |
| **D6** | **UI = f(RBAC)** | Action không quyền → disabled + tooltip lý do; không bao giờ ẩn âm thầm |
| **D7** | **Lỗi phải actionable** | Message lỗi theo template: *gì hỏng + vì sao + bước tiếp theo*; cấm "Error occurred" |
| **D8** | **Mọi thứ là activity có thể pin** | Logs/exec/editor/diff/graph/AI chat đều là tab/activity khôi phục được sau restart |
| **D10** | **Activity dock/detach được; window riêng per cluster** | Mọi tab (terminal/logs/manifest/diff/AI) chuyển được giữa main/bottom/**right sidebar**/left và pop-out thành window nổi; mỗi cluster mở được một window xem song song (chung 1 Rust core); **session sống trong Rust — đóng window/tab không giết exec/log/port-forward**; mọi window luôn có cluster banner (D4) |

### D9 — Nguyên tắc tuỳ chỉnh (bổ sung theo yêu cầu chốt)

> Nghiên cứu đầy đủ: [`research/customization.md`](./research/customization.md) · Kiến trúc: PLAN ADR-008

**Mô hình 3 tầng, theo đúng triết lý VS Code:**

1. **Tầng 1 — JSON config (không cần code):** người dùng sửa file JSON để đổi *mọi thứ*: `settings.json` (hành vi, mật độ, theme, AI policy), `keybindings.json` (phím tắt), `themes/*.json` (màu/token), `layout.json` (vị trí panel). Schema công khai, có IntelliSense khi sửa trong chính k8x (Monaco + JSON Schema).
2. **Tầng 2 — Khai báo đóng góp (declarative contributions, không cần code):** plugin/theme pack khai báo bằng JSON — view mới, cột mới cho bảng resource, action menu, dashboard, alias, prompt cho AI — theo mô hình `contributes` của VS Code.
3. **Tầng 3 — Code plugin (cộng đồng):** JS/TS UI plugin chạy trong **iframe sandbox** (mô hình Headlamp/VS Code webview) + **WASM plugin** (wasmtime, capability token) cho logic; MCP server ngoài là một dạng plugin "logic" chuẩn hoá.

**Quy tắc đi kèm:**
- **C1.** Mọi UI component phải đọc giá trị từ **design token**, không hard-code màu/size → theme JSON đổi được toàn cục.
- **C2.** Mọi action phải đăng ký qua **command registry** (ID ổn định, không đổi giữa các version) → keybinding JSON và plugin bind được.
- **C3.** Mọi setting mới phải có **JSON Schema entry** (mô tả, default, enum) → tự động có IntelliSense + Settings UI, không viết form tay.
- **C4.** **Không có "pro feature" ẩn:** thứ gì team làm được, user làm được bằng config/plugin.
- **C5.** Plugin **không được** vượt RBAC của user và không được tắt policy engine; capability token cấp lúc cài, hiển thị rõ trong UI.
- **C6.** Config sai không được làm hỏng app: validate theo schema, lỗi → giữ giá trị cũ + thông báo actionable (D7).
- **C7.** Thứ tự ưu tiên config: **mặc định → user JSON → cluster profile → workspace/project (`.k8x/`) → cờ CLI/env → policy quản trị (nếu có)**, lớp sau ghi đè lớp trước; luôn xem được "giá trị này đến từ đâu" (như VS Code Settings UI).
- **C8.** **Một action — một intent, nhiều bề mặt** (ADR-009): mọi action phải tồn tại ít nhất 3 bề mặt — command ID (palette/keybinding), **CLI grammar** (bar `:` trong app + `k8x` headless), deep link `k8x://`; action menu trong UI phải render lệnh CLI tương đương ("Copy as CLI"). Không tạo action chỉ sống ở một bề mặt. Lệnh Mutate qua CLI đi qua đúng policy/approval như UI click và AI agent — CLI không phải cửa sau.

---

## B. Nguyên tắc vận hành quá trình phát triển (Operating Principles)

Chốt từ [`DEV-WORKFLOW.md`](./DEV-WORKFLOW.md):

| # | Nguyên tắc | Cơ chế enforce |
|---|---|---|
| **O1** | **CI là trọng tài**, không phải lời tự báo của agent/người | Bộ gate bắt buộc (§6.2 DEV-WORKFLOW); branch protection |
| **O2** | **Phân vùng rủi ro A/B/C theo path**, enforce bằng máy | `zones.toml` + CODEOWNERS + `scripts/ci/zone-guard.sh` (CI `guard` + pre-push) |
| **O3** | **Spec-first:** spec + test fail trước, code sau | Mỗi task là một OpenSpec change `openspec/changes/<id>/`; PR không link change → reject |
| **O4** | **AI disclosure:** mọi PR ghi rõ tool/model/scope | PR template; branch `ai/*` tự bật Claude review bắt buộc (`ai-review.yml`) |
| **O5** | **Không dữ liệu thật cho agent/dev CI** | Chỉ fixture kind/k3d + secret giả có marker; gitleaks + secret-leak test |
| **O6** | **Không dependency mới nếu không có người duyệt** | `cargo-deny` allowlist; permission `cargo add = deny` |
| **O7** | **Escalation có kỷ luật:** model rẻ fail ×2 → Sonnet → Opus sửa spec | Ghi nhận trong task tracker §8 |
| **O8** | **Evidence-first** (mục C bên dưới) | PR template + reviewer kiểm tay; `evidence-check` job ⏳ (P0 tuần 2) |
| **O9** | **Release có ký + provenance + changelog kèm video** | Environment `release` có người duyệt; SBOM; manifest ed25519 |
| **O10** | **Docs là một phần của feature** — feature không docs = chưa xong | DoD checklist; docs nằm cùng PR |

---

## C. Evidence Policy (bắt buộc, chi tiết)

### C.1 Định nghĩa evidence hợp lệ

| Loại | Accept được | Không accept |
|---|---|---|
| **Ảnh** | PNG/JPG/WebP chụp app thật (không phải slide), có bối cảnh nhìn thấy được (window chrome, dữ liệu fixture) | Ảnh mockup không ghi chú "mockup" |
| **Video** | MP4/WebM/GIF ≤ 90s cho một feature; quay màn hình thao tác thật end-to-end | Video chỉ quay loading |
| **Thiết kế** | Mockup (Figma export) hoặc **prototype chạy được** + ảnh; ADR phải có diagram (mermaid tính là ảnh) | Mô tả chữ thuần |
| **Hiệu năng** | Ảnh/bảng số liệu từ benchmark thật (criterion/Playwright trace) kèm lệnh tái lập | "nhanh hơn trước" |
| **Backend/CLI** | Terminal recording (asciinema/VHS/gif) hoặc ảnh output + log CI xanh | Chỉ log text không bối cảnh |

### C.2 Quy tắc

- **E1 — Feature PR:** bắt buộc ≥1 ảnh (UI) hoặc ≥1 video ≤90s (luồng thao tác) trong PR description. **Không evidence → CI fail (`evidence-check`), không merge.**
- **E2 — Design PR (ADR/mockup):** bắt buộc diagram hoặc mockup; ADR về UI phải kèm ảnh prototype hoặc wireframe.
- **E3 — Bug fix về UI:** bắt buộc ảnh/video **before–after**.
- **E4 — Release:** mỗi feature trong changelog kèm ảnh GIF/video; release có ≥1 video tổng quan 2–3 phút.
- **E5 — AI agent feature:** bắt buộc video quay full vòng đời: prompt → plan → approval → execute → verify (không cắt đoạn approval).
- **E6 — Lưu trữ:** evidence đính kèm GitHub (issue/PR/release assets) — **không commit binary vào git**; ảnh dùng chung cho docs đặt ở `docs/assets/` (giới hạn ≤500KB/ảnh, WebP ưu tiên). Mỗi evidence có ID `EVD-<change-id>-<n>` ghi trong Evidence plan của OpenSpec change để trace.
- **E7 — Chụp tự động trong CI:** Storybook + Playwright chụp ảnh mọi story của component bị sửa, upload làm artifact và **dán link vào PR comment** — reviewer so visual diff (Chromatic) thay vì tin lời mô tả.
- **E8 — Ngôn ngữ evidence:** chú thích ảnh/video bằng tiếng Anh (repo hướng cộng đồng quốc tế); internal note có thể tiếng Việt.
- **E9 — Evidence không thay thế test:** ảnh/video là bằng chứng *hành vi nhìn thấy được*; test tự động vẫn bắt buộc theo DEV-WORKFLOW.

### C.3 Workflow evidence trong một task

```mermaid
flowchart LR
  S[OpenSpec change<br/>mục Evidence plan:<br/>EVD-1 mockup, EVD-2 demo video] --> I[Implement]
  I --> CAP[Chụp evidence<br/>Playwright/Storybook tự động<br/>+ quay tay video nếu E5]
  CAP --> PR[PR: đính kèm ảnh/video<br/>+ link artifact CI]
  PR --> CHK{evidence-check}
  CHK -- thiếu --> I
  CHK -- đủ --> REV[Review: đối chiếu evidence<br/>với acceptance criteria]
  REV --> M[Merge] --> RN[Changelog/Release<br/>tái dùng evidence]
```

### C.4 Công cụ chuẩn

| Nhu cầu | Công cụ |
|---|---|
| Ảnh component tự động | Storybook 9 + Playwright screenshot (CI job) |
| Visual regression | Chromatic (hoặc Playwright `toHaveScreenshot` nếu không dùng cloud) |
| Video thao tác desktop | OBS / QuickTime / `xdg` screen recorder; Linux CI: `tauri-driver` + ffmpeg |
| Video web build (dễ quay nhất) | Playwright `video: 'on'` trên web build của `ui/` |
| Terminal recording | asciinema / VHS → GIF |
| Nén ảnh | `cwebp`/`oxipng`; CI check kích thước `docs/assets` |

---

## D. Definition of Done (bản chốt, gộp toàn bộ)

Một feature chỉ "Done" khi **đủ tất cả**:

1. [ ] OpenSpec change `openspec/changes/<id>/` có acceptance tests pass (`just check` + integration nếu chạm kube).
2. [ ] **Evidence** theo mục C đúng loại, đúng số lượng, ID khớp spec (E1–E5).
3. [ ] **Config surface:** setting mới có JSON Schema + default + xuất hiện trong Settings UI (C3); action mới có command ID + keybinding mặc định (C2); màu/size mới dùng token (C1).
4. [ ] Security: checklist DEV-WORKFLOW §4.2 (Zone A/B: threat model + security tests + 2-layer review).
5. [ ] Docs: user docs (nếu user-facing) + ADR (nếu là quyết định kiến trúc) trong cùng PR (O10).
6. [ ] a11y: axe pass, keyboard-only thao tác được, status không chỉ dựa màu (D3).
7. [ ] Perf: không vi phạm ngân sách trong `research/ui-ux.md` §6; số liệu benchmark nếu là feature nặng.
8. [ ] Không dependency mới chưa duyệt, không `unsafe` mới chưa duyệt, không Zone A bởi model rẻ.

---

## E. Sửa đổi văn bản này

- Mọi thay đổi → PR sửa `docs/vi/PRINCIPLES.md` + ADR giải thích + **evidence nếu đổi D/C** (ví dụ đổi evidence policy phải kèm ảnh quy trình mới).
- Người duyệt: ≥1 maintainer + security owner nếu chạm O2/O5/D5/C5 (hiện là cùng một người — DECISIONS #6).
- Version tăng theo SemVer của chính văn bản (v1.0 → v1.1 khi thêm nguyên tắc không phá vỡ).
