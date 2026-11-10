# Design docs & drafts

| File | Nội dung | Trạng thái |
|---|---|---|
| [`k8x-ui-demo.html`](./k8x-ui-demo.html) | **Demo draft v0.3** — mockup interactive 9 màn hình (Overview, Workloads + Inspector, Diff/Editor, AI Assistant, Settings JSON, Topology, CLI bar, Terminal ⇄ UI mapping, **Windows & Panels**). Mở trực tiếp bằng browser, không cần server. Nút **📝 Design notes** giải thích quyết định thiết kế (tiếng Việt) cho từng màn hình; màn **Terminal ⇄ UI**: bấm chip "↗ Open in Workloads"; màn **Windows & Panels**: mô hình tab dock/detach + window per cluster. | **Chờ review** |
| [`windowing-panels.md`](./windowing-panels.md) | Design **tab dock/detach 4 zone** (terminal đẩy sang sidebar), **pop-out floating window**, **window riêng per cluster xem song song**; SessionManager (session sống trong Rust), WindowManager routing, layout persist theo cluster/profile (ADR-010) | **Draft v0.2 — chờ review** |
| [`terminal-ui-mapping.md`](./terminal-ui-mapping.md) | Design feature **K8s CLI trong terminal ⇄ UI**: detection pipeline (OSC 133 + CliParser/intent), linkify tên resource, mirror `-f`/`-w`, sensitive zones, shim opt-in (ADR-009) | **Draft v0.2 — chờ review** |
| `ui-shell.md` | Spec layout/navigation/activities/keybinding/when-clause | Chưa viết — sau khi demo được duyệt |
| `settings-schema.md` | Cây setting v1 + scope + default | Chưa viết (P1) |
| `ipc-contract.md` | Catalog command/event + payload types (specta) | Chưa viết (P0 spike) |
| `agent-tools.md` | Tool catalog v1 (schema, risk, evidence) | Chưa viết (P3) |

## Quy ước

- Design doc mới phải kèm **diagram hoặc mockup** (PRINCIPLES E2) và vào cùng PR với code nếu thay đổi hành vi.
- Demo HTML là **draft để duyệt hướng thiết kế**, không phải spec pixel — sau khi duyệt, các quyết định được chốt vào `ui-shell.md` + Storybook (lúc đó demo trở thành reference visual).
- Feedback review demo: comment theo màn hình + số thứ tự note (ví dụ "AI/3: blast radius nên thêm danh sách pod cụ thể").
