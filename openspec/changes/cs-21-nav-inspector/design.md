# cs-21-nav-inspector — Sidebar điều hướng + Inspector mọi kind

- Zone: **C** cho 21-0 / 21-1 / 21-2a / 21-2c; **B** cho 21-2b (tách riêng, `crates/k8x-kube/*` + `crates/k8x-app/src/*`). Không Zone A.
- Implementer: 21-0/1/2a/2c → OpenCode (Qwen; escalation Sonnet subagent `implementer` sau 2 lần CI đỏ hoặc khi nối `App.tsx` làm vỡ test `App.*.test.tsx` cũ). 21-2b → Claude Sonnet viết Rust + `security-reviewer`.
- New dependencies: NONE (không YAML parser ở UI — đó là lý do có 21-2b).

## Context

Phản hồi maintainer: không có điều hướng theo loại resource, Inspector chỉ có cho pods (chỉ Enter), kind khác không có Inspector. Pattern tham chiếu: FreeLens (`docs/vi/research/freelens-ui.md`) — chỉ layout; token/icon/copy của k8x. Ràng buộc: activity model (pin `clusterId`+`namespace`, CS-18a), mọi điều hướng đi qua command registry (CS-16a) với `source: "menu"`, DECISIONS #34 (không lệnh nào mang cluster/context), #36 (SVG), #28 (design gate: `feature.md`/`ui-ux.md`/`design-review.md` trước khi code).

## Nguyên tắc chung

- Không đổi chữ ký IPC có sẵn; không lệnh registry mới (xem Q-toggle trong proposal); không `bindings.ts` thay đổi ở slice Zone C.
- Dữ liệu cluster = text; `Icon` SVG `aria-hidden`; màu chỉ qua token.
- Mọi prop mới của component có sẵn là **tuỳ chọn**; vắng mặt ⇒ hành vi cũ (test cũ xanh không sửa).

---

## 21-0 Demo fixtures (Zone C)

Mục tiêu: build web (`pnpm build` + `pnpm preview`, `isMockMode()` ⇒ `!isTauri()` hoặc `VITE_K8X_MOCK=1|true`) hiện dữ liệu thật-giống cho mọi màn hình CS-21.

**Frozen:** `ui/src/lib/mock/demo.ts` (stub đã commit `[red]`) — `DEMO_GVRS` (22 kind), `demoDiscovery()`, `demoTable(gvr)`, `demoManifest(ref)`, `demoEvents(ns, kind, name)`. Test `demo.test.ts` ghim: mọi `DEMO_GVRS` có entry listable; nhóm core/apps/batch/networking.k8s.io/rbac.authorization.k8s.io/storage.k8s.io/cert-manager.io; bảng có cột 0 `format:"name"`, `cells.length === columns.length`, kind namespaced có hàng ở ≥ 2 namespace, cluster-scoped `namespace:null`; manifest YAML cho **mọi** hàng, `kind` khớp discovery; **Secret mask đúng như backend** (`data`/`stringData` mọi value = `<masked>`, `masked:true`, `editable:false`); events có cả Normal và Warning, mới nhất trước; không IP ngoài `10.0.x.x`, không URL ngoài `example.com|org|.svc|.local`, không mẫu credential; deterministic.

**Implementer được làm:** tạo `ui/src/lib/mock/*.ts` (tách theo kind-group cho gọn), nối **chỉ các nhánh mock** trong `ui/src/lib/api.ts` (`discoverResources`, `listResourceTable`), `ui/src/lib/manifest/manifest.ts` (`viewManifest` mock) và thêm mock cho lệnh events mới khi 21-2b có (21-0 chỉ tạo `demoEvents`; nối vào IPC ở 21-2c). **Không** đổi nhánh Tauri; luật B14/L3 (`isMockMode`) giữ nguyên; `demo.ts` không đọc env/`window`, không import `@tauri-apps/*`.
**Ràng buộc test cũ:** `MOCK_DISCOVERY`/`MOCK_TABLES`/`MOCK_PODS` bị test cũ ghim ⇒ demo là **lớp superset** (thêm, không đổi giá trị cũ). Nếu một test cũ xung đột ⇒ dừng, escalate planner (không sửa test). Bảng pods demo vẫn từ `MOCK_PODS`.

