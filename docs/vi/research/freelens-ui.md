# Nghiên cứu UI/UX FreeLens (tham khảo pattern, không copy)

Ngày: 2026-11-16. Phạm vi: chỉ học **layout pattern và hành vi** của FreeLens (fork MIT của Lens Desktop). Không dùng lại code, brand, icon, màu, asset.

Nguồn gốc: repo `github.com/freelensapp/freelens`, nhánh `main`. Đường dẫn dưới đây tính từ `packages/core/src/renderer/components/` (viết tắt `C/`), đọc qua `raw.githubusercontent.com` và GitHub API.

Mức tin cậy:
- **[SRC]** = đọc trực tiếp từ source.
- **[MEM]** = từ kiến thức về Lens/FreeLens, chưa xác nhận được trong source phiên này.
- Mục 5 (visual system) chỉ xác nhận được một phần, vì chưa đọc file token theme.

---

## 1. Shell tổng thể

### 1.1 Wireframe

```
+------------------------------------------------------------------------------+
| TopBar: [<][>]  ........ (items trái)            (items phải) ....  dbl-click|
|  C/layout/top-bar/top-bar.tsx                                  = maximize    |
+------+-----------------+-----------------------------------------------------+
|HOTBAR| SIDEBAR         | MAIN AREA (route hiện tại)                          |
| 40px | [Avatar 40px    |  +-----------------------------------------------+  |
| icons|  Cluster name v]|  | ListLayout header: Title | count | NS filter  |  |
| dọc  |  <- dropdown    |  |                          | Search...          |  |
| drag | ----------------|  +-----------------------------------------------+  |
| to   | Overview        |  | [ ] Name  Namespace  Ready  Status  Age   ... |  |
| order| Nodes           |  | [ ] row                                   (⋮) |  |
|      | v Workloads     |  | [ ] row  <- click = mở Drawer bên phải        |  |
|      |    Overview     |  +-----------------------------------------------+  |
|      |    Pods   [pin] |                                   +---------------+ |
|      |    Deployments  |                                   | DRAWER (phải) | |
|      | > Config        |                                   | slide-in,     | |
|      | > Network       |                                   | resizable     | |
|      | > Storage       |                                   +---------------+ |
|      | Namespaces      |                                                     |
|      | Events          +-----------------------------------------------------+
|      | > Helm          | DOCK (dưới, resizable): [Terminal][Logs][Edit] [+] ^ |
|      | > User Mgmt     |  nội dung tab; kéo thấp hơn min => đóng dock         |
|      | > Custom Res.   |                                                     |
+------+-----------------+-----------------------------------------------------+
| StatusBar (C/status-bar/)                                                    |
+------------------------------------------------------------------------------+
```

### 1.2 Chi tiết từng vùng

- **Hotbar / chuyển cluster** [SRC `C/hotbar/hotbar-menu.tsx`]:
  - Icon 40px xếp dọc, kéo-thả đổi thứ tự bằng `@dnd-kit`, phải kéo ≥ 5px mới bắt đầu drag nên click thường vẫn mở entity.
  - Có chế độ auto-hide: hiện khi chuột cách mép trái ≤ 10px, ẩn khi chuột > 85px.
  - Entity không còn trong registry hiện icon placeholder bị disable, menu "Remove from Hotbar".
- **Khối cluster ở đầu sidebar** [SRC `C/layout/sidebar-cluster.tsx`]:
  - Avatar 40px, màu hash từ tên cluster. Tên cluster kèm tooltip.
  - Khối này là `role="menubar"`, Space hoặc click mở menu (context menu của catalog + "Add/Remove from Hotbar").
  - **Không có chỉ báo trạng thái kết nối/health** trong khối này. Chỉ có placeholder "??" khi đang tải.
- **Top bar** [SRC `C/layout/top-bar/top-bar.tsx`]:
  - Hai nhóm item (trái/phải) do injectable cung cấp, double-click thanh = toggle maximize.
  - Theo dõi history để làm nút back/forward.
  - Không có item "giữa" và không có tên cluster trong top bar.
