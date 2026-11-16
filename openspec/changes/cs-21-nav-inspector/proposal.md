# CS-21 — Điều hướng theo loại resource (sidebar) + Inspector cho mọi kind

> Phản hồi maintainer sau khi thử bản release Windows (2026-11-16): (1) "điều hướng rất xấu" — chỉ có palette/goto/Alt+←→/breadcrumb/tab strip, không có danh sách loại resource; (2) Pods: Inspector chỉ mở bằng Enter, click/double-click không làm gì; (3) kind khác pods **không có Inspector** (`ResourceTable` luôn hiện `notAvailableHint`, bỏ qua `rowActions` mà App truyền). Base: `ai/cc/p1-integration` (`5f71a87`). Nghiên cứu tham chiếu: `docs/vi/research/freelens-ui.md`.

## Quyết định của maintainer (đã chốt — không còn là câu hỏi)

1. **Tham chiếu layout FreeLens** (chỉ *pattern*, không brand/icon/màu/asset; giữ token + design system k8x, icon SVG theo DECISIONS #36). Sidebar cây: Cluster · Workloads · Config · Network · Storage · Access Control · Custom Resources (chỉ kind mà server có — discovery). Main: tiêu đề kind + số lượng, namespace selector + ô lọc bên phải, bảng bên dưới. Panel chi tiết: header (icon kind + tên + toolbar icon), thân = danh sách hàng `nhãn | giá trị` chia section, Metadata trước, section theo kind, Events cuối. Bottom dock = zone `bottom` đã có (căn chỉnh, không dựng lại).
2. Panel chi tiết **dock ở right zone hiện có** (không overlay): bảng vẫn thấy và dùng được; chiều rộng theo right zone.
3. **Một click** vào hàng mở (hoặc chuyển đích) panel. Bàn phím: ↑↓ chỉ di chuyển lựa chọn; Enter mở; phím chữ hiện có giữ nguyên. (Thay cho đề xuất cũ "click chọn / double-click mở".)
4. Mọi giá trị từ cluster là **text không tin cậy** (không render HTML, không tự link URL, có giới hạn độ dài).
5. Secret: **ẩn giá trị, không có reveal** trong CS-21 (FreeLens hiện base64 theo từng key — ta không làm).
6. **Mỗi slice được duyệt bằng web demo** (browser, fixture mode `isMockMode()`), ngoài design gate → slice **21-0** dựng fixture demo trước.

## Slice (mỗi slice merge độc lập; 1 heavy worker tại một thời điểm)

| Slice | Nội dung | Zone | Implementer | Phụ thuộc |
|---|---|---|---|---|
| **21-0** | Demo fixtures: discovery (core/apps/batch/networking/rbac/storage/cert-manager), bảng Table cho ~22 kind, manifest YAML (Secret mask `<masked>`), events Normal/Warning, 2 namespace; tách `ui/src/lib/mock/*` | C | OpenCode (Qwen) | — |
| **21-1** | Sidebar trái (cây có thể thu gọn, bàn phím ARIA tree, group từ discovery), click → lệnh registry có sẵn, dọn thứ bậc titlebar | C | OpenCode; escalation Sonnet (nối `App.tsx`) | 21-0 |
| **21-2a** | Click/Enter mở panel cho Pods **và** `ResourceTable` (`onRowAction`), `ObjectInspector` generic (header + toolbar + overview từ hàng + manifest YAML read-only, Delete qua `ResourceActions`, `y` = YAML), kind cluster-scoped hoạt động | C | OpenCode; escalation Sonnet | 21-0 (21-1 không bắt buộc) |
| **21-2b** | **Backend** (Zone B): `resource_object_view` (JSON đã mask, mọi `ResourceRef`) + `resource_object_events` (mọi kind, kể cả cluster-scoped) | **B** | Sonnet (Rust) + `security-reviewer` | — (song song được) |
| **21-2c** | Thân panel kiểu FreeLens: Metadata (Created/Name/Namespace/Labels/Annotations/Finalizers/Controlled By→link), section Deployment · Service · ConfigMap · Secret · Node · Pod (tái dùng `InspectorView`/PodSpec) · generic tree (CRD/unknown), Events | C | OpenCode; escalation Sonnet | 21-2a + 21-2b |

Hoãn (follow-up, không trong CS-21): Helm; dashboard metrics của Cluster Overview; section riêng cho kind khác ngoài danh sách trên (StatefulSet, DaemonSet, Job, CronJob, PVC/PV, Ingress, RBAC…); favorites/pin trong sidebar; kéo-thả đổi thứ tự sidebar; reveal Secret; bulk delete; context menu chuột phải; lưu trạng thái mở/đóng qua lần chạy app (CS-07, Zone A).

## Kết quả kiểm tra IPC "kind-generic?" (grep thật)

| Lệnh | Generic? | Hệ quả |
|---|---|---|
| `resource_manifest_view(clusterId, ResourceRef)` | **Có** (mọi GVR, namespace tuỳ chọn, Secret mask `<masked>`, `editable=false`) — nhưng trả **YAML** | 21-2a dùng làm section "Manifest" read-only. UI không có YAML parser (và không được thêm dependency) ⇒ **không** thể rút labels/finalizers/owner/spec từ đó ⇒ cần 21-2b |
| `resource_events(clusterId, namespace, kind, name)` | **Không** — `validate_events_args` ép `kind == "Pod"`, selector cứng `involvedObject.kind=Pod`, namespace bắt buộc DNS-1123 | 21-2b thêm lệnh **mới** `resource_object_events`; `resource_events` giữ nguyên (interface đã đóng băng) |
| `resource_mutation_prepare/execute` | **Có** cho `delete` mọi kind **có namespace** (UI `actionsFor` phản chiếu backend); scale/restart chỉ apps/v1; cluster-scoped ⇒ không có action | Delete trong toolbar panel dùng `ResourceActions` có sẵn; Delete cho kind cluster-scoped **ngoài phạm vi** (cần backend riêng) |
| `resource_describe` (pods) | Chỉ pod | Pod giữ `InspectorView`; kind khác không có "Describe" |
| `listResourceTable` | Có | Hàng bảng làm "overview" snapshot (không IPC mới) |

⇒ **21-0, 21-1, 21-2a thuần UI (Zone C)**; **chỉ 21-2b chạm Rust (Zone B)**, tách riêng và nói rõ. Không Zone A: không đụng `zones.toml`, capabilities, `redact`, registry mới (xem Q-toggle).

## Đã chốt (maintainer, 2026-11-16) — thay cho "câu hỏi mở"

Cả 7 câu hỏi mở đều được duyệt đúng theo khuyến nghị của planner; không còn câu hỏi mở.

1. **Q-toggle — chốt:** thêm `workbench.toggleSideBar` (`Ctrl+B`, `agentAllowed: true`) làm registry ID thứ **28**; planner commit `[red]` ở kickoff 21-1 kèm supersede số đếm 27 → 28.
2. **Q-persist — chốt:** trạng thái mở/đóng group + sidebar thu gọn chỉ **trong bộ nhớ** ở CS-21; lưu qua lần chạy app làm sau (cần đổi settings = Zone A, thuộc CS-07).
3. **Q-ns — chốt:** click item sidebar dùng namespace hiện tại của window (giữ `"*"`); kind cluster-scoped bỏ qua namespace.
4. **Q-rbac — chốt:** group "Custom Resources" luôn hiện; khi RBAC từ chối thì hiện trạng thái "no permission" thay vì biến mất.
5. **Q-retarget — chốt (lựa chọn thiết kế):** ↑↓ đổi đích panel đang mở, debounce 150 ms, panel remount khi đổi đối tượng; cần prop `onSelectionChange` ở kickoff 21-2a.
6. **Q-titlebar — chốt:** dọn titlebar chỉ là **thứ bậc thị giác** (khoảng cách/typography/phân tách); không đổi DOM, test id hay hành vi.
7. **Q-events-cluster — chốt:** Events của kind cluster-scoped tra theo `involvedObject.kind` + `name` ở mọi namespace, cap 200 sự kiện, `truncated` khi vượt.
8. **Q-delete-cs — chốt:** Delete cho kind cluster-scoped **hoãn** sang follow-up Zone B riêng (CS-21 không có Delete cho Node/PV/…).

Tài liệu thiết kế: `feature.md`, `ui-ux.md`, `mockup/index.html` (mockup tĩnh cho maintainer duyệt).

## Design inputs cho designer (gate DECISIONS #28)

`docs/vi/research/freelens-ui.md` (pattern, tag [MEM] = chưa xác nhận, không viết thành sự thật); `docs/vi/design/ui-shell.md`, `ui-quality.md`; `docs/vi/DECISIONS.md` #34 #36; design.md của change này. Tránh các lỗi FreeLens đã ghi: cột rộng cố định, cột số không sort được, sidebar CR rỗng khi bị RBAC chặn, kéo-thả sắp xếp sidebar.

## Impact

- Test cũ: không supersede ở lát này (mọi test cũ xanh không sửa); chỉ thêm prop tuỳ chọn `openOnClick` (PodsTable) và `onRowAction` (ResourceTable), mặc định hành vi cũ.
- Dependency mới: không. Evidence: web demo mỗi slice (DECISIONS #32 miễn EVD GUI thủ công đến demo đầu).
