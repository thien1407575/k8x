# Freelens — nghiên cứu UX chuyên sâu (bố cục + tương tác)

> Ngày: 2026-11-25. Tác giả: Claude Sonnet 5.5 (UI/UX researcher). Trạng thái: nghiên cứu, chưa ratify.
> Mục đích: học hỏi cách Freelens bố trí thông tin và tương tác, để nuôi CS-40 (pod CPU/MEM/Ports + row actions) và các change UI kế tiếp.
> Chỉ học **pattern và hành vi**, không sao chép mã (Freelens MIT, nhưng k8x viết lại bằng stack riêng).

## 0. Phạm vi, nguồn, quy ước

**Phạm vi.** File này bổ sung cho `freelens-ui.md`. **Không lặp lại** các phần đã có: layout tổng (xem freelens-ui.md §1), navigation/sidebar (§2), bảng/list (§3), drawer (§4), pain-points kiến trúc (§8), điểm đáng lấy (§9). Ở đây đi sâu vào 8 chủ đề: action catalogue, pod list, dock, port-forward, feedback/state, overview, navigation/productivity, create/Helm.

**Nguồn.**
- Freelens: repo `freelensapp/freelens`, nhánh `main`, đọc mã trong `packages/core/src/renderer/components/` (viết tắt `RC/`). Đã đọc trực tiếp.
- k8x: repo này (`ui/src/...`), đọc trực tiếp, ký hiệu [K8X].

**Chú giải độ tin cậy.**
- `[SRC path]` — đã đọc mã nguồn tại path đó (tương đối `RC/` với Freelens).
- `[K8X path]` — đã đọc mã k8x.
- `[MEM]` — nhớ/suy luận, **chưa kiểm chứng**.

**So sánh với k8x:** **Có** / **Một phần** / **Chưa có**.

**Đính chính freelens-ui.md.** Mục #717 ("không sort theo metric") đã lỗi thời: cột CPU và Memory của pod list có sort (NaN → 0) [SRC workloads-pods/pods.tsx]. Không dùng #717 để biện minh cho việc bỏ sort metric ở k8x.

**Chưa đọc (ghi rõ để không ngộ nhận):** trang node details, view Helm install/upgrade, hotbar, add-cluster, preferences UI, menu ServiceAccount/IngressClass, UI dropdown của column-menu. Phần k8x chưa đọc: tab context menu và fullscreen của `DockHeader`, việc logs preferences có persist không, nút logs download, hệ thống toast.

---

## 1. Danh mục action theo kind (per-kind action catalogue)

### 1.1 Kiến trúc

`KubeObjectMenu` phục vụ **cả** menu `⋮` ở hàng list **lẫn** toolbar của drawer — cùng một component, cùng một tập item [SRC kube-object-menu/kube-object-menu.tsx].

- Mỗi kind đăng ký item riêng qua `kubeObjectMenuItemInjectionToken` với `{kind, apiVersions, Component, enabled, orderNumber}`; menu `sortBy(orderNumber)` tăng dần [SRC kube-object-menu/kube-object-menu-items.injectable.ts].
- Thứ tự hiển thị: **item riêng của kind → Edit → Delete**. Generic còn có Force Delete và Force Finalize (khi cần) [SRC kube-object-menu-items.injectable.ts].
- **Không có kiểm tra RBAC**: item luôn hiện; lỗi chỉ lộ ra khi API từ chối [SRC kube-object-menu.tsx].
- `hideDetails()` chạy trước khi Delete/Edit: đóng drawer rồi mới mở dialog/tab [SRC kube-object-menu.tsx].
- Confirm xoá: "Delete {Kind} {ns/name} from {cluster}?" — có tên cluster trong câu [SRC kube-object-menu.tsx].

**So với k8x:** `RowMenu` [K8X ui/src/components/list/RowMenu.tsx] có RBAC qua `access.get` (denied → `aria-disabled` + `row-menu-reason-*`; notApplicable → ẩn). Đây là **hơn** Freelens. Một phần: k8x chưa dùng chung một menu cho hàng + drawer (Inspector có nút riêng).

### 1.2 Bảng item theo kind

