# Phase 4 — Visual critique toàn bộ màn hình, inspector theo từng kind & tương tác

> **Ngày:** 2026-11-26 · **Reviewer:** Claude (architect/reviewer) · **Branch:** `ai/cc/p1-integration` (HEAD `51c6f0a`)
> **Phương pháp:** `/visual-critique:critique-screen` (7 chiều: Hierarchy, Brand, Composition, Typography, Colour, Affordance, Density) chạy trên **bản demo** (`VITE_K8X_DEMO=1`, `vite preview`, 1440×900, light + dark), có đối chiếu code (`ui/src/components/inspector/*`, `ui/src/lib/inspect/objectSections.ts`, `ui/src/lib/mock/demo*.ts`).
> **Giới hạn:** chạy ở browser mock, nên mọi mutation (delete/scale/restart), port-forward và terminal chỉ đi tới lỗi "needs the k8x desktop app". Luồng thành công **chưa được kiểm tra** (xem §7).
> **Ưu tiên:** P1 = làm gãy usability/a11y hoặc hiển thị sai/thiếu dữ liệu quan trọng · P2 = trải nghiệm kém/không nhất quán · P3 = polish.
> **Lưu ý:** lần review đầu chạy trên bản mock không có data (maintainer đã chỉ ra), nên lần này review lại toàn bộ trên bản demo.

---

## 1. Ma trận inspector theo kind (22 kind demo)

Inspector có **3 tầng**:

- **(D) Dedicated**: component riêng.
  - Pod dùng `InspectorView`.
  - Service, ConfigMap và Secret có section riêng trong `ObjectBody`.
- **(K) Generic + kind block**: `kindSections()` trong `ui/src/lib/inspect/objectSections.ts`, gồm Deployment và Node.
- **(G) Generic thuần**: Overview chép lại các ô của hàng trong bảng, cộng Events, Metadata, cây SPEC/STATUS (`genericSections`) và Raw JSON.

Cây generic **chỉ đọc `spec`/`status`**. Vì vậy các field top-level như `rules`, `subjects`, `roleRef` và `data` không bao giờ hiện ngoài Raw JSON. Đã kiểm qua Raw JSON của Role `payments-reader` và RoleBinding `payments-reader-binding`: dữ liệu demo có tới inspector, tức đây là **bug UI**, không phải lỗi fixture.

| Kind | Tầng | Hiện tốt | Thiếu / sai | Ưu tiên |
|---|---|---|---|---|
| Pod | D | Containers, env, history, "Controlled by" | Env lặp giữa card container và section Environment; cấu hình Prometheus (Find/Use) nằm trong section History; icon shell nằm một mình trên một hàng | P2 |
| Deployment | K | Replicas, Strategy, Selector; có tab Topology | Event Warning `ProgressDeadlineExceeded` không được đẩy lên header/health; Topology "health unknown, nothing connected"; không có danh sách pod/ReplicaSet; chữ bị bẻ "0 u navailable" (break-all) | P1 (health) |
| DaemonSet | G | Overview | Ready 1/2 không bị đánh dấu degraded; không có pod và độ phủ node | P2 |
| StatefulSet | G | Ready, Age | Event Warning FailedMount không lên header; không có pod và PVC từ volumeClaimTemplates | P2 |
| Job | G | Completions, Duration, `Complete=True` | Condition hiện dạng thô; không có link tới pod, không có lối tắt xem logs | P2 |
| CronJob | G | Overview | Cron thô, không có "next run", không có danh sách job con | P2 |
| ConfigMap | D | Keys/Binary + Data hiện giá trị | Có thêm khối "Keys … Read-only. Open YAML to see values." **mâu thuẫn** với Data đã hiện giá trị | P2 |
| Secret | D | Masking tốt | Danh sách key lặp lại | P3 |
| Service | D | Ports, Endpoints | Type/ClusterIP lặp 3 lần; hai lối port-forward | P2 |
| Ingress | G | Overview | **Không có bảng rules** (host → path → service) | P1 |
| PVC | G | Overview | Volume và storageClass không phải link; không có "used by pod" | P2 |
| PV | G | Overview | Claim không phải link | P2 |
| StorageClass | G | Overview | Nhãn thô "ReclaimPolicy"/"VolumeBindingMode", lệch với PV ("Reclaim Policy"); không đánh dấu default class | P3 |
| ServiceAccount | G | "Secrets 1" | Không có role nào được bind, không có pod nào dùng SA | P2 |
| Role / ClusterRole | G | Age | **Không hiển thị rules**, dù data có 2 rule | **P1** |
| RoleBinding / ClusterRoleBinding | G | "Role/payments-reader" (chữ) | **Không hiển thị subjects**; roleRef không phải link | **P1** |
| Certificate | G | Overview | Overview lệch cột ("Age: letsencrypt", bỏ cột priority-1); không hiện `notAfter`/renewal; Ready=False dùng chấm xám | **P1** |
| Node | K | Conditions, Taints, Addresses, Capacity/Allocatable | Hành động chính là **Delete…**, không có Cordon/Drain; không có danh sách pod trên node | P2 |
| Namespace | G | Status Active | Không có hành động "Switch to this namespace"; Delete… không có cảnh báo về blast radius; không có số resource/quota | P2 |
| Event | G | Type, Reason, Message | Có section "Events: No events found" trong chính inspector của một Event; `Object pod/…` không phải link; nút Delete… trên Event | P2 |

