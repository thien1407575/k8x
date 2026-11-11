# Design docs & drafts

| File | Nội dung | Trạng thái |
|---|---|---|
| [`k8x-ui-demo.html`](./k8x-ui-demo.html) | **Demo draft v0.3** — mockup interactive 9 màn hình (Overview, Workloads + Inspector, Diff/Editor, AI Assistant, Settings JSON, Topology, CLI bar, Terminal ⇄ UI mapping, **Windows & Panels**). Mở trực tiếp bằng browser, không cần server. Nút **📝 Design notes** giải thích quyết định thiết kế (tiếng Việt) cho từng màn hình; màn **Terminal ⇄ UI**: bấm chip "↗ Open in Workloads"; màn **Windows & Panels**: mô hình tab dock/detach + window per cluster. | **Chờ review** |
| [`windowing-panels.md`](./windowing-panels.md) | Design **tab dock/detach 4 zone** (terminal đẩy sang sidebar), **pop-out floating window**, **window riêng per cluster xem song song**; SessionManager (session sống trong Rust), WindowManager routing, layout persist theo cluster/profile (ADR-010) | **Draft v0.2 — chờ review** |
| [`terminal-ui-mapping.md`](./terminal-ui-mapping.md) | Design feature **K8s CLI trong terminal ⇄ UI**: detection pipeline (OSC 133 + CliParser/intent), linkify tên resource, mirror `-f`/`-w`, sensitive zones, shim opt-in (ADR-009) | **Draft v0.2 — chờ review** |
| [`ui-shell.md`](./ui-shell.md) | **Doc nền dùng chung cho mọi change UI từ CS-05** — layout shell (activity bar/sidebar, main, bottom panel, right sidebar, statusbar, breadcrumb sửa được), cluster banner + state machine kết nối (D4), danh sách activities/views P0–P3 theo CS (logs = **CS-15**, palette/search/go-to = **CS-16**, discovery + bảng generic = **CS-13a**, metrics-server = **CS-17**), activity model pin **`clusterId` + `namespace`** (UXR-1, DECISIONS #29), command registry + default keybinding + when-clause (phím 1 chữ trên dòng, `/` filter ngôn ngữ kubectl, `?`, ctx/ns), theme light/dark, **ma trận trạng thái bắt buộc** (first-run/loading/empty/error theo `IpcError.kind`/forbidden/read-only/stale/metrics-unavailable/feature-off), quy ước render untrusted (resource pod rõ nguồn — UXR-30/DECISIONS #30), a11y, **bảng truy vết UXR → §** (§12) | **Draft v0.2 — chờ Claude re-review** (đã hấp thụ UX-R1 §5.1+§7: UXR P0 1–5/10/14/15/17 + giữ chỗ P1 9/11/12/19/20/22/25; và §2.1 maintainer bổ sung: UXR-26..30 P0 + DECISIONS #30) |
| `settings-schema.md` | Cây setting v1 + scope + default | Chưa viết (P1) |
| [`ipc-contract.md`](./ipc-contract.md) | **Doc nền dùng chung** — catalog IPC command/event Rust (`k8x-app`) ↔ UI: 3 namespace đặt tên (IPC snake_case / command ID camelCase / event không dấu `.`), payload types (specta), `IpcError` taxonomy, streaming watch/logs + lifecycle subscribe/unsubscribe + Channel credit, versioning additive, quy tắc bảo mật (không secret, size limit). Đánh dấu ✅ ĐÃ CÓ / 🧊 FROZEN CS-05 / 🔜 DỰ KIẾN CS-06..CS-13 | **v1.0 — APPROVED** (Claude 2026-11-11) |
| `agent-tools.md` | Tool catalog v1 (schema, risk, evidence) | Chưa viết (P3) |

## Quy ước

- Design doc mới phải kèm **diagram hoặc mockup** (PRINCIPLES E2) và vào cùng PR với code nếu thay đổi hành vi.
- Demo HTML là **draft để duyệt hướng thiết kế**, không phải spec pixel — sau khi duyệt, các quyết định được chốt vào `ui-shell.md` + Storybook (lúc đó demo trở thành reference visual).
- Feedback review demo: comment theo màn hình + số thứ tự note (ví dụ "AI/3: blast radius nên thêm danh sách pod cụ thể").