| Kind | Item (theo thứ tự order) | Icon / ghi chú | Confirm |
|---|---|---|---|
| Pod | Attach (1), Shell (2), Logs (3) | `pageview`, svg `ssh`, `subject`; Shell chỉ container đang chạy | Không |
| Deployment | Logs, Scale (30), Restart | `open_with`, `autorenew` | Restart: có ("restart <kind> name?") |
| StatefulSet | Logs, Restart (30) | | Restart: có |
| DaemonSet | Logs, Restart (30) | | Restart: có |
| ReplicaSet | Logs, Scale (40) | | Không |
| Job | Logs, Suspend/Resume (20) | | Không |
| CronJob | Trigger, Suspend/Resume (20) | Trigger = tạo Job từ template | Không |
| Node | Shell (1), Cordon/Uncordon, Drain | chạy `kubectl` trong tab terminal mới | Drain: có ("Drain Node"); Cordon: **không** |
| ServiceAccount | (order 10) — chưa đọc chi tiết | | [MEM] |
| Helm release | Rollback (chỉ khi revision > 1), Upgrade, Remove | | Rollback/Remove: có |
| Port forward | Open, Edit, Stop/Start, Remove | xem §4 | Remove: [MEM] |
| Service, ConfigMap, Secret, PVC, Namespace | chỉ Edit + Delete | **Suy luận** (không thấy file menu riêng), chưa chứng minh | Delete: có |