**Chung cho mọi kind:**

- Không có link owner/related ngoài "Controlled by" của Pod.
- Header lặp tên 2–3 lần (tab label + eyebrow + heading).
- Hành động dạng nút chữ "Delete…/Scale…/Restart…" trái DECISIONS #57 và trùng với toolbar của list.
- Có 3 cách đóng (tab ×, inspector ×, Hide Inspector), cộng thêm Pin, Unpin và menu ⋯.
- Inspector bị stale khi đổi kind.
- Có 2 tầng nav (Events/Metadata/Raw JSON và Overview/Topology).
- "Copy name" xuất hiện 2 lần.
- Chữ bị bẻ kiểu break-all.

## 2. P1 — Critical

| # | Issue | Dimension | Fix |
|---|---|---|---|
| 1 | Hit target < 24px khắp nơi: hàng 22px; input 22px; nút dialog 26px nhưng icon-button ~18px; radio 13px; nút Logs 30×18 | Affordance | Đặt min target 24px qua token; rà soát toàn bộ icon-button |
| 2 | Icon Logs trên hàng trùng với icon Density | Affordance | Dùng icon riêng (SVG, #36) |
| 3 | Namespace: control Namespaces trên title-bar bị disable ở tab không phải Pods ("Open a Pods tab to filter by namespace"). Kind khác mặc định `default` nên trả 0 hàng. Palette `:ns` rỗng cho tới khi gõ, **không có "All namespaces"**, và chọn namespace thì mở tab mới. Header Pods ghi `default` nhưng hàng lại thuộc checkout | Hierarchy/Affordance | Một namespace scope cho mọi kind namespaced; có lựa chọn All namespaces; palette liệt kê sẵn; đổi namespace tại chỗ |
| 4 | Role/ClusterRole không hiện rules; Binding không hiện subjects | Density | Thêm kind block RBAC (bảng rules; subjects + roleRef dạng link) |
| 5 | Ingress không có bảng rules | Density | Thêm kind block Ingress |
| 6 | Certificate: Overview lệch cột; Ready=False dùng chấm xám; không hiện notAfter | Colour/Density | Sửa mapping ô; dùng màu status semantic; thêm block expiry |
| 7 | Workload health: Warning/degraded (Ready < desired, ProgressDeadlineExceeded, FailedMount) không lên list, header hay Topology | Hierarchy/Colour | Tính health từ conditions + warning events; hiện badge ở header và màu ở Topology |
| 8 | Dev build lỗi: Babel fail ở `App.tsx` (`onPortQuickForward = cond ? async (...): Promise<void> => …`) | — | Tách arrow function ra hoặc bỏ annotation kiểu trả về. Đây là **hotfix riêng**, không thuộc phần thiết kế |

## 3. P2 — Important

**List / ListFrame (gộp CS-35c):**

- Tiêu đề là GVR thô ("apps/v1/deployments"), lặp với tab label.
- Placeholder của filter nói về pods ở mọi kind; placeholder quá dài.
- Tab dùng viết tắt (ds, sts, cm, pvc, sa, rb, crb).
- Toolbar chọn nhiều làm layout nhảy.
- Viền focus quá đậm.
- ClusterRoles có toolbar Delete nhưng không có checkbox.
- Ký hiệu rỗng lẫn lộn.
- Cột Nodes/Events bị wrap.
- Nodes không có row action.
- Header control lệch giữa các kind: Pods có Density/Refresh/Copy kubectl/Columns; generic có Wide/Columns/Refresh.
- Có 2 header "Actions".
- ⋯ chỉ hiện khi hover.
- Cột CPU/MEM/Ports của Pods là "—".
- Chữ trong bảng 11.56px; mono và sans trộn lẫn.

**Chrome:**

- Tên cluster hiện 4 lần.
- Chấm trên sidebar dùng màu accent (trái quy tắc chrome trung tính).
- Helm không có chevron.
- 3 nút trên header sidebar trông giống nhau.
- "Mark as safe" đặt sai chỗ; thuật ngữ "unclassified" khó hiểu.
- Dark mode: dấu phân cách "|" có độ tương phản 1.49:1.

**Tương tác / dialog:**

- Menu ⋯ của hàng chỉ có Logs, Shell, Open, Copy name và Delete:
  - Shell bị disable mà không nói lý do.
  - Thiếu Edit YAML, Port-forward, Evict, Describe.
  - Delete không có style destructive.
- Backdrop của mutation dialog trong suốt (comment trong `MutationDialog.tsx` nói "Dim backdrop"), trong khi Settings modal có làm tối nền.
- Scale mở bước nhập, còn **Restart nhảy thẳng tới lỗi**.
- Lỗi không retry được ("needs desktop app") vẫn đưa nút "Review again"/"Retry".
- Dialog Scale:
  - Input là `type=text`, không phải number.
  - Subtitle dùng tên số nhiều viết thường ("deployments payments-gateway").
- Popover port-forward:
  - Đè lên header inspector, bị cắt mép phải.
  - Có 2 lối forward: nút quick "→|" và dialog.

**Logs:**

- Không tô màu theo level.
- Icon Follow trông như icon download.
- Không xem được log của container trước (previous).
- "Load older" là nút chữ.
- Timestamp ns thô.
- Nhãn 10.28px.
- Ký hiệu pin ◆ khó hiểu.

**Terminal (mock):**

- Banner lỗi + vùng trắng có con trỏ xanh + dải đen ở đáy panel.
- Tab ghi "term / Terminal".
- Có disclosure "About terminal pinning".

**Settings (Ctrl+,):**

- Modal dài ~2.2 màn hình.
- Không có nav trái, không có search.
- Section header chỉ là nhãn in đậm.
- Checkbox trần; độ rộng control lệch nhau.
- Tab colors có chấm thừa cạnh nút màu.

**Helm:**

- Thay hẳn main area.
- Breadcrumb bị stale.
- Text empty state dài.

**Empty state:**

- Khi không có cluster, "No cluster" hiện 3 lần và không có CTA.

## 4. P3 — Polish

- Terminating và Pending cùng màu amber.
- Header Ready căn lệch.
- Tab label của kind cluster-scoped (PV/SC/CRB) vẫn ghi "payments".
- Nhãn StorageClass thô.
- Annotation của Pod hiện ký tự điều khiển ("owner=�txt.exe") — cần kiểm tra việc escape/hiển thị.

## 5. Bất nhất trong fixture demo (không phải bug UI)

- Metadata "Created" lệch với Age ở Overview:
  - Workloads: 53d / 40d.
  - Node: 15d / 90d.
  - Namespace: 103d / 90d.
- Pod: list và inspector lệch Ready (0/1 và 1/2) và IP (10.244.3.21 và 10.42.3.17).
- Container trong section Environment (`migrate`/`web`) khác container của pod (`api`/`istio-proxy`/`migrate`).
- Deployment không có ReplicaSet/pod owner nên Topology rỗng.
- Helm không có fixture.
- Không có mock cho luồng thành công của prepare/dry-run/apply/port-forward/terminal. Do đó demo không trình diễn được, và review cũng không kiểm tra được.

## 6. Đánh giá chung

- **Mạnh nhất:** Colour/semantic status ở bảng (màu + icon + chữ) và masking của Secret.
- **Yếu nhất:** Information density của inspector generic.
  - 15/22 kind chỉ chép lại hàng trong bảng.
  - Thông tin quan trọng nhất của kind (rules, subjects, ingress rules, expiry, health) bị giấu trong Raw JSON hoặc không hiện.
- **Yếu thứ hai:** Affordance.
  - Target nhỏ.
  - Hành động dạng chữ trùng lặp.
  - Lỗi không retry được vẫn có nút Retry.

## 7. Phạm vi đã/chưa kiểm tra

**Đã phủ:**

- Inspector của **cả 22 kind** demo.
- Các màn list chính.
- Settings, Logs, Helm, empty state, dark mode.
- Dialog Delete/Scale/Restart (tới bước lỗi mock).
- Popover port-forward.
- Panel terminal (mock).
- Topology của Deployment.

**Chưa phủ:**

- Menu More của inspector.
- Bulk select + delete.
- Luồng Mark as safe.
- Palette Ctrl+K (ngoài `:ns`).
- Cordon/Drain (UI không có).
- Hành vi terminal thật (PTY).
- **Mọi luồng mutation/port-forward thành công:** cần desktop app hoặc mock fixture (CS-54).
- Custom Resources ngoài Certificate.

## 8. Gom thành Phase 4

Xem các dòng CS-42..CS-54 trong `docs/vi/TASKS.md`.

- Mọi dòng có trạng thái **⏸ chờ maintainer duyệt Phase 4**, nên chưa được lên change và headless tick không được tự lấy.
- Phần UI là Zone C, qua design gate (#28).
- CS-35c được gộp vào CS-44.
- Mockup giao diện mới (HTML tĩnh, mở trực tiếp bằng trình duyệt): `docs/vi/design/mockups/phase4-v1.html`. Có panel "Notes" ánh xạ từng thay đổi sang CS-43..CS-52. Terminal (CS-51) và Helm (CS-53) để v2.
- **Maintainer duyệt 2026-11-26** ("duyệt mockup bắt đầu phase 4 giúp tao"). `phase4-v1.html` là chuẩn hình ảnh cho G1 của CS-43..CS-50, CS-52 (Settings). Riêng CS-51, CS-53 và empty state CS-52 phải có mockup riêng ở G1. Mockup đã chỉnh cho khớp #40/#51/#50/#55 (gõ `delete`, context demo `kiri-dev`).
