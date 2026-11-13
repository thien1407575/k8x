# CS-13a-2 — Design: ResourceTable (bảng generic cho activity `resources`)

- **Zone:** **C** (`ui/src/**`, docs). **Không Zone A/B**, không Rust, không IPC mới, không `bindings.ts`, không dependency mới.
- **Implementer đề xuất:** **OpenCode** (model rẻ) — `view.ts` (thuần, test chi tiết) → `FilterBar` prop → `ResourceTable.tsx` → nối `App.tsx`. **Escalation: Sonnet** (subagent `implementer`) nếu 2 lần CI đỏ hoặc test cũ `App.*.test.tsx` vỡ sau khi nối App. Claude review; `security-reviewer` **không bắt buộc** (diff chỉ Zone C, không bề mặt IPC mới) — Claude quyết khi review nếu diff rời Zone C.
- **Base:** `ai/cc/p1-integration` @ `f60a1de` (CS-13a-1, CS-H1/H1c, CS-06b-1, CS-08a/b, CS-15, CS-16a, CS-17 A, CS-18a/b).
- **Gate (DECISIONS #28):** chạm `ui/` ⇒ `feature.md` + `ui-ux.md` (designer) + `design-review.md` `VERDICT: APPROVED` (Claude) trước khi code. Planner **không** viết 3 file đó. EVD GUI = `deferred (pre-demo)` (DECISIONS #32).

## Sự thật đã kiểm (planner, mã nguồn thật @ f60a1de)

1. `view.showResource` (App, CS-16a) đã mở `{kind:"resources", clusterId: pinned.id, namespace: arg ?? ns tab pods live ?? defaultNamespace, target: gvrKey}`; palette gửi `namespace:"*"` cho kind cluster-scoped. `v1/pods` đi nhánh `workloads` — bảng generic **không bao giờ** nhận pods.
2. `renderTabBody`: `logs` → live pods → **stale** → `inspector` → paused workloads → placeholder B96. Nhánh `resources` đặt **sau stale** ⇒ tab pin cluster khác chỉ hiện `stale-tab` và không gọi IPC (test).
3. Không có IPC describe/YAML/events generic: `describePod`/`resource_events` chỉ cho pod ⇒ hàng generic **không** có row action nào hoạt động; phím hàng hiện `notAvailableHint` (như PodsTable). **Không phát minh IPC.**
4. `FilterBar` hard-code `aria-label="Filter pods"` (khẳng định ở `FilterBar.test.tsx:25`) ⇒ thêm prop optional `ariaLabel` mặc định giữ nguyên. `toKubectl` luôn sinh `kubectl get pods` ⇒ **không** truyền `kubectlTarget` ở bảng generic.
5. `parseFilter` sinh `ColumnTerm` với tên cột của pods (`status/name/namespace/ready/restarts/node/ip/age`); `applyLocalFilter`/`matchColumn`/`sortRows` gõ kiểu `PodRow` ⇒ bộ so khớp generic viết riêng trong `view.ts` (không sửa `lib/filter/**`).
6. Field selector **không đánh giá local được** (ô Table không mang field) ⇒ bác bỏ mặc định Q7 của CS-13a-1 ("CRD field selector = local").
7. `focusFacts` (CS-16a, frozen) chỉ nhận class `pods-grid`/`pods-view` ⇒ lưới generic (class `resource-grid`) **không** bật `tableFocus`; `?` từ lưới generic chỉ hiện mục Global (Q5).
8. `workbench.refresh` (registry) trả `unavailable "no live pods view"` khi không có tab pods live (registry.test khẳng định chuỗi này với handler giả — không ràng buộc App, nhưng giữ nguyên để không đụng CS-16a). `r` trên bảng generic xử lý **view-local** (`handledBy:"view"`, như pods).
9. Mock adapter (`listResourceTable` mock) phân trang `mock-<offset>`, lỗi 410/404 xác định; `prod-eu-west` default ns = `checkout` (có 2 deployment fixture).
10. Implementation tham chiếu (planner, **không commit**) đã chạy: 55/55 test mới + 795/795 test cũ xanh ⇒ hợp đồng dưới đây thoả được.

## Lệch / lựa chọn có chủ đích

1. **Load more = đúng 1 trang (500 hàng)/lần bấm** sau khi auto-page dừng ở `LARGE_TABLE_THRESHOLD` (2 000). Không đổi ngưỡng. → Q2.
2. **Cột filter generic:** `name`/`namespace` → định danh hàng; `age` → `createdAt` so với `now` (`> < >= <=`); cột khác → cột Table đầu tiên trùng tên (không phân biệt hoa thường), **chỉ so chuỗi** (`:` substring, `=`, `!=`); riêng `ready:n/n`. So sánh số (`restarts>3`) trên cột khác `age` = **lỗi plan** (không gửi request). Cột không có trong bảng ⇒ điều kiện không khớp hàng nào (kể cả `!`) **và** ghi chú `resource-filter-note`. → Q3.
3. **`--field-selector` trên group không built-in (CRD/aggregated)**: chỉ `metadata.name`/`metadata.namespace`, khác ⇒ lỗi plan, 0 request. Group built-in: đẩy thẳng xuống server (400 ⇒ lỗi selector dưới ô filter). → Q4.
4. **`--sort-by`**: chỉ `.metadata.name|namespace|creationTimestamp` (sắp local trên tập đã tải); path khác ⇒ lỗi plan. Không sort theo header cột ở 13a-2.
5. **`-o wide` có nghĩa** (khác pods): hiện cột `priority > 0`; nút `Wide` (aria-pressed) OR `-o wide` trong filter.
6. **Refresh giữ hàng cũ trên màn hình** tới khi trang đầu mới về (`start {keep:true}`); đổi scope/selector server ⇒ xoá hàng (`keep:false`) + skeleton. Lỗi trang đầu ⇒ phase `error` (bỏ hàng); lỗi trang sau ⇒ giữ hàng + `resource-page-error`.
7. **Discovery không gọi khi mount** (Rust tự tra scope từ cache discovery của nó); chỉ gọi `discover(id, true)` từ nút "Refresh resource list" khi lỗi `resource type not found`, rồi tải lại trang đầu 1 lần.
8. **Hàng generic không có row action** (sự thật 3): `Enter`/`d`/`l`/`s`/`y`/`Shift+F` ⇒ `notAvailableHint`. → Q1.
9. **Mỗi lần focus lại tab `resources` = mount lại** (`key={activity.id}`, các tab khác zone không render đồng thời) ⇒ tải lại trang đầu. Không cache bảng theo tab ở 13a-2 (bảng snapshot rẻ, ≤ 500 hàng/trang). → Q6.

## Frozen interfaces

Nguồn sự thật = header của 2 file stub đã commit (`ui/src/lib/discovery/view.ts`, `ui/src/components/ResourceTable.tsx`). Tóm tắt:

### `ui/src/lib/discovery/view.ts` (thuần)

```ts
export const RESOURCE_PAGE_LIMIT = 500;
export const RESOURCE_SORT_PATHS = [".metadata.name", ".metadata.namespace", ".metadata.creationTimestamp"] as const;
export type ResourceTarget = { clusterId: string; gvrKey: string; group: string; version: string; resource: string; namespace: string /* pin or "*" */ };
export type ResourceFilterPlan =
  | { ok: true; namespace: string | null; allNamespaces: boolean; labelSelector: string | null; fieldSelector: string | null;
      terms: FilterTerm[]; sort: SortSpec | null; wide: boolean }
  | { ok: false; message: string };
export type OkPlan = Extract<ResourceFilterPlan, { ok: true }>;
export type LoadPhase = "loading" | "ready" | "error";
export type ResourceLoad = { gen: number; phase: LoadPhase; table: TableState | null; error: unknown;
  pending: "first" | "next" | null; fetchedAtMs: number | null };
export type LoadEvent = { type: "start"; keep: boolean } | { type: "page"; gen: number; page: ResourceTablePage; atMs: number }
  | { type: "failed"; gen: number; error: unknown } | { type: "next" };
export type LoadMoreGate = { loaded: number; remaining: number | null };
export type ResourceErrorKind = "gvrNotFound" | "forbidden" | "expired" | "selector" | "notConnected" | "other";
export type ResourceErrorView = { kind: ResourceErrorKind; title: string; lines: string[]; action: "refreshDiscovery" | "retry" | "reload" | null };

export function resourceTargetOf(activity: Pick<Activity, "kind" | "clusterId" | "namespace" | "target">): ResourceTarget | null;
export function planResourceFilter(ast: FilterAst, target: ResourceTarget): ResourceFilterPlan;
export function listArgsOf(target: ResourceTarget, plan: OkPlan, continueToken: string | null): ListTableArgs;
export function filterResourceRows(rows: TableRow[], columns: readonly TableColumn[], visible: readonly number[],
  terms: readonly FilterTerm[], nowMs: number): TableRow[];
export function missingFilterColumns(terms: readonly FilterTerm[], columns: readonly TableColumn[]): string[];
export function sortResourceRows(rows: TableRow[], sort: SortSpec | null): TableRow[];
export function initialLoad(): ResourceLoad;
export function loadReducer(state: ResourceLoad, event: LoadEvent): ResourceLoad;
export function wantsAutoPage(state: ResourceLoad): boolean;
export function loadMoreGate(state: ResourceLoad): LoadMoreGate | null;
export function describeResourceError(err: unknown, target: ResourceTarget): ResourceErrorView;
export function emptyText(target: ResourceTarget, table: Pick<TableState, "namespaced" | "namespace">): string;
export function scopeLabel(table: Pick<TableState, "namespaced" | "namespace">): string;
export function freshnessText(fetchedAtMs: number | null, nowMs: number): string;
export function loadMoreText(gate: LoadMoreGate): string;
```

Quy tắc chi tiết (thứ tự kiểm plan, ngữ nghĩa từng loại term, reducer, bảng ánh xạ lỗi, chuỗi chính xác) = header `view.ts`. Điểm chốt:
- Plan kiểm theo thứ tự **sort → so sánh cột → field selector CRD**; lỗi đầu tiên thắng; lỗi ⇒ filter cũ giữ nguyên, 0 request.
- Reducer: mọi `start` tăng `gen`; response mang `gen` lúc gửi, lệch `gen` hoặc không có `pending` ⇒ trả **chính state** (trang muộn sau Refresh/đổi filter bị bỏ). `next` chỉ khi `ready` ∧ không pending ∧ không lỗi ∧ còn `continueToken` ∧ không `truncated`.
- `describeResourceError` **không bao giờ** đọc `Error.message` (non-IpcError ⇒ `"request failed"`); chuỗi IpcError hiển thị nguyên văn (đã lọc ở Rust — CS-H1).

### `ui/src/components/ResourceTable.tsx`

```ts
export type ListTableFn = (args: ListTableArgs) => Promise<ResourceTablePage>;
export type DiscoverFn = (clusterId: string, refresh: boolean) => Promise<ClusterDiscovery>;
export type ResourceTableProps = { activity: Activity; listTable?: ListTableFn /* default listResourceTable */;
  discover?: DiscoverFn /* default discoverResources */; viewportHeight?: number /* 600 */; now?: () => number /* Date.now */ };
export default function ResourceTable(props: ResourceTableProps): JSX.Element;
```

Test id + thứ tự DOM + phím = header file. Test id frozen: `resource-view`, `resource-invalid`, `resource-title`, `resource-scope`, `resource-freshness`, `resource-wide`, `resource-refresh`, `resource-filter-error`, `resource-filter-note`, `resource-loading`, `resource-error`, `resource-retry`, `resource-refresh-discovery`, `resource-reload`, `resource-empty`, `resource-no-match`, `resource-scroll`, `resource-row`, `resource-row-hint`, `resource-page-error`, `resource-truncated`, `resource-truncated-columns`, `resource-load-more`, `resource-load-more-button`, `resource-count`; FilterBar dùng lại `filter-input`/`filter-server-error`.

### `ui/src/components/FilterBar.tsx` (additive)

```ts
export type FilterBarProps = { /* …như cũ… */ ariaLabel?: string /* default "Filter pods" */ };
```
Chỉ dùng cho `aria-label` của `filter-input`. Không đổi gì khác (placeholder giữ nguyên).

## App wiring (`ui/src/App.tsx` — implementer, KHÔNG có trong commit `[red]`)

1. `import ResourceTable from "./components/ResourceTable";`
2. Trong `renderTabBody`, **sau** nhánh `inspector` và **trước** nhánh workloads-paused: `if (activity.kind === "resources") return <ResourceTable key={activity.id} activity={activity} />;` (loader mặc định = adapter `lib/api`).
3. Không đổi registry/handler/keybinding, không đổi luồng watch pods, không thêm listener.

## Mini threat model (Zone C)

| Mối đe doạ | Giảm thiểu (có test) |
|---|---|
| Text cluster độc (tên cột/mô tả, ô CRD, tên hàng — HTML/bidi) vào DOM | Rust đã sanitize + cắt (CS-13a-1/H1); UI render **text-only**, không `dangerouslySetInnerHTML` (eslint) — test hostile ở component + App |
| `target` độc (tab khôi phục/agent CS-20) ép path tuỳ ý | `resourceTargetOf` → `parseGvrKey` (DNS rules) ⇒ null ⇒ `resource-invalid`, **0 request** (test); Rust lại validate + tra discovery |
| DoS: list khổng lồ, auto-page vô hạn, nhiều request song song | ≤ 1 request in-flight, auto-page dừng ở 2 000, Load more 1 trang/lần, trần UI 50 000 hàng (`startTable`), virtualized (test < 100 `<tr>` với 2 000 hàng); regex qua `compileSafeRegex` |
| Trang muộn trộn dữ liệu scope cũ | generation token (test); `appendTablePage` từ chối trang lệch cluster/gvr/ns |
| Lộ dữ liệu qua lỗi/log | không `console.*`; non-IpcError ⇒ "request failed" (test `SECRET-BODY`); không log hàng/selector |
| Field selector CRD không hỗ trợ ⇒ người dùng tưởng đã lọc server | lỗi plan rõ ràng, 0 request (test) |
| Tab pin cluster khác vô tình gọi cluster của window | nhánh `resources` sau nhánh stale (test App: không refetch) |

## Test strategy (đã commit `[red]`)

- `ui/src/lib/discovery/view.test.ts` (25), `ui/src/components/ResourceTable.test.tsx` (26 — loader giả inject, server giả phân trang `p-<offset>`, deferred cho in-flight/generation), `ui/src/App.resources.test.tsx` (4 — `vi.mock` `./lib/api` như `App.palette.test.tsx`; mock-mode adapter thật + bảng ConfigMap độc).
- Không test Rust mới, không `just it` mới (không IPC mới).

## Evidence plan

- **EVD-cs-13a-2-1** (log tự động, bắt buộc): `just ui-check` + `BASE_REF=f60a1de just guard` (+ `just check` xanh không đổi Rust).
- **EVD-cs-13a-2-2** (GUI, `deferred (pre-demo)` — DECISIONS #32): `:deploy` trên kind; `Ctrl+P` → CRD (vd `certificates`) có printer columns; `-A` + Load more khi > 2 000 object; 403 (user RBAC hẹp); `Wide`.

## Câu hỏi mở (mặc định đã chọn — implementer theo mặc định)

- **Q1 — Row action cho kind generic (describe/YAML/events):** cần IPC mới `resource_describe {gvr, ns, name}` / `resource_get_yaml` — **Zone B** (đọc object untrusted, Secret phải mask — UXR-21). **Mặc định: không ở 13a-2**, phím hàng hiện `notAvailableHint`. Đề xuất change riêng (CS-08c generic inspector / CS-09 YAML).
- **Q2 — Load more:** **mặc định 1 trang (500)/lần bấm**; thay thế: nâng trần auto-page thêm 2 000.
- **Q3 — Cột filter generic:** **mặc định** như lệch #2 (chuỗi; `age` theo `createdAt`; so sánh số trên cột khác = lỗi). Sort/so sánh theo `column.type` (`integer`/`date`) = follow-up (CS-13a-1 Q6).
- **Q4 — Field selector CRD:** **mặc định** chỉ `metadata.name|namespace`; `selectableFields` (K8s ≥ 1.31) cần đọc CRD object — follow-up.
- **Q5 — `tableFocus` cho lưới generic:** **mặc định không** (giữ `focusFacts` frozen của CS-16a; `?` từ lưới generic chỉ hiện Global). Follow-up nhỏ: thêm class `resource-grid` vào `focusFacts` + mục cheat-sheet riêng cho bảng generic.
- **Q6 — Giữ bảng khi đổi tab:** **mặc định mount lại + tải lại** (snapshot); cache theo activity = follow-up nếu đo thấy chậm.
- **Q7 — Lệnh palette `workbench.refresh` khi tab active là `resources`:** **mặc định không đổi** (vẫn `unavailable` khi không có pods live); `r` view-local đủ cho P1. Nối registry → refresh bảng generic khi CS-20 cần.