**Demo discovery flag (spec-owner ruling B, 2026-11-16 — thay phương án "append vào `MOCK_DISCOVERY`" đã rút):** test giữ `MOCK_DISCOVERY` nguyên vẹn. Nhánh mock của `discoverResources()` (trong `isMockMode()`) trả `demoDiscovery()` **chỉ khi** `import.meta.env.VITE_K8X_DEMO` đúng `"1"` hoặc `"true"` (so sánh chính xác, phân biệt hoa/thường); ngược lại trả `structuredClone(MOCK_DISCOVERY)` như cũ. Cờ chỉ được đọc BÊN TRONG nhánh `isMockMode()` đó, không bao giờ đổi `isMockMode()` và không ảnh hưởng build Tauri thật (cờ bật + Tauri ⇒ vẫn IPC thật). Web demo của maintainer build bằng `VITE_K8X_DEMO=1 pnpm -C ui build` (rồi `pnpm -C ui preview`). Không có file typing `vite-env.d.ts` trong repo ⇒ không thêm khai báo kiểu. Test: `ui/src/lib/api.demo.test.ts`.
**Zone:** C. **Threat model:** không có đường thật; rủi ro duy nhất là fixture lọt vào bản Tauri ⇒ test "no `isTauri`" hiện có cho `isMockMode` phải xanh; fixture không chứa dữ liệu thật.

## 21-1 Navigation (Zone C)

### Mô hình (frozen — `ui/src/lib/nav/tree.ts`, `navState.ts`)

`buildNavTree(KindIndex|null): NavGroup[]` — nhóm theo thứ tự FreeLens: `cluster` (Nodes, Namespaces, Events) · `workloads` (Pods, Deployments, DaemonSets, StatefulSets, ReplicaSets, Jobs, CronJobs) · `config` · `network` · `storage` · `access` · `custom` (Definitions + nhóm lồng `crd:<group>` theo API group không built-in). Chỉ hiện kind **server phục vụ** (entry listable trong discovery); nhóm rỗng bị bỏ. Danh sách đầy đủ ở header `tree.ts`. Kind built-in ngoài bảng không có trong sidebar (palette vẫn tới được).
`navRequest(item, namespace)`: pods → `view.showWorkloads {namespace}`; kind khác → `view.showResource {gvr, namespace}`; cluster-scoped → `view.showResource {gvr}` (không có key `namespace`); **không bao giờ** có arg cluster. `activeNavId(activity)`: highlight item đang active.
`navState.ts`: `NavState {collapsed, expanded[]}` (in-session; persist = CS-07), `initialNavState/toggleGroup/setCollapsed/revealItem`, `flattenNav`, `navKey` (WAI-ARIA tree: ↑↓ Home End, → mở/vào con, ← đóng/ra cha, Enter/Space kích hoạt/toggle).

### Sidebar DOM contract (`ui/src/components/shell/Sidebar.tsx`)

`<nav aria-label="Resources" data-testid="nav-sidebar">`; thu gọn ⇒ chỉ `nav-rail` + nút `nav-toggle` (không có tree trong DOM); mở ⇒ `role="tree"` "Resource types", group `role="treeitem" aria-expanded data-testid="nav-group-<id>"`, item `nav-item-<id>`, active có `aria-current="page"`, roving tabindex (đúng 1 treeitem tabbable), label là text thuần, icon SVG `aria-hidden`. Props: `{tree, state, activeId, onState, onOpen}`.

### App wiring (`ui/src/App.tsx` — chỉ phần này)