- **Sidebar tree** [SRC `C/layout/sidebar.tsx`, `sidebar-item.tsx`, `C/workloads-pods/pods-sidebar-items.injectable.ts`]:
  - Item khai báo `parentId`, `title`, `orderNumber`. Ví dụ Pods: `parentId=Workloads`, `orderNumber=20`.
  - Cây render đệ quy bằng `SidebarItem` trong `OrderableList`. User **kéo-thả để sắp xếp lại** group (lưu qua `sidebarHook.saveOrderInfo`). Issue #2983 báo lỗi drag-reorder đặt sai vị trí.
  - Item cha có con: click = toggle `expanded[id]`, lưu qua `sidebarStorage.merge`. Icon chevron `keyboard_arrow_down`/`up`. Persist qua lần mở app.
  - Item lá: click = điều hướng. Active highlight dựa `item.isActive` trên `NavLink`.
  - Có nút **pin (favorite)** hiện ở item lá, thêm vào nhóm "Favorites" đầu cây. Loại favorite là `"crd"` hoặc `"static"`.
  - **Không có số đếm item** trong sidebar. **Không có keyboard handler riêng**, chỉ dựa `NavLink` mặc định (Tab/Enter), không có mũi tên lên/xuống như tree view.
  - Có cuộn kèm scroll-shadow ở trên/dưới. Chiều rộng qua token `--sidebar-width`, có thể kéo resize [SRC `sidebar.module.scss`, issue #465 nhắc "like sidebar"].
- **Thứ tự nhóm** [MEM, khớp tài liệu Lens https://docs.k8slens.dev/]. Trong source, từng nhóm có `orderNumber` riêng:
  1. Favorites (nếu có), Overview (cluster)
  2. Nodes
  3. Workloads: Overview, Pods, Deployments, DaemonSets, StatefulSets, ReplicaSets, Jobs, CronJobs
  4. Config: ConfigMaps, Secrets, ResourceQuotas, LimitRanges, HPA, PDB, PriorityClasses, RuntimeClasses, Leases... (nhiều kind mới: admission policies, VPA; xem danh sách thư mục `config-*`)
  5. Network: Services, Endpoints, EndpointSlices, Ingresses, NetworkPolicies, Port Forwarding
  6. Storage: PVC, PV, StorageClasses
  7. Namespaces
  8. Events
  9. Helm: Charts, Releases
  10. User Management: ServiceAccounts, (Cluster)Roles, (Cluster)RoleBindings
  11. Custom Resources
  12. Mục do extension thêm (`extension-sidebar-item-registrator.injectable.tsx`)
- **CRD trong sidebar** [SRC `C/custom-resources/sidebar-item.injectable.tsx`]:
  - Một item cha "Custom Resources" (icon `extension`), `onClick = noop`, vị trí theo `getClusterPageMenuOrder`.
  - Item con (Definitions + nhóm theo apiGroup > kind) được dựng ở chỗ khác, chưa đọc được [MEM: nhóm theo apiGroup].
  - Issue #2677: user không có quyền list CRD thì sidebar CR trống. Issue #2698: yêu cầu ẩn CR do extension đăng ký.
- **Main area**: route hiện tại. Page chung dùng `C/layout/page-layout.tsx`, `tab-layout.tsx`.
- **Dock** [SRC `C/dock/dock.tsx`, `dock-tabs.tsx`]:
  - Tab kind: Terminal, Pod logs, Edit resource, Create resource, Install/Upgrade chart.
  - Menu "+" chỉ có "Terminal session" và "Create resource".
  - Resize bằng `ResizingAnchor` dọc, có `minHeight`/`maxHeight`. **Kéo dưới min thì tự đóng, kéo lên lại thì mở**. Chevron toggle, nút fullscreen (`fullSize`).
  - Phím tắt (chỉ khi focus trong dock): Shift+Esc đóng dock, Ctrl/Cmd+W đóng tab, Ctrl+. và Ctrl+, đổi tab.
  - Lăn chuột trên thanh tab = cuộn ngang. Chọn tab thì tự mở dock. Không có kéo-thả đổi thứ tự tab trong file này.
- **Status bar**: có thư mục `C/status-bar/`, chưa đọc nội dung.
- **Command palette**: `C/command-palette/`. Issue #1782: nhiều trang sidebar thiếu trong palette.

---

## 2. List view

Nguồn: `C/item-object-list/list-layout.tsx`, `C/kube-object-list-layout/kube-object-list-layout.tsx`, `C/custom-resources/view.tsx`. (`ItemListLayout` = bộ khung chung, `KubeObjectListLayout` bọc thêm store K8s, namespace filter, watch, menu.)

- **Header**:
  - `showHeader`, `renderHeaderTitle`, `customizeHeader`.
  - Search placeholder theo kind, vd "Search Pods..." (prop `resourceName`).
  - Với kind namespaced, tự thêm `NamespaceSelectFilter` vào header.
  - Số đếm qua `getTotalCount` trong store contract, vị trí hiển thị không xác nhận được.
  - Panel filter bật/tắt, lưu qua `itemListLayoutStorage`.
- **Cột**:
  - Sort bằng `sortingCallbacks` (click header).
  - Ẩn/hiện cột khi `isConfigurable` và bắt buộc có `tableId`. Cột ẩn mặc định qua `defaultHiddenTableColumns`. Lưu trong `userPreferencesState.hiddenTableColumns` theo `tableId`.
  - Chỉnh độ rộng cột: có `C/item-object-list/column-resize-storage`. Issue #115 (27 reaction) và #465 (17) là yêu cầu hàng đầu. Issue #2244 xin cột tùy biến kiểu k9s (open).
  - CR: cột = Name, [Namespace], các printer column của CRD, Age (cuối). Sort theo giá trị JSONPath đã format.
- **Click hàng**: mặc định `toggleDetails(item.selfLink)`. Chọn object qua URL param `kubeSelectedUrlParam`, mở drawer. Click lại cùng hàng thì toggle đóng.
- **Chọn nhiều / bulk**: `isSelectable` (mặc định `true`) với `toggleSelection`, `toggleSelectionAll`, `removeSelectedItems`, kèm `addRemoveButtons` và dialog xác nhận. Bulk action duy nhất là **Delete**.
- **Context menu**: chuột phải hàng mở `KubeObjectMenu` tại vị trí con trỏ (đóng menu khác đang mở). Cùng component này làm toolbar của Drawer.
- **Trạng thái**:
  - Loading: spinner.
  - Lỗi: icon cảnh báo với tooltip liệt kê lỗi (gộp chuỗi `cause`), mặc định "Failed to load items". Lỗi xóa khi đổi namespace.
  - Empty: component `C/no-items/`, không đọc được nội dung.
  - Cập nhật bằng watch: `subscribeStores` mặc định `true`, `preloadStores` tắt.

## 3. Details panel (Drawer)

Nguồn: `C/drawer/drawer.tsx`, `C/kube-object-details/kube-object-details.tsx`, `C/kube-object-menu/kube-object-menu.tsx`.

```
+----------------------------------------------+
| Pod: nginx-abc123  [copy]   [⋮ menu] [x]     |  header: "Kind: name", copy tên
+----------------------------------------------+
|(| <- resize anchor (dbl-click = reset width)|
| Created      3d ago (2026-11-13 ...)          |  DrawerItem: name | value
| Name         nginx-abc123                     |
| Namespace    default  (link)                  |
| Labels       [app=nginx] [tier=web]           |  Badge list
| Annotations  [ ... ]                          |
| Controlled By ReplicaSet nginx-abc (link)     |
|                                               |
| Status       Running                          |
| Node         worker-1 (link)  ...             |
|  ---- DrawerTitle "Containers" ----           |
|  [■] nginx (default)                          |  StatusBrick + tên
|   Status  Running, ready                      |
|   Image   [nginx:1.27]                        |
|   ...                                         |
|  ---- DrawerTitle "Events" ----               |
|  message (warning style) / Source / Count ... |
+----------------------------------------------+
```

- **Mở**: URL param `kubeDetailsUrlParam` có giá trị thì mở, nên deep-linkable. Chỉ mở khi có object đang chọn (tránh drawer rỗng nháy lên) [SRC `kube-object-details.tsx`].
- **Vị trí/kích thước**: `position` mặc định `right`, animation `slide-right`.
  - Resize bằng `ResizingAnchor` (min 300px, max 90% chiều rộng cửa sổ), **double-click anchor reset về mặc định**.
  - Chiều rộng lưu bằng `drawerStorage.merge({width})`. Có `usePortal`.
  - Nhớ scroll position theo history key.
- **Header**: `"Kind: name"`, nút copy ở tiêu đề (copy phần sau dấu `:`, tooltip "Copied!" 3s), `toolbar` ở giữa, nút close.
- **Toolbar** = `KubeObjectMenu` ở chế độ toolbar:
  - **Edit** (mở tab Edit trong dock, ẩn drawer trước).
  - **Delete**, có xác nhận kèm kind/namespace/name/cluster.
  - Pod có thêm **Force Delete** (ẩn khi phase Succeeded/Failed/Unknown hoặc grace=0).
  - Object đang terminating có finalizer thì hiện **Force Finalize**.
  - Extension thêm item qua `kubeObjectMenuItems`.
  - Các action theo kind (Shell, Logs, Attach, Scale, Restart, Cordon/Drain) do component riêng tiêm vào menu [MEM, chưa đọc từng file].
- **Đóng**: Esc, click ra ngoài (trừ mousedown bắt đầu trong drawer, hoặc vào phần tử `.Drawer` khác), nút X. Xóa/Edit cũng tự ẩn drawer.
- **Điều hướng giữa object**: link trong detail (Controlled By, Node, Namespace, ServiceAccount...) đổi URL param, drawer đổi nội dung tại chỗ. **Không có back/stack riêng** trong drawer (dựa history của app).
- **Cập nhật**: MobX `observer`, đổi object thì remount (key = id + index) để state cục bộ như secret đã reveal không rò sang object khác. Lỗi tải: "Resource loading has failed: ...". Chưa thấy trạng thái "not found" riêng.
- Issue #2181: icon toolbar mất spacing (regression), #2576: treo renderer khi cùng object mở ở tab Edit và drawer.

## 4. Details body

### 4.1 Cấu trúc cơ sở

- `DrawerItem` [`C/drawer/drawer-item.tsx`]: `div.DrawerItem > span.name + span.value`. Props: `name`, `title` (tooltip), `labelsOnly`, `hidden`. Không có name thì class `WithoutName`.
- `DrawerTitle` [`C/drawer/drawer-title.tsx`]: tiêu đề section, `size` = `title` | `sub-title`.
- `DrawerParamToggler`: vùng thu gọn/mở (dùng cho Last Applied Config, Managed Fields).
- Labels: mỗi chuỗi `key=value` là một `Badge`, `title` = chính chuỗi [`drawer-item-labels.tsx`]. Việc click-copy/expand/truncate nằm ở `Badge`/CSS, chưa xác nhận.
- Danh sách detail item của mỗi kind đến từ `kube-object-detail-items.injectable` (có `kube-object-matches-to-kind-and-api-version.ts` để khớp kind/apiVersion). Extension chèn thêm được [docs: https://freelensapp.github.io/docs/extensions/main/kube-object-detail-items].

### 4.2 KubeObjectMeta, thứ tự hàng [SRC `C/kube-object-meta/kube-object-meta.tsx`]

1. Created (tuổi + "ago" + ngày locale)
2. Deleted (nếu có `deletionTimestamp`)
3. Name
4. Namespace
5. UID, Link, Resource Version (**ẩn mặc định** qua `hideFields`)
6. Labels
7. Annotations
8. Last Applied Configuration (YAML trong toggler, nếu có annotation `kubectl.kubernetes.io/last-applied-configuration`)
9. Finalizers
10. Controlled By (kind + link tên, từ `ownerReferences`)
11. Managed Fields (mỗi entry một toggler "manager: operation (subresource)")

### 4.3 Theo kind (thứ tự từ source)

**Pod** [`C/workloads-pods/pod-details.tsx`]: Status, Scheduler (ẩn nếu default), Node (link), Host IPs, Pod IPs (badge), Service Account, Priority Class, QoS Class, Runtime Class, Termination Grace Period, Node Selector, Tolerations, Affinities, Requests, Limits, Secrets, Conditions (badge, `disabled` khi status False), Init Containers, Containers, Ephemeral Containers, Volumes. Metrics (biểu đồ) do component inject riêng.
- Mỗi container [`pod-details-container.tsx`]: tiêu đề = StatusBrick màu theo trạng thái + tên + "(default)". Rồi Metrics, Status ("running, restarted, ready, exit code"), Last Status, Image (badge, tooltip imageID), ImagePullPolicy (chỉ khi khác IfNotPresent), Ports, Environment, Mounts (ro/rw), Liveness/Readiness/Startup, Command/Args, Requests/Limits, Resize Policy.
- Logs/Shell không nằm ở detail container mà ở menu Pod [MEM].

**Deployment** [`C/workloads-deployments/deployment-details.tsx`]: Replicas, Selector, Node Selector, Strategy Type, Conditions, Tolerations, Affinities, ReplicaSets, danh sách Pods.

**Service** [`C/network-services/service-details.tsx`]: Selector, Type, Session Affinity, (Internal Traffic Policy, Traffic Distribution, Topology Keys, Publish Not Ready Address), section Session Affinity Config, section Load Balancer (chỉ với LB, kèm ingress + bảng Ports), section **Connection** (Cluster IP(s), IP families, External IPs, Ports mỗi port một hàng), Endpoint Slices, Conditions. Không hiện Events trong component này.

**ConfigMap** [`C/config-maps/config-map-details.tsx`]: mỗi key là một ô Monaco editor (cao theo nội dung, resize dọc) + nút **Save** primary. Issue #3016: giá trị ConfigMap/Secret **luôn sửa được** ngay trong panel (user phàn nàn), #2992: thiếu nút copy nội dung editor.

**Secret** [`C/config-secrets/secret-details.tsx`]: Type, section Data. Mỗi key là input nhiều dòng. Mặc định hiển thị **base64 gốc**, nút mắt (Show/Hide) theo từng key giải mã ra plain text. Nút chỉ hiện nếu decode được. Đổi object thì xóa tập đã reveal. Sửa + Save mã hóa lại base64. Chứng chỉ PEM có `SecretCertificates` (issue #3002).

**Node** [`C/nodes/details.tsx`]: Addresses (`type: address`), OS, OS Image, Kernel version, Kubelet version, Provider ID, Container runtime, Capacity, Allocatable, Taints (badge, nếu có), Conditions, danh sách Pods trên node. Metrics (CPU/Mem/Disk/Pods) dạng chart do component riêng.

**Custom Resource** [`C/custom-resources/details.tsx`]: chỉ hiện **printer columns** của CRD (mỗi cột một `DrawerItem`, nhãn `startCase`), rồi Conditions. **Không có section spec/status riêng**: giá trị phức tạp hiện qua `convertSpecValue` (mảng thành `<ul>`, object thành JSON read-only, boolean thành badge). Issue #2916: drawer CR lặp lại thông tin của extension panel.

**Events section** [`C/events/kube-event-details.tsx`]: DrawerTitle "Events", mỗi event là khối: tiêu đề = `message` (class `warning` nếu Warning), rồi Source, Count, Sub-object (fieldPath), Last seen. Sắp xếp `lastTimestamp` mới nhất trước, rỗng thì "No events found.", tự subscribe event store.

## 5. Visual system (xác nhận một phần)

- Theme: dark/light chuyển theo hệ thống (README dùng `<picture>` ảnh `docs/images/macos-pods-dark.jpg`/`-light.jpg`). Token CSS kiểu `--sidebar-width`, `--sidebarBackground`, `--padding` (hệ spacing theo bội số của `--padding`) [SRC `sidebar.module.scss`].
- Icon: bộ Material icon (tên `close`, `extension`, `push_pin`, `keyboard_arrow_down`...). Trong list/menu dùng icon nhỏ, trong sidebar icon đứng trước tiêu đề.
- Trạng thái: `StatusBrick` (ô vuông nhỏ có tooltip) cho container/pod, `Badge` cho label/condition (`disabled` khi False), class `warning` cho event cảnh báo. Bảng màu cụ thể chưa trích được.
- Mật độ: dày, kiểu bảng quản trị. Detail là cặp `name | value` hai cột, tiêu đề section bằng `DrawerTitle`. Typography chi tiết chưa đọc từ SCSS, bỏ qua.

## 6. Khen / chê (issues)

Khen/được dùng nhiều: UI quen thuộc kiểu Lens, mở drawer bằng một click, mọi thứ real-time qua watch, dock có terminal/logs/edit ngay trong app, hỗ trợ extension, hotbar nhớ vị trí.

Chê / cần tránh (số issue thuộc `freelensapp/freelens`):
- #115, #465: không chỉnh được độ rộng cột (27 và 17 reaction, nhu cầu lớn nhất).
- #717: không sort được cột CPU/Memory.
- #2244: không có cột tùy biến.
- #1401: không ẩn được sidebar.
- #1782: command palette thiếu nhiều trang sidebar.
- #2983: kéo-thả sắp xếp sidebar lỗi.
- #3016: ConfigMap/Secret luôn sửa được, dễ sửa nhầm.
- #1546: giá trị env của Pod không cập nhật cho đến khi mở ConfigMap.
- #2576: treo khi cùng object mở ở Edit và drawer.
- #2677: sidebar CR trống khi không có quyền list CRD.
- Thiếu keyboard nav trong tree sidebar, thiếu số đếm và health cluster trong shell (quan sát từ code).

## 7. Khuyến nghị cho app của ta

### (a) Left resource sidebar
- **Adopt**: cây nhóm 2 cấp, chevron toggle, nhớ trạng thái expand, active highlight, cuộn kèm shadow, pin favorite, sidebar resize được.
- **Adapt**: Thêm số đếm item tùy chọn (lazy, cùng dữ liệu watch). Thêm keyboard nav đầy đủ kiểu tree view (ArrowUp/Down, Left/Right đóng/mở, Enter). Thêm chỉ báo trạng thái kết nối cluster ở khối header. Sidebar thu gọn thành rail icon (giải quyết #1401).
- **Adapt (CRD)**: nhóm theo apiGroup, có ô lọc, có trạng thái "không đủ quyền list CRD" rõ ràng thay vì trống (#2677).
- **Avoid**: drag-reorder group mặc định (lỗi #2983, ít giá trị), cha "Custom Resources" không có hành vi click.

### (b) List header
- **Adopt**: title + search có placeholder theo kind ("Search Pods...") + namespace filter chỉ với kind namespaced. Sort theo header. Ẩn/hiện cột lưu theo `tableId`. Lỗi gộp thành icon cảnh báo kèm tooltip.
- **Adapt**: hiển thị rõ **count (n / tổng)** cạnh title. Namespace multi-select. Cho resize cột ngay từ phiên bản đầu (#115, #465), sort được cột metric (#717). Bulk action: ngoài Delete, cho phép Copy names. Empty state có hành động (vd "tạo resource").
- **Avoid**: bắt buộc `tableId` kiểu throw, selection checkbox luôn bật cho kind không xóa được.

### (c) Docked right details panel, mở bằng single click
- **Adopt**: click hàng = mở panel bên phải (toggle khi click lại), đóng bằng Esc/click ngoài/nút X, resize 300px đến 90%, double-click anchor để reset, nhớ chiều rộng, deep-link bằng URL param, remount khi đổi object (không rò state reveal secret), header "Kind: name" + copy tên.
- **Adapt**: panel là **docked (đẩy list)** nên "click ra ngoài để đóng" có thể gây đóng nhầm. Nên chỉ đóng bằng Esc/X, hoặc đổi nội dung khi click hàng khác. Thêm back/forward trong panel khi theo link owner/node. Thêm trạng thái "not found/đã bị xóa" khi object biến mất lúc watch. Toolbar giới hạn icon chính (Edit, Delete, theo kind) và gom phần còn lại vào menu "⋮".
- **Avoid**: edit ngay trong panel mà không có bước vào chế độ sửa (#3016), tự ẩn panel khi Edit rồi mở tab riêng (gây #2576).

### (d) Per-kind detail sections
- **Adopt**: khung chung `Meta` (Created, Name, Namespace, Labels, Annotations, Finalizers, Controlled By, Managed Fields thu gọn), UID/ResourceVersion ẩn mặc định, Last Applied và Managed Fields trong toggler. Conditions dạng badge với tooltip (type, reason, message, thời gian). Events cuối panel, sort mới nhất trước, warning nổi bật, "No events found".
- **Adapt**:
  - **Pod**: đưa Status/Node/IP/QoS lên đầu, container dạng thẻ có status brick + restart count, thêm nút Logs/Shell ngay trong thẻ container.
  - **Deployment**: Replicas dạng ready/desired, link ReplicaSet và Pods.
  - **Service**: nhóm Connection lên trước các tuỳ chọn hiếm (LB, session affinity).
  - **ConfigMap**: xem read-only (code viewer), nút Edit rõ ràng, có copy từng key.
  - **Secret**: giữ mặc định ẩn + reveal từng key, nhưng hiển thị `••••` thay vì base64 thô, có copy giá trị và tự ẩn lại khi đóng panel. Nên cho Edit riêng.
  - **Node**: Conditions và Taints lên đầu, Capacity/Allocatable dạng bảng hoặc thanh sử dụng, danh sách Pods.
  - **CR**: dùng printer columns làm phần "Summary", **thêm** section Spec/Status dạng cây JSON/YAML thu gọn được (FreeLens không có), Conditions chung.
- **Avoid**: lặp thông tin giữa panel và extension (#2916), env không cập nhật theo watch (#1546).

## 8. Cập nhật CS-34 — Inspector Pod/Service/ConfigMap/Secret: chi tiết bố trí & tương tác (Sonnet researcher, 2026-11-23)

Chỉ ghi phần **mới** so với §3/§4/§7. Thẻ: [SRC] đọc từ source (`C/` = `packages/core/src/renderer/components/`), [ISSUE #n], [MEM] chưa kiểm chứng. Chỉ lấy pattern, không lấy code/asset.

### 8.1 Pod container card (`C/workloads-pods/pod-details-container.tsx` + con)

```
Init Containers      <- DrawerTitle, ẨN HẲN nếu rỗng [SRC details/containers/pod-details-init-containers.tsx]
 [■] istio-init
Containers           <- DrawerTitle luôn hiện, rỗng thì chỉ còn tiêu đề trơ [SRC pod-details-containers.tsx]
 [■] nginx (default)
  Status      running, restarted, ready          <- hậu tố ghép: ", init"/", ephemeral", ", restarted", ", ready"
  Last Status terminated: Error, exit 1, Started/Finished (abs time + duration)
  Image       [nginx:1.27]   (ImageReference, digest = status.imageID)
  Ports       http: 0.0.0.0:8080 -> 80/TCP   [Forward...]
  Environment NAME : value ...
  Mounts      /data  from pvc-x (rw)
  Liveness/Readiness/Startup  [badge]
Ephemeral Containers (cùng cấu trúc, [MEM] title)
```
- Thứ tự section: Init, Containers, Ephemeral, đặt sau Conditions và Secrets [SRC pod-details.tsx]. Phân biệt init/ephemeral chỉ bằng **hậu tố text trong Status** + tiêu đề section riêng; metrics chỉ có cho `containers` [SRC].
- **Restart count không được hiển thị** (chỉ cờ "restarted") [SRC]. Last Status chỉ có nội dung khi `lastState.terminated` (reason, exit code, started/finished); `waiting`/CrashLoop reason nằm ở Status [SRC].
- Probe: mỗi probe một `Badge` trong DrawerItem `labelsOnly` (chuỗi do model dựng) [SRC].
- Mounts: `mountPath` + `from <volume> (ro|rw)`, không có link tới volume/PVC [SRC].
- ImagePullPolicy chỉ hiện khi khác IfNotPresent; Command/Args nối bằng khoảng trắng [SRC].
- **Không có nút Logs/Shell/Attach trong thẻ container** [SRC]. Logs chỉ có ở cột Pods list: nút icon "View Logs" mở tab logs dock với container mặc định (annotation `kubectl.kubernetes.io/default-container`, fallback container đầu); pod nhiều container chọn container cụ thể qua context menu [SRC columns/pods-logs-button-column.injectable.tsx]. Shell/Attach: [MEM] cũng nằm ở menu Pod.

**Env** [SRC `pod-container-env.tsx`, `secret-key.tsx`]:
- Sắp theo tên. Mỗi dòng `NAME : value`. Literal = as-is; `fieldRef` resolve từ pod (IP list nối dấu phẩy); `resourceFieldRef` quy đổi theo divisor; không resolve được thì placeholder `fieldRef(path)`.
- `configMapKeyRef`: lấy từ store, hiện **plain text** luôn (không che); chưa load thì placeholder `configMapKeyRef(name)[key]`. `envFrom` ConfigMap liệt kê mọi key `prefix+key : value`.
- `secretKeyRef`/`envFrom` Secret: hiện placeholder `secret(name)[key]` + icon mắt "Show"; bấm thì **load secret theo yêu cầu** rồi decode base64 (lỗi decode thì hiện raw). **Không có Hide**, lỗi thay luôn nút (không retry). Key theo pod id nên đổi pod là reset.
- Không có link sang ConfigMap/Secret từ env [SRC]. Bug nhỏ: placeholder dư dấu `)`, giá trị `0` bị coi là thiếu [SRC].
- Phát hiện: store tải lazy bằng `autorun` + render đồng bộ, nên lần đầu thấy placeholder rồi nhảy sang giá trị (liên quan #1546).

**Ports** [SRC `pod-container-port.tsx`]: nhãn `name: hostIP:hostPort -> containerPort/PROTO` (protocol mặc định TCP). Mỗi port **một nút** theo trạng thái: `Forward...` (mở dialog) / `Stop/Remove` (đang active) / `Remove` (có nhưng inactive); có spinner khi đang xử lý. Click vào **text** port = forward ngay + mở trình duyệt (title "Open in a browser"). Thông báo giới thiệu port-forward chỉ lần đầu. Lỗi hiện qua notification. [ISSUE #1853] vẫn xin thêm port-forward vào context menu Pod.

### 8.2 Service

[SRC `C/network-services/service-details.tsx`, `service-port-component.tsx`, `service-details-endpoint-slices.tsx`]
```
Selector [badges]  Type  Session Affinity ...
Load Balancer  (chỉ type=LB): per-ingress block (Hostname, IP, IP Mode) + bảng Ports (Port | Protocol | Error)
Connection     Cluster IP(s), IP families, External IPs (link http/https), Ports
Endpoint Slices  (chỉ khi có slice)  | Name | Type | Ports | Endpoints |
Conditions (của LB status)
```
- Cổng Service: `name: nodePort -> port/appProtocol -> targetPort/PROTO` (targetPort mặc định = port). Có nút Forward y hệt pod port, **chỉ khi service có selector**; không selector thì text thuần [SRC].
- External IP là link; giao thức đoán: có port 443 -> https, có 80 -> http, ngược lại không link [SRC].
- Endpoint Slices: bảng 4 cột gọn, lấy theo ownerReference, click hàng mở details của slice. **Không có ready/serving/terminating, nodeName, targetRef (link tới Pod) trong bảng**; chuỗi Ports/Endpoints chỉ là string tooltip [SRC]. Không có Endpoints (legacy) riêng [SRC: chỉ thấy EndpointSlice].
- Không hiện Events trong component Service [SRC, đã nêu ở §4.3].

### 8.3 Secret

[SRC `C/config-secrets/secret-details.tsx`; `SecretCertificates` không tìm thấy trong thư mục `config-secrets` (404 ở `secret-certificates.tsx`), nội dung chưa đọc]
- Không có xử lý riêng theo type (tls/dockerconfigjson/SA-token): chỉ hiện `Type` rồi data đồng nhất [SRC]. `SecretCertificates` được render **dưới** data với `data` [SRC]. Trường chứng chỉ: [ISSUE #3002] yêu cầu issuer, subject, SANs, expiry (đã đóng completed); [ISSUE #3008] xuất ra extension. Chi tiết thực tế: [MEM].
- Mỗi key: `CopyableInput` nhiều dòng; mắt Show/Hide chỉ khi decode được; **Copy luôn trả giá trị decode** dù đang ẩn, fallback raw nếu decode lỗi [SRC]. Giá trị binary không decode được: hiện raw, không toggle, lỗi nuốt im lặng [SRC].
- Không sort key (thứ tự `Object.entries`) [SRC]. Save chỉ hiện khi có data; edit lưu base64 nếu đang reveal, giữ nguyên nếu ẩn [SRC].
- Đồng bộ: data đổi (isEqual) thì reset reveal; chỉ metadata đổi thì giữ edit [SRC]. [ISSUE #3140] (đóng, not planned): component **mutate trực tiếp `Secret.data` trong store**, sửa dở bị lưu lại/bị xóa khi metadata cập nhật.

### 8.4 ConfigMap

[SRC `C/config-maps/config-map-details.tsx`]
- Chỉ đọc `data`; **`binaryData` bị bỏ qua hoàn toàn**, Save spread object nên giữ nguyên field khác [SRC]. [ISSUE #1882] (mở): xin hiện key + số byte cho binary.
- Mỗi key một `CopyableMonacoEditor`, chiều cao ban đầu theo nội dung, kéo dọc được, không giới hạn/truncate giá trị lớn; copy do component Copyable lo (#2992 đã đóng) [SRC].
- Key không sort. Luôn editable, không edit mode, không readonly, không dirty state. **Data trên cluster đổi sẽ ghi đè bản sửa dở không cảnh báo** (`componentDidUpdate` -> `showData()`); lỗi save hiện `String(error)` [SRC].

### 8.5 Cấu trúc Drawer

[SRC `C/drawer/drawer.tsx`]
```
.Drawer
 +- .drawer-title   [Kind: name][copy] [toolbar] [x]     <- anh em phía trên, KHÔNG sticky (flex column)
 +- .drawer-content (một vùng cuộn duy nhất)
 +- ResizingAnchor  (ẩn nếu có prop size)
```
- Một scroll duy nhất, **không tab, không jump-nav, không collapse có nhớ** [SRC]. Chỉ `DrawerParamToggler` (Last Applied/Managed Fields) thu gọn cục bộ [SRC §4.1]. Header luôn thấy nhờ layout, không phải `position: sticky`.
- Chiều rộng lưu qua `drawerStorage` (persist). Scroll restore theo `history.location.key` nhưng chỉ trong **bộ nhớ** (Map), không persist [SRC].

### 8.6 Toolbar/menu theo kind

- `KubeObjectMenu` chỉ có hạ tầng chung (Edit, Delete, đăng ký item qua `kubeObjectMenuItems`) [SRC thư mục `kube-object-menu/`: `kube-object-menu-items.injectable.ts`, `kube-object-menu-registration.ts`]. Không tìm thấy file menu riêng của Pod/Service/ConfigMap/Secret trong `workloads-pods/`, `config-*`, `network-services/` -> Logs/Shell/Attach/Restart/Scale/Port-forward trong menu: [MEM], không khẳng định.
- Cột Logs ở list là nút icon, mở logs với container mặc định [SRC]. Service/ConfigMap/Secret: [MEM] chỉ Edit/Delete.
- Port-forward có sẵn ngay trên từng dòng port (Pod và Service), không phải ở toolbar [SRC].

### 8.7 Issues liên quan

- [ISSUE #3016] ConfigMap/Secret luôn editable (đã ghi §6). [ISSUE #3140] mutate store Secret (trên). [ISSUE #1882] binaryData không hiện. [ISSUE #3002] cert details Secret (đã làm). [ISSUE #1853] port-forward trong context menu Pod. [ISSUE #1546] env ConfigMap stale. [ISSUE #2181] toolbar mất khoảng cách (§3).

### 8.8 Khuyến nghị bổ sung (Adopt / Adapt / Avoid)

Chỉ phần mới, bổ sung cho §7.
- **Adopt**: tiêu đề Init Containers ẩn khi rỗng; hậu tố trạng thái container (init/ephemeral/restarted) nhưng dạng chip; nút port-forward ngay trên dòng port (Forward / Stop trạng thái, spinner); chỉ cho Forward khi Service có selector; Secret env "load khi bấm" thay vì kéo mọi secret; Copy luôn lấy giá trị decode.
- **Adapt**:
  - Pod card: hiển thị **restart count** + last terminated (reason, exit code, thời gian) + waiting reason (CrashLoopBackOff) trong một dòng chip; Logs/Shell/Attach là icon ngay đầu thẻ (Freelens không có); mount link sang PVC/ConfigMap/Secret.
  - Env: `valueFrom` hiển thị dạng "ConfigMap name/key" có link mở Inspector tương ứng; value ConfigMap plain nhưng Secret che `••••` có Show + **Hide**; xử lý lỗi load có Retry; hiện skeleton thay vì placeholder text.
  - Service: bảng Endpoints thêm cột Ready/Serving/Terminating, node, target Pod (link) vì Freelens thiếu; External IP link kèm port thật thay vì đoán 80/443; gom Ports lên đầu Connection.
  - Secret: tách view theo type (tls: subject/issuer/validity/SAN/fingerprint kèm màu sắp hết hạn; dockerconfigjson: registry + username, che password; SA-token: SA name/namespace) -- Freelens chỉ có cert, chi tiết [MEM]. Binary không decode: hiện "binary, N bytes" thay vì raw rác. Copy có tuỳ chọn raw/decoded.
  - ConfigMap: hiện `binaryData` (key + bytes, không render nội dung); sort key (hoặc giữ thứ tự nhưng có Filter key); giá trị lớn truncate có "Show more"/mở dock editor; cảnh báo khi cluster đổi trong lúc đang sửa (diff/"Reload").
  - Drawer: sticky header (Kind: name + toolbar) vì body dài; thêm jump-nav/anchor chip (Overview, Containers, Events...) cho Pod; lưu collapse theo `kind+section`; scroll restore theo object id (đã có ý tưởng, nên persist).
- **Avoid**: restart count bị giấu (chỉ cờ "restarted"); empty-state chỉ còn tiêu đề trơ (Containers rỗng); lỗi load thay nút làm mất khả năng retry; đoán protocol/scheme ngầm; mutate trực tiếp object trong store khi edit (#3140) -- dùng draft state riêng, cho phép Discard; ghi đè draft khi watch cập nhật.

## 9. Cập nhật CS-35 — Resource list (panel chính): bố cục, hiển thị & tương tác (Sonnet researcher, 2026-11-23)

Phạm vi: chỉ pattern, không dùng code/asset/brand. Đường dẫn tính từ `packages/core/src/renderer/components/` (viết tắt `C/`). **[SRC]** = đã đọc source `main` phiên này; **[MEM]** = từ kiến thức Lens/FreeLens, chưa xác nhận. Bổ sung cho §2, không lặp lại.

### 9.1 Khung list (frame)

| Vùng | Hành vi FreeLens | Nguồn |
|---|---|---|
| Cấu trúc | `ItemListLayout` = Header, Filters, Content (table), Footer tùy chọn. `showHeader` mặc định true | [SRC `C/item-object-list/list-layout.tsx`] |
| Title | `<h5 class="title">` kiểu "Pods", bên trái header | [SRC `header.tsx`, `workloads-pods/pods.tsx`] |
| Đếm | Không lọc: "1 item" / "N items". Có lọc: link "Filtered" + `itemsCount / allItemsCount`. Bấm link = bật/tắt panel filter (không có nút riêng) | [SRC `header.tsx`] |
| Search | `SearchInputUrl`, placeholder theo kind. Khớp bằng `createSearchMatcher` trên `searchFilters` của từng kind. Issue #2975 "Move search fields to top left" (open) cho thấy vị trí hiện tại bị chê | [SRC `search-matcher.ts`, issues] |
| Namespace | Dropdown multi-select, menu không đóng khi chọn (`closeMenuOnSelect=false`), mục đã chọn vẫn hiện trong list, **không chip**, **không nút clear**. Placeholder tóm tắt: "All namespaces" / "Namespace: x" / "Namespaces: a, b" | [SRC `C/namespaces/namespace-select-filter.tsx`] |
| Chip filter | `PageFiltersList` (chip) hiện dưới header khi có filter và `showFilters` bật; lưu qua `itemListLayoutStorage` | [SRC `list-layout.tsx`] |
| Toolbar | Không có thanh công cụ riêng. Nút xóa-nhiều chỉ xuất hiện khi có hàng được chọn (tooltip "Remove selected items (N)"). Menu ẩn/hiện cột (`ItemListLayoutVisibilityMenu`) ở header bảng | [SRC `content.tsx`] |
| Loading | Spinner giữa vùng, không có chữ | [SRC `content.tsx`] |
| Error | "Failed to load items" (mặc định, `failedToLoadMessage`) | [SRC `content.tsx`, `list-layout.tsx`] |
| Empty | Có filter mà 0 kết quả: **"No items found."** + link **"Reset filters?"**. Không filter: `<NoItems />` (không chữ cụ thể đọc được) | [SRC `content.tsx`] |
| Forbidden (403) | Không có trạng thái riêng, gộp vào "Failed to load items" (issue #2677: user thiếu quyền list CRD thì sidebar CR trống) | [SRC] suy ra |

Nhận xét: copy empty/lỗi nghèo (không phân biệt "chưa có resource", "bị cấm", "mất kết nối"); đây là chỗ k8x nên làm tốt hơn.

### 9.2 Cột theo kind

Mọi list `isConfigurable` + `tableId` (vd `workloads_pods`): user ẩn/hiện cột qua menu, lưu `userPreferencesState.hiddenTableColumns` theo `tableId` [SRC `list-layout.tsx`]. Sort bắt buộc có `tableId`, trạng thái sort lưu theo `tableId` và đồng bộ URL (`sortBy`, `orderBy`) [SRC `C/table/table.tsx`]. Click header: lần đầu tăng dần, bấm lại cột đang sort thì đảo chiều (không có trạng thái "bỏ sort"). Hàng 33px (line 17 + padding 8x2). Age sort bằng `-creationTimestamp` (mới nhất trước khi tăng dần).

| Kind | Cột (thứ tự) | Ẩn mặc định | Ghi chú sort/hiển thị |
|---|---|---|---|
| Pods | Name, Warning(icon), Namespace, Containers, Ports, CPU, Memory, Restarts, Controlled By, IP, Node, QoS, Age, Status, Logs(icon); thứ tự theo `COLUMN_PRIORITY` (Name 120 ... Status 5, Logs 0) | IP, Node, QoS | Containers = dãy brick/container (init + ephemeral), tooltip tên/state/reason/exit code; sort theo số container (kém hữu ích). CPU `toFixed(3)`, "N/A" khi thiếu metrics (sort coi như 0). Restarts = số thuần. Status = text `getStatusMessage()` + class kebab-case (màu qua CSS). Logs = icon, mở container mặc định (annotation `default-container`), multi-container chọn ở context menu |
| Deployments | Name, Namespace, Replicas, Ready, Desired, Updated, Available, Age, Conditions | Replicas | Replicas = "avail/total" (vd 2/3); Conditions = badge list cuộn ngang, search được theo text |
| StatefulSets/DaemonSets/ReplicaSets | [MEM] tương tự Deployments (Ready dạng x/y) | — | Chưa đọc source |
| Jobs | Name, Namespace, Resumed, Status, Succeeded, Completions, Parallelism, Duration, Age | — | Status badge: Complete=success, Failed/FailureTarget=error, Running=info, Suspended=warning; Duration tooltip start/completion |
| CronJobs | Name, Namespace, Schedule, Timezone, Resumed, Active, Last schedule, Age | — | Schedule "never" nếu chưa chạy, tooltip = mô tả lịch dễ đọc; Schedule/Timezone **không sort được**; Resumed = BadgeBoolean (đảo của `suspend`) |
| Nodes | Name, CPU, Memory, Disk, Pods, Instance Type, Node Group, Capacity, Roles, Taints, Version, Kernel, Internal IP, Age, Schedulable, Conditions | Pods, Instance Type, Node Group, Capacity, Kernel | CPU/Memory/Disk = progress bar usage/capacity + vạch requests, text "usage / requests", tooltip %, "N/A" khi không có metrics. Taints = số lượng, tooltip liệt kê từng taint. Roles từ label |
| Events | Type, Message, Namespace, Involved Object, Source, Count, Age, Last Seen | — | **Default sort Age** (mới nhất trước). Message của Warning có class `warning`. Involved Object = link "Kind: name" (`stopPropagation`). Message/Source không sort. Header có icon trợ giúp về giới hạn số event của store. Mode compact: 10 event + "(X of Y)" |
| Secrets | Name, Namespace, Keys, Type, Age | — | Keys = tên key nối bằng ", " trong tooltip; **không có giá trị** trong list |
| ConfigMaps/Services/Ingresses/PVC/PV/Namespaces | [MEM] Name, Namespace, (Keys / Type, ClusterIP, Ports, External IP / Hosts, Class / Status, Capacity, Storage class), Age | — | Chưa đọc source (Ingress thiếu IngressClass bị báo ở #2936) |
| CR | Name, [Namespace], printer columns của CRD, Age | — | Xem §2 |

Chung: hầu hết kind không đặt default sort tường minh (thứ tự store, thường theo tên); text bị cắt dùng `WithTooltip`; độ rộng cột kéo được qua `column-resize-storage` [SRC thư mục `C/item-object-list/column-resize-storage`]. Pods có cột **Warning**: icon `warning_amber` chỉ khi `pod.hasIssues()` và có event Warning, tooltip = message event Warning mới nhất, cần `eventStore` [SRC `pods-warning-column.injectable.tsx`]. Last Seen là duration sống (tự cập nhật) với ngày đầy đủ trong tooltip [SRC `events.tsx`].

### 9.3 Tương tác

| Hành vi | FreeLens | Nguồn |
|---|---|---|
| Click hàng | Mở drawer chi tiết (`onDetails`), hàng đang mở đánh dấu `selected`; click lần nữa toggle đóng. Không có double-click đặc biệt | [SRC `content.tsx`] |
| Checkbox | Cột checkbox đầu (header = chọn tất cả hàng không `disabled`). Bulk action thực tế **chỉ Delete** | [SRC `content.tsx`] |
| Xác nhận xóa nhiều | "Remove" + số lượng + tối đa 5 tên + ", and N more" + "?" | [SRC `content.tsx`] |
| Menu hàng | Cột cuối `renderItemMenu(item, store)` (⋮), `stopPropagation`. Nội dung: Edit (khi editable), Delete / **Force Delete** / **Force Finalize** (Pod: tùy phase, grace period, deletionTimestamp, finalizers), cộng item do extension thêm. Confirm: "{Title} {Kind} {ns/name} from {cluster}?" | [SRC `C/kube-object-menu/kube-object-menu.tsx`] |
| Action theo kind (Logs, Shell, Attach, Scale, Restart, Trigger, Cordon, Drain) | Do injectable đăng ký riêng từng kind, chưa đọc. Pods: Logs/Shell/Attach/Evict; Deployment: Scale/Restart; CronJob: Trigger; Node: Cordon/Drain/Shell | [MEM] |
| Phân quyền | **Không kiểm RBAC** trước khi hiện Edit/Delete (chỉ theo `editable`/`removable`); lỗi hiện sau khi API từ chối | [SRC `kube-object-menu.tsx`] |
| Phím | Không có điều hướng mũi tên/Enter/Space trong `table.tsx`, `list-layout.tsx`, `content.tsx` | [SRC] |
| Search | Chuỗi tự do khớp `getSearchFields()` của kind: Pods = search fields + status + podIP + node + tên/port container; Deployments = + conditions; Events = message + source + tên involved object; Nodes = role, version, IP, instance type; Secrets = + tên key. Không có cú pháp `label:`/`ns:` (labels có trong search fields) | [SRC từng kind], labels [MEM] |
| Namespace | Multi-select trong dropdown, summary bằng text; logic Ctrl/Shift nằm ở model (chưa đọc) | [SRC] |

### 9.4 Live update, virtualization, stale

- Cập nhật bằng watch của store: `subscribeStores` mặc định true; hàng tự thêm/xóa/đổi (`observer`); ô Warning của Pod chỉ re-render theo event store [SRC `list-layout.tsx`, `pods-warning-column`].
- Metrics Pods là **polling riêng**: `podStore.loadKubeMetrics()` + `setTimeout(kubeMetricsRefreshSeconds*1000)`, dọn timer khi unmount [SRC `pods.tsx`].
- Virtualization: `Table` có `VirtualList` (mặc định `virtual=false` ở Table, `true` ở `ItemListLayout`), hàng cao cố định 33px, cuộn tới `selectedItemId`; mode compact (Events trong drawer) tắt [SRC `table.tsx`, `list-layout.tsx`].
- Chỉ báo stale/mất kết nối: **không có** trong list; chỉ spinner lần đầu và "Failed to load items" [SRC].
- Perf được sửa dần: #3071 "Speed up the CronJobs list and namespace filtering on large clusters", #3066 "Index pods by owner, node and namespace in PodStore", #3068 (PVC -> Pods qua index) [SRC issues].

### 9.5 Pain points (bổ sung cho §6)

| Vấn đề | Gốc | Bài học |
|---|---|---|
| List chậm trên cluster lớn (CronJobs, Helm releases, namespace filter) | #3071, #2972, #2990 | Index theo owner/node/ns phía store; chỉ watch metadata khi đủ |
| Vị trí ô search | #2975 | Đặt search cố định, nhất quán, cạnh title |
| Cột tùy biến kiểu k9s | #2244 (open, từ §2) | Cho preset cột, lưu theo kind |
| Menu ⋮ chỉ có Edit/Delete generic, action quan trọng nằm rải rác | #2956 (xin Delete nâng cao), [MEM] | Đưa action chính ra hàng khi hover + palette |
| Sort Containers vô nghĩa, Schedule/Timezone không sort được | [SRC] | Chỉ bật sort cột có ý nghĩa; Status sort theo severity |
| Không phân biệt lỗi 403 / mất kết nối / rỗng | [SRC] | Ba trạng thái riêng, copy rõ |

### 9.6 Khuyến nghị cho k8x (Adopt / Adapt / Avoid)

| Quyết định | Pattern | Lý do |
|---|---|---|
| **Adopt** | Header: title + "N items" + "Filtered x / y" có link reset | Rẻ, rõ, thấy ngay phạm vi lọc |
| **Adopt** | Empty có filter: "No items found" + "Reset filters" | Đường thoát duy nhất khi lọc quá tay |
| **Adopt** | Ẩn/hiện cột lưu theo kind, cột phụ ẩn mặc định (IP/Node/QoS cho Pod, Replicas, Kernel) | Bảng gọn mặc định, vẫn đủ khi cần |
| **Adopt** | Sort 2 trạng thái lưu theo kind; Age mới nhất trước | Quen thuộc, ít bất ngờ |
| **Adopt** | Cột Warning (icon + tooltip event Warning mới nhất) trên Pod | Thấy lỗi mà không mở từng pod |
| **Adopt** | Search nhiều trường theo kind (status, node, IP, key name) | Khớp nhanh, không cần cú pháp |
| **Adopt** | Events: link Involved Object, Last Seen sống + tooltip ngày đầy đủ | Nhảy nhanh từ sự cố sang resource |
| **Adopt** | Secret list chỉ tên key + type, không giá trị | Khớp rule không lộ secret |
| **Adapt** | Namespace multi-select: thêm chip, nút clear, đếm đã chọn | FreeLens không chip/clear nên khó biết đang lọc gì |
| **Adapt** | Status Pod: màu + chữ + icon, sort theo severity | A11y, nhóm lỗi lên đầu |
| **Adapt** | Containers dạng brick + tooltip, thêm đếm ready x/y và sort theo ready | Sort theo số container vô dụng |
| **Adapt** | Node CPU/Mem bar usage + requests, "N/A" kèm lý do (thiếu metrics-server) | Hữu ích nhưng phải nói vì sao thiếu |
| **Adapt** | Menu ⋮ tối thiểu Edit/Delete/Logs/Shell, lọc theo RBAC (SelfSubjectAccessReview), disable kèm lý do | FreeLens không kiểm quyền, bấm rồi mới lỗi |
| **Adapt** | Bulk bar (Delete, sau này Restart/Scale), confirm liệt kê <=5 tên + "and N more", đi qua policy/approval | Bulk chỉ Delete là thiếu; mọi thao tác ghi qua policy k8x |
| **Adapt** | Ba trạng thái: rỗng thật / 403 / mất kết nối (dữ liệu stale mờ + "last updated") | FreeLens gộp thành "Failed to load items" |
| **Adapt** | Phím: mũi tên chọn hàng, Enter mở panel, Space tick, `/` focus search | FreeLens không có; IDE cần bàn phím |
| **Adapt** | Virtualization hàng cao cố định + index store theo owner/node/ns | Tránh lặp lỗi perf #3066/#3071 |
| **Avoid** | Force Finalize/Force Delete nằm cùng cấp Delete thường | Thao tác nguy hiểm cần xác nhận mạnh hơn |
| **Avoid** | Gộp mọi lỗi thành "Failed to load items" | Không đủ thông tin để hành động |
| **Avoid** | Cột sort vô nghĩa (Containers) / cột không sort (Schedule) | Gây nhầm |
| **Avoid** | Search lệch vị trí giữa màn hình (#2975) | Phá trí nhớ cơ bắp |
| **Avoid** | Logs/Shell ngầm vào "container mặc định" không báo | Multi-container phải cho chọn rõ |

Giới hạn: chưa đọc `table-row`, `filters.tsx`, list ConfigMaps/Services/Ingresses/PVC/PV/Namespaces, các injectable menu Scale/Restart/Trigger/Cordon/Drain, logic Ctrl/Shift của namespace model; các mục đó gắn [MEM].

## Nguồn chính
- https://github.com/freelensapp/freelens/tree/main/packages/core/src/renderer/components/workloads-pods (pod-details-container, pod-container-env, pod-container-port, secret-key, columns/pods-logs-button-column)
- https://github.com/freelensapp/freelens/tree/main/packages/core/src/renderer/components/network-services (service-details, service-port-component, service-details-endpoint-slices)
- https://github.com/freelensapp/freelens/tree/main/packages/core/src/renderer/components/config-secrets , .../config-maps , .../drawer , .../kube-object-menu
- https://github.com/freelensapp/freelens (README, `packages/core/src/renderer/components/...` như đã ghi từng mục)
- https://freelensapp.github.io/docs/extensions/main/kube-object-detail-items
- https://docs.k8slens.dev/ (thứ tự nhóm sidebar, mức MEM)
- https://github.com/freelensapp/freelens/issues (số issue đã nêu, lấy qua GitHub search API)
- (CS-35, §9) `C/item-object-list/{list-layout,content,header,search-matcher}.tsx`, `C/table/table.tsx`, `C/namespaces/namespace-select-filter.tsx`, `C/kube-object-menu/kube-object-menu.tsx`, `C/workloads-pods/{pods.tsx,columns/*}`, `C/workloads-deployments/deployments.tsx`, `C/workloads-jobs/jobs.tsx`, `C/workloads-cronjobs/cronjobs.tsx`, `C/nodes/route.tsx`, `C/events/events.tsx`, `C/config-secrets/secrets.tsx` (raw.githubusercontent.com); issues #2975, #3071, #3066, #3068, #2972, #2956, #2936 (GitHub issue search)