Nguồn: [SRC workloads-pods/pod-menu*, workloads-deployments/*menu*, workloads-statefulsets, daemonsets, replicasets, jobs, cronjobs, nodes/*menu*, helm-releases/*, port-forwards/*]. orderNumber: Node 1; Pod attach 1/shell 2/logs 3; ServiceAccount 10; Job & CronJob 20; Deployment/StatefulSet/DaemonSet 30; ReplicaSet 40.

### 1.3 Chi tiết đáng học

- **Pod multi-container**: Shell/Logs/Attach thành **SubMenu** liệt kê container; container mặc định ghi " (default)" và có status brick (running/waiting/terminated) cạnh tên [SRC workloads-pods/pod-menu-*]. Pod một container: bấm thẳng.
- **Shell chỉ cho container đang chạy** (không hiện container terminated) — tránh lỗi exec [SRC pod-shell menu].
- **Restart có confirm văn bản**: "Are you sure you want to restart <kind> **name**?" (tên in đậm) [SRC workloads-deployments restart].
- **Cordon không confirm, Drain có confirm**: phân biệt theo mức phá huỷ (cordon hoàn tác tức thì).
- **Node action = kubectl trong terminal tab**: không dùng API trực tiếp; người dùng thấy output và có thể Ctrl+C. Đổi lại: phụ thuộc kubectl, khó kiểm soát/audit.

### 1.4 So sánh k8x

| Item | Freelens | k8x hiện tại | Trạng thái |
|---|---|---|---|
| Open | (click hàng) | `open` luôn có [K8X RowMenu.tsx] | Có |
| Copy name | không thấy | `copyName` luôn có | Có (hơn) |
| Logs từ menu hàng | Có | Chỉ trong Inspector / container card [K8X InspectorView.tsx] | Chưa có (ở row menu) |
| Shell từ menu hàng | Có (+submenu) | Inspector header `onShell`; `PodExecPicker` | Một phần |
| Attach | Có | Không | Chưa có (P3) |
| Port forward từ menu hàng | Không (nằm ở drawer) | Inspector | Chưa có (ở row menu) |
| Restart | Có + confirm | `restart` (apps workloads) | Có |
| Scale | Có | `scale` (Deployment, StatefulSet) | Có (Freelens có thêm ReplicaSet) |
| Cordon/Uncordon | Có | Có | Có |
| Drain | Có | Không | Chưa có (P3, Zone B) |
| Suspend/Resume Job/CronJob, Trigger | Có | Không | Chưa có (P3, Zone B) |
| Helm Rollback/Upgrade/Remove | Có | [MEM] chưa đọc | Chưa rõ |
| Delete + typed confirm | confirm thường | typed `delete` (#40) | Có (hơn) |
| Edit | Có (mở tab dock) | `ManifestEditor` | Có |

---

## 2. Pod list chi tiết

(Xem freelens-ui.md §3 cho cơ chế bảng chung; ở đây chỉ phần riêng của pod.)

### 2.1 Cột, priority, mặc định

Priority = độ ưu tiên giữ cột khi bảng hẹp (cao hơn → giữ lại lâu hơn) [SRC workloads-pods/pods.tsx].

| Cột | Priority | Mặc định | Ghi chú |
|---|---|---|---|
| Name | 120 | hiện | |
| Warning | 100 | hiện | icon; tooltip = event Warning mới nhất |
| Namespace | 90 | hiện | |
| Containers | 80 | hiện | "bricks" + rich tooltip |
| Ports | 75 | hiện | `containerPort` nối ", " hoặc "-"; tooltip `name:port/PROTO` |
| CPU | 70 | hiện | "N/A" nếu NaN, ngược lại `toFixed(3)` |
| Memory | 60 | hiện | không guard NaN [MEM — chưa xác minh hành vi hiển thị] |
| Restarts | 50 | hiện | |
| Controlled By (Owners) | 40 | hiện | |
| IP | 35 | **ẩn** | |
| Node | 30 | **ẩn** | |
| QoS | 20 | **ẩn** | |
| Age | 10 | hiện | |
| Status | 5 | hiện | |
| Logs | 0 | hiện | icon "View Logs" mỗi hàng |

`defaultHiddenTableColumns = ["ip","node","qos"]`.

### 2.2 Hành vi đáng học

- **Ports**: sort theo port đầu tiên, **searchable** (gõ 8080 lọc ra pod); tooltip cho tên + protocol [SRC pods.tsx].
- **CPU/Memory sortable**, NaN ánh xạ về 0 → pod không có metric nằm cuối khi sort giảm. Không cột nào biến mất khi thiếu metric — chỉ hiện "N/A" (CPU) [SRC pods.tsx].
- **Containers bricks**: mỗi container một ô nhỏ màu theo state; hover ra tooltip giàu (tên, image, state, reason) [SRC pod-containers brick].
- **Warning column**: một icon nếu pod có event Warning; tooltip là message event mới nhất — người dùng thấy sự cố **không cần mở drawer**.
- **Logs column**: icon per-row mở logs container mặc định, 1 click — đường tắt phổ biến nhất của người vận hành.
- **Hidden columns** lưu theo `tableId` trong user preferences; default (ip/node/qos) chỉ áp dụng khi **chưa có config** [SRC list-layout.tsx ~208-210]. Nghĩa là: người dùng bật Node một lần thì không bị reset.
- **Metrics refresh** theo `kubeMetricsRefreshSeconds` (cấu hình) [SRC].

### 2.3 So sánh k8x

[K8X ui/src/lib/table/podColumns.ts]: `POD_COLUMN_IDS = status, name, namespace, ready, restarts, cpu, mem, node, ip, age`; `name` không ẩn được; `PodColumnState {hidden, widths}` theo tab; resize 48–640 (phím 16/64). [K8X PodsTable.tsx]: `BASE_COLUMNS = Status, Name, Ready, Restarts, Node, IP, Age`; CPU/MEM thêm theo `effectiveUsage?.sortable`.

| Mục | Freelens | k8x | Trạng thái |
|---|---|---|---|
| Ports column | Có | Không | **Chưa có** |
| CPU/MEM column | Luôn có trong menu | Chỉ liệt kê khi `usagePossible` [K8X App.tsx ~4815] | Một phần |
| Header CPU/MEM | "CPU", "Memory" | "CPU (metrics-server)" dài [K8X podColumns.ts] | Một phần |
| Sort metric | Có | Có (`sortable`) | Có |
| Containers bricks | Có | Ready `n/m` | Một phần |
| Warning icon | Có | Status/Inspector | Chưa có (cột) |
| Logs icon column | Có | Không | **Chưa có** |
| QoS, Controlled By | Có | Không (QoS có trong Inspector) | Chưa có (cột) |
| Default-hide Node/IP/QoS | Có | Node/IP hiện mặc định [MEM] | Một phần |
| Hidden persist theo bảng | Có | Có (per tab + `columnPrefs.ts`) | Có |
| Resize cột bàn phím | [MEM] | Có | Có |
| Virtualisation | [MEM] | Có (đã làm) | Có |

### 2.4 Bộ cột đề xuất cho k8x (nuôi CS-40)

```
Mặc định hiện :  Status | Name | Namespace | Ready | Restarts | CPU | MEM | Ports | Age | [Logs] | ⋮
Mặc định ẩn   :  Controlled By | Node | IP | QoS | Containers(bricks) | Warning
```

Nguyên tắc:
1. **CPU/MEM luôn có mặt trong menu Columns**, kể cả khi chưa có metrics-server: ô hiện "N/A" + tooltip "metrics-server không khả dụng" (thay vì biến mất khiến người dùng không biết tính năng tồn tại). Header rút gọn "CPU" / "MEM"; nguồn ghi ở tooltip header.
2. **Ports** mới: tooltip `name:port/PROTO`, sort theo port đầu, nằm trong search.
3. **Node/IP/QoS ẩn mặc định**, chỉ áp dụng khi chưa có cấu hình lưu (không ghi đè lựa chọn người dùng).
4. `Logs` icon column theo #57 (icon-only, `aria-label`, `title`, vùng bấm ≥ 24px).
5. Zone C (chỉ UI) — Ports lấy từ spec container đã có trong dữ liệu pod; không cần IPC mới [MEM: cần xác nhận field `containers[].ports` đã nằm trong payload list].

---

## 3. Dock: logs, shell, edit, lifecycle

(Layout dock tổng quát: xem freelens-ui.md §1.)

```
+--------------------------------------------------------------+
| ═══ (anchor kéo)                                             |
| [Terminal: node-1] [Logs: web-0] [Edit: deploy/web] [+] [ ⌄ ]|
|--------------------------------------------------------------|
|  nội dung tab                                                |
+--------------------------------------------------------------+
```

### 3.1 Dock và tab

- **Anchor resize**: kéo xuống dưới ngưỡng min thì dock **đóng** (không kẹt ở chiều cao nhỏ) [SRC dock/dock.tsx].
- Menu "+" chỉ có **Terminal** và **Create resource** (Logs/Edit mở từ ngữ cảnh) [SRC dock/dock-tab-*].
- Phím tắt: `Shift+Esc` (toggle dock), `Ctrl+W` (đóng tab), `Ctrl+.` / `Ctrl+,` (tab kế/trước) [SRC dock/dock.tsx].
- Tab context menu: Close all / others / left / right; **middle-click đóng tab**; tooltip hiện sau 700 ms [SRC dock/dock-tab.tsx].
- **So k8x**: `DockHeader` [K8X components/shell/DockHeader.tsx] — tab context menu, middle-click, fullscreen **chưa kiểm chứng** [MEM]. Shortcut `Ctrl+W` cần kiểm tra xung đột với cửa sổ Tauri.

### 3.2 Terminal

- Tự **re-fit** khi dock đổi kích thước [SRC dock/terminal.tsx].
- Khi **mất kết nối**, một `reaction` **đóng tab** — đồng nghĩa icon "Restart session" hiển thị nhưng thực tế không dùng được vì tab đã biến mất. Người dùng mất scrollback ngay lúc cần đọc lỗi cuối. **Avoid.**
- **So k8x**: `TerminalView` + `PodExecPicker`. Safe cluster (#55) chặn shell/exec và terminal. Hướng tốt hơn: giữ tab ở trạng thái **Disconnected** (scrollback còn), nút **Reconnect**. P2.

### 3.3 Logs

Thanh công cụ và hành vi [SRC dock/logs/*]:
- **Resource selector** (pod → container; "all containers" với pod nhiều container).
- **Search**: debounce 250 ms, `Enter` / `Shift+Enter` nhảy kết quả, hiện đếm "n/m".
- **Follow** + nút **To bottom** hiện khi cuộn lên.
- Checkbox: **timestamps**, **wrap**, **previous container**.
- **Download** dropdown: *Visible lines* hoặc *All logs*.
- Lấy log tiếp bằng **polling 10 s** với `sinceTime` (không phải stream thật).
- **Lỗi hiển thị inline trong thân log** (không toast) — ngữ cảnh đúng chỗ.

**So k8x:** `LogsView` có search `/`, Enter/Shift+Enter, Esc, End, **stream** thật, virtual list [K8X LogsView]. Hơn Freelens ở stream + virtual. Thiếu/chưa rõ: previous container [MEM], download Visible/All [MEM], timestamps/wrap persist [MEM].

### 3.4 Edit (YAML)

- Nút: **Cancel / Save / Save & Close**.
- Save áp **JSON patch**, **không có xử lý conflict** (last-writer-wins) — ghi đè thay đổi của người khác âm thầm. **Avoid.**
- Resize pod phải Save riêng (in-place resize là subresource).
- Toast: "<Kind> name updated." / "Failed to save resource: …" [SRC dock/edit-resource].

**So k8x:** `ManifestEditor` có dry-run, diff, confirm, SSA; `ManifestConflicts` xử lý xung đột [K8X Yaml]. **Hơn hẳn** — giữ nguyên (P1: không hạ cấp theo Freelens).

### 3.5 Create resource

- Select **template**, YAML **multi-document**, toast **per-resource** kèm link mở resource, lỗi → nút bị disable [SRC dock/create-resource]. Xem thêm §8.

| Mục | Trạng thái k8x |
|---|---|
| Resize anchor + đóng khi kéo thấp | [MEM] |
| Tab context menu / middle-click | Chưa rõ |
| Terminal giữ scrollback khi disconnect | Chưa có (đề xuất) |
| Logs search/follow | Có |
| Logs download/previous | Chưa rõ |
| Edit dry-run + diff + conflict | Có (hơn) |

---

## 4. Port-forward đầu-cuối

### 4.1 Luồng của Freelens

```
Pod drawer > Ports
  [8080/TCP] <- click chữ: QUICK FORWARD (localPort 0 = ngẫu nhiên,
  |             predictProtocol http/https, mở browser khi Active)
  [Forward...] <- nút: mở DIALOG
        Address [127.0.0.1]  Local port [Random]
        [ ] https   [x] Open in Browser      ( Start / Modify )
```
[SRC workloads-pods/pod-container-port.tsx]

- **Click chữ port = forward nhanh**; nút "Forward..." mới mở dialog. Hai mức: nhanh cho 90% trường hợp, đầy đủ cho phần còn lại.
- Dialog: Address, Local port (placeholder "Random"), https, Open in Browser, nút Start/Modify.
- **Lần forward đầu tiên** của người dùng: toast thành công có link "Go to Port Forwarding" (10 s). Lỗi: toast "Check Port Forwarding" [SRC port-forward/*].
- Trang **Port Forwards**: bảng `port_forwards`, 8 cột; `?forwardport=` mở drawer chi tiết [SRC port-forwards/*].
- Store: **persist** vào storage; khi khởi động **tự chạy lại** forward trạng thái Active, forward Disabled được nạp nhưng không chạy.
- **Thông điệp lỗi nêu hai nguyên nhân khả dĩ** (ví dụ port đã bị dùng / pod không sẵn sàng) thay vì một lỗi chung chung.
- Menu mỗi forward: Open, Edit, Stop/Start, Remove.

### 4.2 So sánh k8x

[K8X] `PortForwardDialog` (inline, không modal; radio remote-port từ container chính + "other"; local port trống = any; validate 1024–65535; `IpcError` có Retry), `PortForwardBadge` (chip "Forwards N", ẩn ở 0), `PortForwardList` (Copy address, Stop, Dismiss, byte counters), `ServicePortPopover`.

| Mục | Freelens | k8x | Trạng thái |
|---|---|---|---|
| Quick-forward (click chữ port, localPort 0) | Có | CS-39 amend: có kế hoạch | Chưa có (đang plan) |
| Dialog đầy đủ | Có | Có (hơn: radio, validate, Retry) | Có |
| Open in Browser | Có | [MEM] | Chưa rõ |
| Trang quản lý forward | Có (bảng + drawer) | Badge + List | Một phần |
| Persist + auto-restart | Có | Không [MEM] | Chưa có |
| Toast hướng dẫn lần đầu | Có | Không | Chưa có |
| Lỗi nêu 2 nguyên nhân | Có | `IpcError` + Retry | Một phần |
| Forward Service | [MEM] | `ServicePortPopover` | Có |
| Byte counters, Copy address | Không | Có | Có (hơn) |

**Lưu ý chính sách:** safe cluster (#55) **vẫn cho** port-forward; auto-restart khi khởi động phải qua kiểm tra policy/context (agent không đổi context, #34) — **Zone A/B**, cần security-reviewer nếu làm.

---

## 5. Pattern feedback và trạng thái

| Tình huống | Freelens | Nhận xét / k8x |
|---|---|---|
| Hành động thành công | Toast ngắn, đôi khi có link (Create: link tới resource; Port-forward lần đầu: link trang) [SRC notifications/*] | k8x: **chưa thấy hệ thống toast chung**, `role="status"`/`role="alert"` rải inline trong `App.tsx` [K8X] — **Chưa có** (thống nhất) |
| Lỗi hành động | Toast lỗi "Failed to …: <msg>" | Inline |
| Lỗi tải dữ liệu list | Icon cảnh báo cạnh tiêu đề, tooltip = `loadErrors` [SRC workloads-overview] | Banner/inline [MEM] |
| Lỗi trong ngữ cảnh | Logs: lỗi **trong thân** log | Phù hợp |
| Đang tải | Spinner cho tới khi nodes/events nạp xong (Cluster overview) | Skeleton [MEM] |
| Trống | Văn bản theo scope: "None in any namespace" / "None in this namespace" / "None in these namespaces" [SRC workloads-overview] | k8x: empty-state CTA (#57) — thêm **scope-aware copy** (P2) |
| Command palette lỗi | chỉ `console.error` (người dùng không biết) | **Avoid** |
| Xác nhận nguy hiểm | confirm văn bản có tên cluster | k8x: typed `delete` (hơn) |

**Học:**
1. Toast cho kết quả **bất đồng bộ không gắn vị trí** (tạo, forward), inline cho lỗi **gắn ngữ cảnh** (logs, form).
2. Toast thành công kèm **link tới đối tượng** vừa tạo.
3. Văn bản trống **biết scope** (all/one/many namespace).
4. **Lỗi nạp một phần** hiện như icon + tooltip, không chặn nội dung đã có.
5. Tránh nuốt lỗi (`console.error` only).

**Đề xuất k8x:** một `useToast`/region `aria-live` chung (Zone C), thay các `role=alert` rải rác — P2, M.

---

## 6. Phân cấp thông tin ở các Overview

### 6.1 Cluster overview

```
[spinner cho tới khi nodes + events sẵn sàng]
  Không có metrics : chỉ ClusterIssues
  Có metrics       : các khối (order-numbered) CPU/Mem/Pods... -> rồi ClusterIssues
```
[SRC cluster-overview/*]

- Lấy được: **sự cố đứng sau số liệu** khi có metrics nhưng **là thứ duy nhất** khi không có; trang không bao giờ trống.
- Khối đăng ký theo `orderNumber` → mở rộng được.

### 6.2 Workloads overview

```
Workloads      [!]loadErrors tooltip        [Namespace v]
+--------+ +--------+ +--------+ ...
| Pods   | | Deploy | | Sts    |   mỗi thẻ: tổng + thanh trạng thái
| 12     | | 5      | | 2      |
| ▮▮▮▯   | |        | |        |
+--------+ +--------+ +--------+
```
[SRC workloads-overview/*]

- Header: tiêu đề + icon cảnh báo (tooltip `loadErrors`) + bộ lọc Namespace.
- **Thứ tự trạng thái cố định**: running, scheduled, succeeded, complete, pending, suspended, terminating, finalizing, terminated, unknown, failed, evicted; **3 tông**: healthy / neutral / failing. Thứ tự ổn định → mắt quen vị trí, không "nhảy".
- Empty text theo scope (xem §5).

### 6.3 So sánh k8x

| Mục | Trạng thái |
|---|---|
| Cluster overview không rỗng khi thiếu metrics | [MEM] chưa kiểm |
| Issues-first khi không có metrics | [MEM] |
| Thẻ workload có status bar thứ tự cố định + 3 tông | Chưa có (P2) |
| Icon `loadErrors` cạnh tiêu đề | Chưa có (P2) |
| Lọc namespace ở header overview | Một phần |

**Đề xuất:** dùng đúng bảng thứ tự + 3 tông làm token chung cho Pods/Deployments (Zone C, S–M).

---

## 7. Điều hướng và năng suất

- **Command palette**: `Shift+Ctrl/Cmd+P`; react-select với menu luôn mở; placeholder "Type a command or search…"; lọc theo `isActive(context)` (lệnh chỉ hiện khi hợp ngữ cảnh); `Esc` đóng; lỗi chỉ `console.error` [SRC command-palette/*].
  - k8x: `CommandPalette` `Ctrl+Shift+P`, tiền tố `>` và `:`, `CheatSheet` (`?`, ghi chú migrate từ k9s) [K8X]. **Hơn** (prefix, cheat-sheet). Học: `isActive(context)` — lọc lệnh theo ngữ cảnh (P2).
- **Welcome page**: danh sách item từ registry [SRC welcome/*]. k8x: [MEM].
- **Status bar**: registry trái/phải [SRC status-bar/*]. k8x: statusbar có `PortForwardBadge` — **Có**.
- **Preferences**: cây application, editor, kubernetes, personalization, proxy, terminal [SRC preferences/*]. k8x: [MEM], chưa đọc.
- Học: **một registry** cho command/statusbar/menu giúp mở rộng — nhưng cái giá (DI `@ogre-tools/injectable`, MobX) chính là pain-point ở freelens-ui.md §8; k8x chỉ nên lấy ý tưởng "đăng ký theo ngữ cảnh", không lấy cơ chế.

---

## 8. Create / apply resource và Helm

**Create** (Freelens): tab dock, select **template**, YAML **multi-document**, apply từng tài liệu, toast **mỗi resource** kèm link, lỗi → disable nút [SRC dock/create-resource].

**Helm** (Freelens): menu release: Rollback (chỉ khi `revision > 1`), Upgrade, Remove. Màn hình install/upgrade **chưa đọc** [MEM].

| Mục | k8x |
|---|---|
| Apply nhiều tài liệu | `ApplyDocuments` — **Có** |
| Dry-run + diff trước khi apply | `ManifestEditor` — **Có (hơn)** |
| Xử lý conflict SSA | `ManifestConflicts` — **Có (hơn)** |
| Template chọn sẵn | Chưa có (P3, Zone C) |
| Toast per-resource + link | Chưa có (gắn với §5) |
| Helm release actions | Chưa rõ; nếu làm = Zone B (đụng cluster ghi) |

Học: Rollback **ẩn khi `revision == 1`** (không đưa hành động vô nghĩa) — tương đương `notApplicable` của k8x `RowMenu`.

---

## 9. Khuyến nghị cho k8x

### 9.1 Bảng Adopt / Adapt / Avoid

Ưu tiên P1 (làm trong CS-40/kế tiếp) – P3. Size S/M/L. Zone C = chỉ UI; B = cần backend/IPC.

| # | Quyết định | Nội dung | P | Size | Zone |
|---|---|---|---|---|---|
| 1 | Adopt | Cột **Ports** (tooltip `name:port/PROTO`, sort, searchable) | P1 | S | C |
| 2 | Adapt | CPU/MEM luôn trong menu Columns; "N/A" + tooltip khi thiếu metrics; header ngắn | P1 | S | C |
| 3 | Adopt | Mặc định ẩn Node/IP/QoS, chỉ khi chưa có cấu hình lưu | P1 | S | C |
| 4 | Adapt | Row menu pod: Logs, Shell, Port forward, Open, Copy name, Delete (icon-first #57) | P1 | M | C |
| 5 | Adopt | Cột **Logs** icon mở container mặc định | P1 | S | C |
| 6 | Adopt | Submenu per-container với "(default)" + status brick | P1 | M | C |
| 7 | Adapt | Quick-forward: click chữ port, `localPort 0`, mở browser khi Active (CS-39) | P1 | M | B |
| 8 | Avoid | Edit last-writer-wins; **giữ** dry-run + diff + conflict | P1 | — | C |
| 9 | Adopt | Cột Containers bricks, Controlled By, QoS (ẩn mặc định) | P2 | M | C |
| 10 | Adapt | Cột Warning (icon + tooltip event mới nhất) | P2 | M | B |
| 11 | Adopt | Thẻ workload: thứ tự trạng thái cố định + 3 tông; empty text theo scope; icon `loadErrors` | P2 | M | C |
| 12 | Adapt | Terminal: tab **Disconnected** + Reconnect thay vì auto-close | P2 | M | C |
| 13 | Adapt | Toast/aria-live region chung, link tới resource vừa tạo | P2 | M | C |
| 14 | Adopt | Command palette lọc theo `isActive(context)` | P2 | S | C |
| 15 | Avoid | Nuốt lỗi chỉ `console.error` | P2 | S | C |
| 16 | Adapt | Toast hướng dẫn lần port-forward đầu tiên | P3 | S | C |
| 17 | Adapt | Persist + auto-restart forward (qua policy/context) | P3 | L | B (Zone A review) |
| 18 | Adopt | Drain; Suspend/Resume Job/CronJob; Trigger CronJob | P3 | L | B |
| 19 | Adopt | Chọn template khi Create | P3 | S | C |
| 20 | Avoid | Kiểm tra quyền kiểu "không RBAC" của Freelens — **giữ** `access.get` của k8x | — | — | C |

Mọi action ghi phải tôn trọng **safe cluster (#55)**: Shell/exec ở row menu hiển thị `aria-disabled` + lý do (không ẩn), port-forward vẫn cho.

### 9.2 Row menu pod đề xuất (concrete)

Icon-first theo #57 (icon-only, `aria-label` + `title`, vùng bấm ≥ 24px); chữ chỉ cho Delete (destructive). Thứ tự theo tần suất dùng:

```
⋮  (row-menu-trigger)
 ├─ [≡]  Logs                 ▸ container submenu: "app (default)" ● running, "sidecar" ● running
 ├─ [>_] Shell                ▸ container submenu (chỉ container đang chạy)
 │                              safe cluster: aria-disabled + lý do "Safe cluster: shell bị chặn"
 ├─ [⇄]  Port forward         ▸ danh sách port khai báo: "8080/TCP http" (quick-forward, localPort 0)
 │                              + "Forward..." mở dialog
 ├─ [↗]  Open                 (mở Inspector)
 ├─ [⧉]  Copy name
 └─ Delete                    (chữ, destructive; confirm typed `delete` #40)
```

Quy tắc:
1. Pod một container: Logs/Shell bấm thẳng, không submenu.
2. Container không chạy: không hiện trong submenu Shell; vẫn hiện ở Logs (kèm brick trạng thái, hỗ trợ "previous").
3. Pod không khai báo port: ẩn mục Port forward (`notApplicable`).
4. RBAC: `denied` → `aria-disabled` + `row-menu-reason-*`; `notApplicable` → ẩn (cơ chế sẵn có).
5. Testid: `row-menu-logs`, `row-menu-shell`, `row-menu-portforward`, tiếp nối `row-menu-<action>`.
6. Đóng drawer trước khi mở dock (học `hideDetails()`)? **Không**: k8x Inspector có thể giữ nguyên; chỉ mở tab dock (Adapt).

Thêm một cột **Logs icon** trong hàng (trùng chức năng item đầu menu, đúng cách Freelens làm).

### 9.3 Đề xuất change tiếp theo

1. `cs40-pod-columns` — Ports + CPU/MEM luôn có trong Columns + header ngắn + default-hide Node/IP/QoS (Zone C, S–M).
2. `cs40-pod-row-actions` — row menu pod (Logs/Shell/Port forward/Open/Copy/Delete) + cột Logs icon + submenu container (Zone C, M).
3. `cs-quick-forward-row` — quick-forward từ row/submenu, nối CS-39 (Zone B nếu cần IPC mới, M).
4. `cs-workload-status-cards` — thẻ trạng thái thứ tự cố định + 3 tông + empty text theo scope + `loadErrors` (Zone C, M).
5. `cs-toast-region` — toast/aria-live chung + link tới resource (Zone C, M).
6. `cs-terminal-reconnect` — tab Disconnected + Reconnect, giữ scrollback (Zone C, M).

---

## 10. Các khẳng định [MEM] chưa kiểm chứng (ảnh hưởng CS-40)

1. Memory trong pod list của Freelens không guard NaN — hiển thị thực tế chưa xác minh.
2. Payload list pod của k8x đã có `containers[].ports` hay chưa (quyết định Ports là Zone C thuần hay cần B).
3. Cột Node/IP của k8x hiện hiện mặc định hay ẩn (đã đọc `BASE_COLUMNS` có Node, IP; chưa xác nhận default ẩn).
4. Dock tab context menu / middle-click / fullscreen của k8x.
5. Logs của k8x: previous container, download Visible/All, persist timestamps/wrap.
6. Menu Service/ConfigMap/Secret/PVC/Namespace của Freelens chỉ Edit + Delete: **suy luận**, chưa chứng minh.
7. Hệ thống toast của k8x: chỉ không thấy dùng chung, chưa tìm kỹ.
8. Node details page, Helm install/upgrade, hotbar, add-cluster, preferences UI của Freelens: chưa đọc.