1. State `navState` (`useState(initialNavState)`), `navTree = useMemo(buildNavTree(kindIndex))` — `kindIndex` từ `discoverResources` của cluster đang connect (cache sẵn có của palette/goto; không IPC mới, không tải trước ngoài cái CS-13a-2 đã làm).
2. Render `Sidebar` ở cột trái của lưới shell **chỉ khi `pinned !== null`** (đã connect). Chưa connect ⇒ không có `nav-sidebar`.
3. `onOpen(item)` ⇒ `registry.dispatch({...navRequest(item, currentNamespace), source:"menu"}, whenContextOf(document.activeElement))` — đi qua handler `view.showWorkloads`/`view.showResource` hiện có (dedupe CS-18a: bấm lại = focus tab cũ, không mở tab thứ hai). Cluster/ns pin theo activity như cũ; đổi context vẫn qua picker (DECISIONS #34).
4. `activeId = activeNavId(activeOf(shell,"main"))`; khi tab active đổi ⇒ `revealItem` (mở group chứa item).
5. Titlebar: chỉ **thứ bậc thị giác** (khoảng cách/typography/phân tách theo `ui-quality.md`) — không đổi DOM contract/test id của `Breadcrumb`/`ContextPicker`/`NamespacePicker`. (Hướng cụ thể: Q-titlebar.)
6. Main area per kind theo FreeLens (tiêu đề kind + số hàng, ns selector + filter bên phải) — `ResourceTable` đã có `FilterBar`/count; chỉ chỉnh bố cục header, không đổi test id.

### `workbench.toggleSideBar` (registry id thứ 28, spec-owner ruling A, 2026-11-16)
`COMMAND_IDS` thêm `"workbench.toggleSideBar"` **ở cuối** (sau `workbench.openSettings`). Descriptor: `{ title: "Toggle Sidebar", category: "Workbench", when: "", mutating: false, agentAllowed: true, args: EMPTY_ARGS, cliEquivalent: null }` (`agentAllowed: true` theo proposal Q-toggle, giống `toggleAuxBar`; danh sách agent-forbidden không đổi). Keybinding: `{ key: "mod+b", command: "workbench.toggleSideBar", when: "!terminalFocus", handledBy: "global" }` — `!terminalFocus` vì Ctrl+B là readline backward-char / tmux prefix (cùng lý do `mod+p`); không chord `mod+b` nào khác tồn tại. Handler trong `App.tsx`: `setNavState((s) => setCollapsed(s, !s.collapsed))` (chung state với nút rail `nav-toggle`; không lưu persist). Test: `registry.sidebar.test.ts`, `App.navToggle.test.tsx`.

### Hành vi bắt buộc khác
- Kind không list được/bị RBAC chặn: group `custom` vẫn hiện với trạng thái "no permission" (Q-rbac, nếu maintainer đồng ý).
- Sidebar thu gọn ⇒ main rộng ra; focus không bị cướp khi mở/đóng.

## 21-2a Mở panel + ObjectInspector generic (Zone C)

### Tương tác hàng
- **PodsTable:** prop mới `openOnClick?: boolean` — click hàng (không phải nút/handle resize) ⇒ chọn + `rowActions.inspect(pod)`. App truyền `true`. Mặc định `false` (CS-08a nguyên vẹn).
- **ResourceTable:** prop mới `onRowAction?(action: RowAction, row: TableRow)` — Enter→`"inspect"`, `y`→`"yaml"`, `d`→`"describe"`; click hàng ⇒ chọn + `"inspect"`; phím chữ khác giữ `notAvailableHint`. Vắng prop ⇒ hành vi CS-13a-2. (Slot `rowActions` ReactNode của CS-12-2 giữ nguyên, khác prop.)
- ↑↓ chỉ chọn; **retarget khi panel đang mở**: debounce 150 ms (cần prop `onSelectionChange` — thêm ở kickoff, kèm test); panel **remount khi đổi đối tượng** (`key` = id activity).

### Mô hình + component (frozen — `lib/inspect/object.ts`, `components/inspector/ObjectInspector.tsx`)
- Activity `inspector`, zone `right`: `target = obj/<gvrKey>@<name>` (`@` không thể có trong gvr key); `namespace` = ns của object hoặc `"*"` cho cluster-scoped (ui-shell §13.9). Pod giữ `pod/<name>` + `InspectorView`.
- `objectInspectorTarget`, `parseObjectTarget` (từ chối rỗng/dài > 253/ký tự điều khiển/`/`/`@`), `objectRefOf(activity) → ResourceRef|null`, `overviewRows(columns,row)` (bỏ cột name; `sanitizeLogText`; cap `OVERVIEW_VALUE_MAX=512`).
- `ObjectInspector` DOM contract ở header file (header: `object-inspector-kind`/`-name`, toolbar `role="toolbar"` chứa `actions` + `object-inspector-close`, Esc đóng; overview từ snapshot hàng; manifest read-only từ `loadManifest` (`viewManifest`), trạng thái loading/error+Retry; masked ⇒ "Secret values are hidden"; target sai ⇒ alert, không load).
- **Snapshot:** App giữ `Map<dedupeKey, {kindLabel, columns, row}>` lúc mở từ hàng (reload tab chỉ có manifest, không có overview).
- **Toolbar:** `ResourceActions` (Delete… cho kind có namespace) + nút YAML (mở activity `yaml` main zone — branch `yaml` của App đổi `podManifestRef` thành `objectRefOf` khi target là `obj/…`). Kind cluster-scoped: không Delete (Q-delete-cs).
- **Registry (additive, planner chốt `[red]` ở kickoff 21-2a):** `resource.openInspector` và `resource.editYaml` nhận thêm `gvr?` (mặc định `v1/pods` — tương thích ngược). Bản commit này **chưa** có test registry cho việc đó (xem tasks.md "Gap đã biết").
- Wiring: ResourceTable trong `App.tsx` truyền `onRowAction` → `dispatch({id:"resource.openInspector"|"resource.editYaml", args:{gvr, namespace?, name}, source:"menu"})`.

## 21-2b Backend (Zone B) — interface cố định

```rust
// crates/k8x-kube/src/object_view.rs (mới)
pub struct ObjectView { pub json: String, pub kind: String, pub api_version: String,
                        pub masked: bool, pub truncated: bool }           // specta::Type
pub async fn view_object(conn: &ClusterConnection, target: &ResourceRef, timeout: Duration)
    -> Result<ObjectView, K8xError>;
pub async fn object_events(conn: &ClusterConnection, target: &ResourceRef, kind: &str, timeout: Duration)
    -> Result<ResourceEvents, K8xError>;
// crates/k8x-app/src/object_view.rs (mới) — #[tauri::command] #[specta::specta]
pub async fn resource_object_view(state, cluster_id: String, target: ResourceRef) -> Result<ObjectView, IpcError>;
pub async fn resource_object_events(state, cluster_id: String, target: ResourceRef) -> Result<ResourceEvents, IpcError>;
```
- `resource_object_view`: cùng đường `view_manifest` (cap `MAX_MANIFEST_RESPONSE_BYTES`, `normalize_for_display` ⇒ Secret mask `<masked>`; `managedFields` giữ nhưng UI thu gọn), trả JSON **compact** để UI `JSON.parse` (không cần YAML parser), `truncated` khi bị cắt theo cap text. Không sửa `resource_manifest_view`.
- `resource_object_events`: `involvedObject.kind=<Kind từ discovery>` + `involvedObject.name`, namespace của target (cluster-scoped: query Events mọi namespace theo `kind`+`name`), cap `MAX_EVENTS_FETCH`; `resource_events` **giữ nguyên** (pod-only, frozen).
- Đăng ký trong `lib.rs` (specta) + regenerate `bindings.ts` (`just gen-types`); `api.ts` chỉ thêm wrapper ở 21-2c.
- **Mini threat model (Zone B):** nguồn đầu vào = `ResourceRef` từ UI (không tin cậy): `ResourceRef::validate()` trước mọi request (0-request on fail); `kind` cho field selector lấy từ **response** của object (đã sanitize) hoặc allowlist, không từ input UI; field selector dựng từ DNS-1123 ⇒ không inject `,`/`=`; Secret luôn mask kể cả khi `kind` bị giả (kiểm tra theo GVR **và** `kind` của document — `normalize_for_display`); response cap khung (2xx ≤ cap, 4xx/5xx ≤ 64 KiB); không log body/giá trị; lỗi tĩnh (không echo body). **Tests bắt buộc:** Secret không lộ value (JSON & events), GVR/name độc hại bị từ chối không có request, cluster-scoped ok, body vượt cap ⇒ lỗi/`truncated`, field selector không injectable, tracing không có text/giá trị.
- Red Rust tests: planner viết khi slice này được xếp lịch (để khớp wire types thực) — chưa có trong commit này.

## 21-2c Thân panel kiểu FreeLens (Zone C, sau 2a+2b)

Thứ tự (research §4.2): **Metadata** — Created (tuổi + timestamp), Deleted?, Name, Namespace, Labels/Annotations (chip + tràn "+N"), Finalizers, Controlled By (link→mở bảng+panel của owner qua `view.showResource {gvr, select}`; cùng cluster pin), UID/resourceVersion **ẩn mặc định**, `last-applied`/`managedFields` thu gọn. Rồi section theo kind (chỉ: **Pod** tái dùng `InspectorView`/PodSpec, **Deployment** replicas/strategy/selector/conditions/pods, **Service** type/clusterIP/ports/selector/endpoints, **ConfigMap** keys, **Secret** keys — value ẩn, không reveal, **Node** capacity/allocatable/conditions/addresses). Kind khác/CRD: Metadata + cây key/value thu gọn của `spec`/`status` (parse JSON từ `resource_object_view`, cap độ sâu/số node/độ dài, không auto-link). **Events** cuối (`resource_object_events`), Warning nổi bật. Mọi chuỗi: text-only, cap độ dài. Kind-specific cho StatefulSet/DaemonSet/Job/… = follow-up.

## Evidence plan (DECISIONS #32 miễn EVD GUI thủ công đến demo đầu; thay bằng web demo)

- EVD-cs-21-<slice>-1: log `pnpm -C ui test` + `just ui-check` xanh.
- EVD-cs-21-<slice>-2: **web demo** — `pnpm -C ui build && pnpm -C ui preview`, maintainer duyệt bằng mắt (task cuối mỗi slice). 21-2b: log `just check` + `just it` (nếu chạm kube).
