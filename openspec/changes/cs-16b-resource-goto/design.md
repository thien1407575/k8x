# CS-16b — Design: go-to object 1 bước + đường dẫn dán được + breadcrumb sửa được + recent/ghim

- **Zone:** **C** (`ui/src/**`, docs). **Không Zone A/B**, không Rust, không IPC mới, không `bindings.ts`, không dependency mới.
- **Implementer đề xuất:** **OpenCode** (model rẻ) cho lib thuần (`goto.ts` → `recent.ts` → `breadcrumb.ts` → `jump.ts` → `palette.ts`) và `Breadcrumb.tsx`, `ResourceTable.tsx` (prop `select`); **Sonnet** (subagent `implementer`, escalation) cho phần điều phối bất đồng bộ của `CommandPalette.tsx` (debounce + fan-out) và bước nối `App.tsx` nếu 2 lần CI đỏ hoặc test `App.*.test.tsx` cũ vỡ. Claude review; `security-reviewer` **không bắt buộc** (Zone C, không bề mặt IPC mới) — Claude quyết khi review nếu diff rời Zone C hoặc đụng registry ngoài các arg additive dưới đây.
- **Base:** `ai/cc/p1-integration` @ `4cfccc3` (CS-16a, CS-13a-1/13a-2, CS-18a/b, CS-08a/b, CS-15, CS-17 A, CS-H1/H1c, CS-06b-1).
- **Gate (DECISIONS #28):** chạm `ui/` ⇒ `feature.md` + `ui-ux.md` (designer OpenCode) + `design-review.md` `VERDICT: APPROVED` (Claude) **trước khi code**. Planner **không** viết 3 file đó. EVD GUI = `deferred (pre-demo)` (DECISIONS #32).

## Context

ui-shell §5.1 UXR-26/27 (go-to 1 bước: gõ tên → trộn mọi kind/ns `kind · namespace · name · status`; `Enter` mở thẳng inspector/bảng đã chọn dòng; tiền tố tuỳ chọn `po nginx`, `deploy/api`, `-n prod api`; dán `ctx/ns/kind/name` và `pod/nginx-abc -n web`; breadcrumb `cluster ▸ ns ▸ kind ▸ name` sửa được ở mọi cấp; recent + ghim khi chưa gõ; giới hạn kỹ thuật: cache kind đang watch + list theo yêu cầu cho nhóm phổ biến trong ns hiện tại, all-namespaces chịu ngưỡng UXR-10, **Secret chỉ index tên**). ui-shell §9 (untrusted → text), §20 (CS-16a), §21 (CS-13a-2). ipc-contract §18/§21/§22 (dùng lại `resource_list_table`, `resource_discover`). DECISIONS #29 (không ghi kubeconfig), #33 (registry = cổng app-control CS-20), **#34 (agent gắn 1 window, không đổi context; `switchContext` `agentAllowed:false`)**.

## Sự thật đã kiểm (planner, mã nguồn thật @ 4cfccc3)

1. `parseJump` (CS-16a) trả lỗi `object names after a kind are not supported yet` cho mọi `:<kind> <rest>`; khẳng định ở **2** test cũ: `jump.test.ts` ("object names after a kind are CS-16b") **và** `palette.test.ts` ("parser errors become one inert item" dùng `:po nginx` làm ví dụ lỗi parser) ⇒ cần **2 supersede có chủ đích** (mục dưới), không phải 1 như proposal ghi.
2. `paletteNeeds` được test bằng `toEqual` trên object 2 khoá ⇒ **không thêm khoá**; tải object = hàm riêng (`objectWanted`). `PaletteInput` và `CommandPaletteProps` được dựng bằng literal đầy đủ trong test cũ ⇒ mọi field/prop mới **optional**, vắng mặt = đúng hành vi CS-16a.
3. Test cũ ràng buộc thứ tự: kinds mode `cm` ⇒ `items[0]` = ConfigMap, `pod` ⇒ `showWorkloads`; `:qqqzzz` ⇒ đúng `[kinds:none]`; `:deploy`/`:no` ⇒ kind ⇒ **kind hits luôn đứng trước object hits**, `:<token>` trần vẫn là tìm loại.
4. `registry.test.ts`: tập `!agentAllowed` phải **đúng** `["workbench.switchContext"]`; mọi schema đóng; không arg `clusterId`/`cluster` ⇒ CS-16b **không thêm lệnh** (một lệnh không-arg mới cũng lọt vào danh sách `>` và cheat-sheet), chỉ thêm **arg optional** cho lệnh có sẵn.
5. Chỉ **pods** được watch (`liveStore`, tab Pods live); không có cache kind khác ⇒ "cache các kind đang watch" = pods cache; kind khác = **1 trang** `resource_list_table` (Table rows có `name`/`namespace` + ô đã sanitize/cắt ở Rust — CS-13a-1/H1).
6. `MOCK_DISCOVERY` không có `daemonsets`/`cronjobs` ⇒ danh sách kind phổ biến phải **lọc theo discovery** (test). Mock `listResourceTable` trả rows rỗng cho kind không có fixture, có fixture `apps/v1/deployments` (`checkout-api` 3/3, `payments` 1/2 ở `checkout`).
7. `ResourceTable` (CS-13a-2) mount lại mỗi lần tab được focus (`key={activity.id}`) nhưng **không** remount khi tab đã focus mà lệnh mở lại (dedupe) ⇒ yêu cầu chọn dòng phải mang **token**. Chọn dòng nội bộ theo `rowKey` + `aria-activedescendant = resource-row-<index hiển thị>`, khởi tạo `null`.
8. Inspector chỉ có cho **pod** (`resource.openInspector` args `POD_ARGS` — DNS-1123 subdomain); kind khác chưa có describe/YAML (CS-13a-2 Q1) ⇒ "Enter mở thẳng" = pod → inspector, kind khác → bảng đã chọn dòng.
9. `workbench.switchNamespace` luôn mở/dedupe **tab Pods** (CS-16a Q1) ⇒ dùng nó cho cấp namespace của breadcrumb trên tab `resources` sẽ **làm mất kind** — trái "đổi 1 cấp giữ các cấp còn lại".
10. Tên object RBAC có `:` (`system:aggregate-to-admin`) không phải DNS-1123 subdomain ⇒ arg chọn dòng dùng pattern riêng (không `/`, không control) — chỉ so với tên hàng đã list, **không bao giờ** vào đường dẫn request.
11. Test App cũ dùng `screen.getByText(<tên pod>)` không scope ⇒ breadcrumb **chỉ** lấy tab active của **zone main** (tên pod chỉ xuất hiện ở cấp name khi inspector/logs được chuyển sang main) để tránh trùng text.

## Supersede có chủ đích (test cũ — sửa trong commit `[red]`, có comment trích mục này)

- **S1 — `ui/src/lib/commands/jump.test.ts`**, test "object names after a kind are CS-16b": khẳng định cũ `parseJump(":po nginx")` = lỗi `object names after a kind are not supported yet` **bị thay** bằng `parseJump(":po nginx")` ⊇ `{kind:"object", query:{kindToken:"po", name:"nginx"}}` (đúng mục tiêu proposal). Lý do: proposal CS-16b + ui-shell §5.1 UXR-27.
- **S2 — `ui/src/lib/commands/palette.test.ts`**, test "parser errors become one inert item": **giữ nguyên quy tắc** (lỗi parser ⇒ đúng 1 item inert, label = message) nhưng đổi **input** từ `:po nginx` (không còn là lỗi) sang `:ns a b` (label `expected one namespace`). Không yếu đi: cùng 3 khẳng định (độ dài 1, label, inert).
- Ngoài S1/S2, **mọi** test UI cũ (850) phải xanh **không sửa**.

## Lệch / lựa chọn có chủ đích (so với proposal)

1. **Index object:** pods từ **cache watch** (tab Pods live cùng cluster, ns khớp hoặc tab `*`); kind khác = **đúng 1 trang** `resource_list_table` (`limit: GOTO_PAGE_LIMIT = 200`, `continueToken: null`, không theo `continue`) mỗi (kind, scope), **chỉ khi palette đang mở** và có query; không watch, không cache giữa các lần mở palette (Q6).
2. **Trần UXR-10 cụ thể:** 9 kind phổ biến × 200 = **1 800 ≤ 2 000 mỗi scope** (một lần mở palette tối đa 18 list ⇒ ≤ 3 600 hàng index qua 2 scope — mỗi scope vẫn dưới ngưỡng); ≤ **3** request in-flight / lần mở palette, ≤ **1** in-flight / kind, ≤ **18** list / lần mở palette (2 scope), debounce **150 ms** khi tập list cần tải đổi; đổi **tên** không bao giờ gửi request (lọc local). `-A` dùng cùng trần 1 trang/kind + thông báo `objects:truncated`.
3. **Secret:** **không** nằm trong nhóm phổ biến; chỉ tìm khi gõ rõ kind (`secret db`, `:secret db`); entry giữ đúng `{gvr, namespace, name, status:""}` — **ô Table của Secret không bao giờ được đọc** (test: chuỗi trong ô không xuất hiện ở DOM/entry).
4. **Grammar:** `parseGoto` (goto.ts) dùng chung cho kinds mode và `:` (CS-16a "không 2 parser"). `ns/kind/name` (3 đoạn) **không** hỗ trợ — trùng hình dạng gvr key (`apps/v1/deployments`); chỉ `kind/name` và `ctx/…/ns/kind/name` (≥ 4 đoạn, đọc **từ phải** vì tên context có thể chứa `/` — EKS ARN).
5. **Đường dẫn dán thuộc context khác:** chỉ đưa 1 item **user** `workbench.switchContext {context}` ("Switch to context X" · "then paste again") — **không** xâu chuỗi mở object sau connect (connect bất đồng bộ + DECISIONS #34: không lệnh nào mang context ngoài `switchContext`). Context không có trong kubeconfig ⇒ inert `Unknown context`. → Q1.
6. **Breadcrumb cấp namespace trên tab `resources`** **không** dùng `workbench.switchNamespace` (sự thật 9) mà `workbench.showPalette {text: ":ns ", gvr}` ⇒ item `:ns` mở lại **cùng kind** ở ns chọn (`view.showResource {gvr, namespace}`); tab Pods vẫn dùng `switchNamespace {}`. Cấp kind = `showPalette {text: "", namespace}` (kind chọn giữ ns). Cấp cluster = `switchContext {}` (chỉ **mở** picker; đổi cluster **không** giữ ns/kind — Q2).
7. **Registry — chỉ arg additive, không lệnh mới:** `view.showResource` + `select?` (`OBJECT_NAME_PATTERN`, 1..253); `workbench.showPalette` + `namespace?` (như `NAMESPACE_PROP`) + `gvr?` (`GVR_KEY_PATTERN`). Không arg nào là cluster/context/kubeconfig; `agentAllowed` không đổi (agent được go-to object trong window của nó; vẫn `agentForbidden` cho `switchContext`).
8. **Recent:** chỉ ghi khi chạy **từ palette** và `dispatch` trả ok; theo **cluster của window** (entry của cluster A không bao giờ hiện/mở trên cluster B — UXR-1); chỉ trong bộ nhớ phiên (persist = CS-07, Zone A). Ghim = **Ctrl/Cmd+Enter** trên item active (Q3).
9. **Kind hits vs object hits:** với 1 từ trần (≥ 2 ký tự) khi object search bật: tối đa **5** kind hit đứng trước, rồi tối đa **30** object hit, rồi các dòng trạng thái; `kinds:none` bị bỏ (object có thể khớp). Q4.
10. **File frozen của change trước được mở rộng additive:** `jump.ts` (biến thể `object`), `palette.ts` (field/hàm mới), `registry.ts`/`schema.ts` (arg/hằng mới), `CommandPalette.tsx` (prop optional), `ResourceTable.tsx` (prop optional `select`). Hợp đồng cũ giữ nguyên (test cũ xanh).

## Frozen interfaces

Nguồn sự thật = header các file stub đã commit. Tóm tắt:

### `ui/src/lib/commands/goto.ts` (mới, thuần)

```ts
export const MAX_GOTO_LEN = 256;
export const GOTO_KINDS = ["v1/pods","apps/v1/deployments","apps/v1/statefulsets","apps/v1/daemonsets","v1/services",
  "networking.k8s.io/v1/ingresses","v1/configmaps","batch/v1/jobs","batch/v1/cronjobs"] as const;
export const SECRETS_GVR = "v1/secrets";
export const GOTO_PAGE_LIMIT = 200; export const GOTO_MAX_IN_FLIGHT = 3; export const GOTO_MAX_LISTS = 18;
export const GOTO_MIN_QUERY = 2; export const GOTO_MAX_OBJECT_ITEMS = 30; export const GOTO_KIND_HITS = 5;
export const GOTO_MAX_KIND_MATCHES = 3; export const GOTO_DEBOUNCE_MS = 150;
export type ObjectQuery = { kindToken: string | null; name: string; namespace: string | null /* label | "*" | null */;
  context: string | null; exact: boolean; bare: boolean };
export type GotoParse = { ok: true; query: ObjectQuery } | { ok: false; message: string };
export type ObjectListRequest = { gvr: string; namespace: string | null; allNamespaces: boolean };
export type ObjectEntry = { gvr: string; namespace: string | null; name: string; status: string };
export type ObjectList = { entries: readonly ObjectEntry[]; truncated: boolean };
export type ObjectLoad = { request; state: "loading" } | { request; state: "ok"; list: ObjectList } | { request; state: "error"; reason: string };
export type ObjectLoads = ReadonlyMap<string /* objectListKey */, ObjectLoad>;
export function isGvrLike(token: string): boolean;
export function parseGoto(text: string, mode: "plain" | "jump"): GotoParse | null;
export function objectListKey(request: ObjectListRequest): string;           // JSON tuple (đã implement)
export function objectRequests(query: ObjectQuery, index: KindIndex | null, namespace: string | null): ObjectListRequest[];
export function nextObjectLoads(wanted: readonly ObjectListRequest[], loads: ObjectLoads, started: number): ObjectListRequest[];
export function objectsFromTablePage(page: ResourceTablePage, expect: { clusterId: string; gvr: string }): ObjectList | null;
export function objectsFromPods(rows: readonly PodRow[], namespace: string | null): ObjectList;
```

Grammar chi tiết (cờ `-n`/`--namespace`/`-n=`/`--namespace=`/`-A`/`--all-namespaces`; lỗi không echo input: `query too long`, `invalid character`, `expected a namespace after -n`, `not a valid namespace name`, `conflicting namespace flags`, `unknown flag` — **mọi cờ khác bị từ chối, kể cả `--context`/`--kubeconfig`/`--cluster`** (#34), `expected [kind] name`, `expected kind/name or context/namespace/kind/name`) = header `goto.ts`.

### `ui/src/lib/commands/recent.ts` (mới, thuần)

```ts
export const RECENT_LIMIT = 8; export const PINNED_LIMIT = 12;
export type RecentEntry = { clusterId: string; key: string; label: string; detail: string; request: PaletteRequest };
export type RecentState = { recent: readonly RecentEntry[]; pinned: readonly RecentEntry[] };
export type RecentView = { pinned: readonly RecentEntry[]; recent: readonly RecentEntry[] };
export const EMPTY_RECENT: RecentState;
export function recentEntryOf(request: PaletteRequest, clusterId: string): RecentEntry | null;
export function recordRecent(state: RecentState, entry: RecentEntry): RecentState;
export function togglePinned(state: RecentState, entry: RecentEntry): RecentState;
export function recentFor(state: RecentState, clusterId: string): RecentView;
```

### `ui/src/lib/commands/breadcrumb.ts` (mới, thuần)

```ts
export type CrumbLevel = "cluster" | "namespace" | "kind" | "name";
export type Crumb = { level: CrumbLevel; text: string; request: PaletteRequest };
export function breadcrumbOf(activity: Activity | null /* active tab of zone main */, windowContext: string | null): Crumb[];
```

| Tab main | Crumbs (request) |
|---|---|
| không window | `[]` |
| không tab / tab cluster khác / kind khác | cluster (`switchContext {}`) |
| `workloads` | cluster · ns (`switchNamespace {}`) · `pods` (`showPalette {text:"", namespace}`) |
| `resources` gvr hợp lệ | cluster · ns (`showPalette {text:":ns ", gvr}`) · `<resource>` (`showPalette {text:"", namespace}`) |
| `inspector`/`logs` `pod/<name>` | cluster · ns (`switchNamespace {}`) · `pods` · `<name>` (`showPalette {text:":pods -n <ns> "}`) |

ns `"*"` hiện `all namespaces`.

### `ui/src/lib/commands/jump.ts` (additive)

`JumpAst` + `{ kind: "object"; query: ObjectQuery }`. `:` + head không phải ctx/ns: không có phần sau **và** (head không có `/` **hoặc** `isGvrLike(head)`) ⇒ `resource` (CS-16a giữ nguyên); ngược lại ⇒ `parseGoto(body, "jump")` (ok ⇒ `object`, lỗi ⇒ `error`).

### `ui/src/lib/commands/palette.ts` (additive)

```ts
export type PaletteScope = { namespace: string | null; gvr: string | null };
export type PaletteInput = { /* …CS-16a… */ objects?: ObjectLoads; objectsCapped?: boolean; recent?: RecentView; scope?: PaletteScope | null };
export function objectQueryOf(text: string): ObjectQuery | null;
export function objectWanted(input: Pick<PaletteInput, "text" | "kinds" | "currentNamespace" | "scope">): ObjectListRequest[];
// paletteNeeds: `object` jump ⇒ { namespaces: false, kinds: true } (shape không đổi)
```

### Palette items (CS-16b — test `palette.goto.test.ts`)

| Text / input | Items (theo thứ tự) |
|---|---|
| kinds mode, `""`, `view.showResource` enabled, `recent` có | `pin:<key>` (detail `pinned · <detail>`) → `recent:<key>` → kinds CS-16a |
| lỗi grammar (plain hoặc `:`) | 1 inert `{key:"error", label: message}` |
| exact (`kind/name`, `ctx/ns/kind/name`), chưa connect | `[connect]` |
| exact, `context` ≠ `currentContext` | có trong `contexts` ⇒ `ctx:<ctx>` "Switch to context <ctx>" · "then paste again" · `switchContext {context}`; không ⇒ inert `goto:context` "Unknown context" |
| exact | kind = pod alias ⇒ pods (không chờ discovery); else kinds `ok` ⇒ `resolveResource` (≤ 3); `idle/loading` ⇒ `[kinds:loading]`; `error` ⇒ `[kinds:error]`; không khớp ⇒ `[kinds:none]`. ns = `query.namespace ?? scope?.namespace ?? currentNamespace`. Pod: ns null/`*` ⇒ inert `goto:ns` "Add -n <namespace> to open a pod"; tên không phải DNS-1123 subdomain ⇒ inert `goto:invalid` "Not a valid pod name"; ngược lại `goto:v1/pods` label = name, detail `Pod · <ns>`, `resource.openInspector {namespace, name}`. Kind khác: `goto:<gvr>` label = name, detail `<Kind label> · <ns \| "cluster">`, `view.showResource {gvr, namespace: ns (namespaced, cần ≠ null — else inert goto:ns "Add -n <namespace>") \| "*" (cluster-scoped), select: name}` |
| 1 từ trần, `objects` có, name ≥ 2 | ≤ 5 kind item (CS-16a, kèm `scope`) → object hits → status (kinds `loading`/`error` rồi object) |
| 1 từ trần khác | **đúng CS-16a** |
| object query khác (kind/cờ), `objects` undefined | `[objects:off "Object search is not available"]` |
| object query khác | kindToken không phải pod alias: kinds `idle/loading` ⇒ `[kinds:loading]`, `error` ⇒ `[kinds:error]`, `ok` không resolve ⇒ `[kinds:none]`; ngược lại object hits → status |

**Object hit:** từ các list `ok` của `objectWanted`; `name === ""` ⇒ mọi entry, else `fuzzyScore(name, entry.name) !== null`; sắp: điểm giảm → thứ tự trong wanted → namespace → name (so code-unit); bỏ trùng `(gvr, ns, name)`; ≤ 30. `key = obj:` + `JSON.stringify([gvr, namespace, name])`; `label = name`; `detail = [kindLabel, namespace (nếu namespaced), status (nếu ≠ "")].join(" · ")` với kindLabel = `Pod` cho pods, else `index.byKey.get(gvr).label` (fallback = resource); request: pods ⇒ `resource.openInspector {namespace, name}`; khác ⇒ `view.showResource {gvr, namespace: namespace ?? "*", select: name}`.

**Dòng trạng thái object** (sau hits, theo thứ tự): `objects:loading` "Searching objects…" khi có list wanted đang `loading` hoặc chưa bắt đầu (trừ khi `objectsCapped` — khi đó list chưa bắt đầu ⇒ `objects:capped` "Search limit reached — reopen the palette to search more"); mỗi list lỗi `objects:error:<gvr>` "Can't list <resource> — <reason>"; `objects:truncated` "Some lists are cut at 200 rows — narrow with -n or a kind" khi có list `ok` `truncated`; `objects:none` "No object matches" khi không còn list chờ, 0 hit. Wanted rỗng vì không có namespace ⇒ inert `objects:ns` "Add -n <namespace>".

**Scope:** `scope.gvr` (≠ `v1/pods`) ⇒ mọi item `:ns` (All namespaces / tên / manual) request `view.showResource {gvr, namespace}` (điều kiện enable vẫn như CS-16a); `scope.namespace` ⇒ kind item namespaced thêm `namespace`, pods ⇒ `view.showWorkloads {namespace}`, cluster-scoped giữ `namespace:"*"`.

### `ui/src/lib/commands/registry.ts` + `schema.ts` (additive)

```ts
export const OBJECT_NAME_PATTERN = "^[^/\\u0000-\\u001f\\u007f-\\u009f]+$";            // schema.ts
// view.showResource args: { gvr, namespace?, select?: string 1..253 OBJECT_NAME_PATTERN }
// workbench.showPalette args: { text?, namespace?: NAMESPACE_PROP, gvr?: GVR_KEY_PATTERN 3..317 }
```
`COMMAND_IDS` (18) và `agentAllowed` không đổi.

### Components

```ts
// ui/src/components/palette/CommandPalette.tsx — props optional mới
loadObjects?: (request: ObjectListRequest) => Promise<ObjectList>;
recent?: RecentView; scope?: PaletteScope | null; onTogglePin?: (request: PaletteRequest) => void;
// ui/src/components/ResourceTable.tsx
export type TableSelect = { namespace: string | null; name: string; token: number };
select?: TableSelect | null;
// ui/src/components/shell/Breadcrumb.tsx (mới)
export type BreadcrumbProps = { crumbs: readonly Crumb[]; onRun: (request: PaletteRequest) => void };
export default function Breadcrumb(props: BreadcrumbProps): JSX.Element | null;
```
Hợp đồng DOM/phím/điều phối = header từng file. Test id mới frozen: `breadcrumb`, `breadcrumb-cluster|namespace|kind|name`, `resource-select-missing`; palette dùng lại `palette-item` (`data-key`).

## App wiring (`ui/src/App.tsx` — implementer, KHÔNG có trong commit `[red]`)

1. **State mới:** `recentState: RecentState` (`EMPTY_RECENT`, chỉ trong bộ nhớ); `tableSelect: { key: string; namespace: string | null; name: string; token: number } | null`; overlay palette thêm `scope: PaletteScope | null` (`openPalette(text, focus, scope = null)`).
2. **`workbench.showPalette`:** `scope = {namespace: args.namespace ?? null, gvr: args.gvr hợp lệ theo parseGvrKey ? args.gvr : null}` khi có ít nhất 1 trong 2, else `null`.
3. **`view.showResource` + `select`:**
   - `gvr === "v1/pods"`: ns `"*"` ⇒ `{ok:false, code:"failed", message:"a namespace is required to select a pod"}` (không mở gì); `select` không phải DNS-1123 subdomain ⇒ `failed "invalid pod name"`; ngược lại mở/dedupe tab Pods như cũ **rồi** `openInspector({namespace, name: select}, false)`.
   - kind khác: mở/dedupe tab `resources` như cũ **rồi** `setTableSelect({key: dedupeKey({kind:"resources", clusterId, namespace, target: gvr, zone:"main"}), namespace: namespace === "*" ? null : namespace, name: select, token: <tăng dần>})`. `value` thêm `select`.
4. **`renderTabBody` nhánh `resources`:** `select={tableSelect?.key === dedupeKey(activity) ? {namespace, name, token} : null}`. Không đổi thứ tự nhánh (stale trước).
5. **CommandPalette props:** `recent={pinned ? recentFor(recentState, pinned.id) : undefined}`, `scope={overlay.scope}`, `onTogglePin` = `recentEntryOf(request, pinnedRef.current.id)` → `togglePinned`; `onRun`: `const r = registry.dispatch(...)`; `r.ok` ⇒ `recentEntryOf(request, clusterIdLúcDispatch)` → `recordRecent`.
6. **`loadObjects(request)`** (clusterId = `pinnedRef.current.id` lúc gọi; không có ⇒ reject):
   - `gvr === "v1/pods"` và có tab Pods live của **cùng cluster** (`liveActivity`) mà `liveActivity.namespace === "*"` hoặc (`!allNamespaces` ∧ `namespace === liveActivity.namespace`) ⇒ `Promise.resolve(objectsFromPods(rows hiện tại, allNamespaces ? null : namespace))` — **0 request**.
   - ngược lại `parseGvrKey(gvr)` → `listResourceTable({clusterId, group, version, resource, namespace, allNamespaces, labelSelector: null, fieldSelector: null, limit: GOTO_PAGE_LIMIT, continueToken: null})` → `objectsFromTablePage(page, {clusterId, gvr})`; `null` (trang lạ/muộn) hoặc `pinnedRef.current?.id !== clusterId` ⇒ reject `{reason: "stale response"}`.
7. **Breadcrumb:** trong ô titlebar trái, sau logo: `<Breadcrumb crumbs={breadcrumbOf(activeOf(shell, "main"), pinned?.id ?? null)} onRun={(req) => registry.dispatch({...req, source: "menu"}, whenContextOf(document.activeElement))} />`. Không thêm listener; màu qua token.
8. Không đổi: keybindings, `when`, luồng connect/watch, guard UXR-10 của watch, CS-13a-2 ResourceTable khác ngoài prop `select`.

## Mini threat model (Zone C — registry là bề mặt CS-20)

| Mối đe doạ | Giảm thiểu (có test) |
|---|---|
| Agent (CS-20) đổi cluster qua đường dẫn dán / breadcrumb | Không lệnh/arg mới mang context; `ctx/…` chỉ sinh item `switchContext` (agentAllowed:false ⇒ agent nhận `agentForbidden`); breadcrumb cluster chỉ **mở** picker, source `menu` (`registry.goto.test`, `breadcrumb.test`); `parseGoto` từ chối `--context/--kubeconfig/--cluster` (`goto.test`) |
| Arg độc (`select`, scope) — prototype pollution / path injection | `validateArgs` schema đóng; `select` cấm `/` + control, ≤ 253, chỉ so với tên hàng (không vào request); `gvr` qua `GVR_KEY_PATTERN` + `parseGvrKey` (`registry.goto.test`) |
| Lộ Secret | Secret ngoài nhóm phổ biến; entry Secret không đọc ô (`objectsFromTablePage` — test chuỗi ô không có trong entry/DOM; `App.goto`); không bao giờ gọi API đọc data |
| DoS / tải cluster lớn khi gõ | 1 trang 200/kind, ≤ 3 in-flight, ≤ 1/kind, ≤ 18 list/lần mở, debounce 150 ms, đổi tên không request, unmount huỷ timer + bỏ kết quả (`goto.test`, `CommandPalette.goto.test`); hits ≤ 30, palette ≤ 50 |
| Kết quả muộn/lạ trộn cluster khác | `objectsFromTablePage` từ chối trang lệch cluster/gvr; App kiểm `pinnedRef` lúc resolve; recent lọc theo cluster của window (`recent.test`, `App.goto`) |
| Text cluster độc (tên object/ns/context HTML/bidi) | Rust sanitize (CS-H1); UI text-only, không `dangerouslySetInnerHTML` — test hostile ở palette, Breadcrumb, ResourceTable (`resource-select-missing`) |
| Lộ lỗi nội bộ | lỗi loader chỉ `err.reason` (IpcError) hoặc "request failed" — không bao giờ `Error.message` (test `SECRET-BODY`); không `console.*` |

## Test strategy (đã commit `[red]`)

- Lib thuần: `goto.test.ts` (28), `recent.test.ts` (8), `breadcrumb.test.ts` (7), `jump.goto.test.ts` (4), `palette.goto.test.ts` (25), `registry.goto.test.ts` (4 — xanh: descriptor frozen đã commit).
- Component: `CommandPalette.goto.test.tsx` (11 — loader giả có deferred đo concurrency, timer thật), `Breadcrumb.test.tsx` (4), `ResourceTable.select.test.tsx` (7).
- App: `App.goto.test.tsx` (13 — `vi.mock("./lib/api")`: watch giả, `listResourceTable` ghi lại call + trang Secret có ô "bí mật").
- Không test Rust mới, không `just it` mới (không IPC mới).

## Ghi chú cho implementer / reviewer

- **Không có reference implementation** ở commit `[red]` (khác CS-13a-2 sự thật #10) ⇒ tính thoả được chưa được chứng minh bằng chạy thật. Test dễ cần escalation nhất: `CommandPalette.goto.test.tsx` (timer thật, debounce nối tiếp, `waitFor` 1 000 ms) và `App.goto.test.tsx` (focus về lưới sau khi palette đóng + trả focus). Nếu một test chứng minh hợp đồng mâu thuẫn ⇒ dừng, escalate planner (không sửa test).
- **Nhánh hợp đồng chưa có acceptance test** (implementer theo header, reviewer kiểm tay): `goto:invalid` (tên pod không phải DNS-1123 subdomain), `objects:ns` (không có namespace), exact path kind namespaced không có ns ⇒ inert `goto:ns`, `kinds:error` trên exact path.

## Evidence plan

- **EVD-cs-16b-1** (log tự động, bắt buộc): `just ui-check` + `BASE_REF=4cfccc3 just guard` (+ `just check` xanh không đổi Rust).
- **EVD-cs-16b-2** (GUI, `deferred (pre-demo)` — DECISIONS #32): Ctrl+P gõ tên pod/deployment trên kind → Enter mở inspector / bảng đã chọn dòng; dán `pod/x -n y`, `deployment.apps/x`; breadcrumb đổi ns trên tab Deployments giữ kind; recent + ghim (Ctrl+Enter); cluster lớn `-A` hiện `objects:truncated`.

## Câu hỏi mở (mặc định đã chọn — implementer theo mặc định)

- **Q1 — Dán đường dẫn của context khác:** **mặc định** chỉ item "Switch to context X" (user dán lại sau khi connect). Thay thế: xếp hàng "mở object sau connect" (cần state chờ + huỷ khi user làm khác) — follow-up nếu maintainer muốn.
- **Q2 — Breadcrumb cấp cluster giữ ns/kind:** **mặc định không** (picker `:ctx` như CS-16a; tab cũ thành stale — UXR-1). Thay thế: sau connect mở lại cùng kind/ns nếu tồn tại.
- **Q3 — Phím ghim:** **mặc định Ctrl/Cmd+Enter** trong palette (không `Ctrl+Alt+*` — §6.3; không đụng chord global). Hint line palette **không đổi** (test CS-16a) — ui-ux của designer chọn cách hiển thị (vd detail `pinned`).
- **Q4 — Xếp hạng kind vs object:** **mặc định** kind (≤ 5) trước object. Thay thế: trộn theo điểm fuzzy.
- **Q5 — Mở object khi list bị cấm (403) mà gõ `po nginx`:** **mặc định không** có item "mở thẳng theo tên"; user dán `pod/nginx -n ns` (exact, không cần list). Follow-up nhỏ nếu cần.
- **Q6 — Cache index object giữa các lần mở palette:** **mặc định không** (snapshot mỗi lần mở; pods luôn từ cache watch). Thay thế: cache TTL theo cluster.
- **Q7 — Sắp kind theo tần suất dùng / nhớ vị trí theo cluster (UXR-27):** cần persist ⇒ **CS-07** (Zone A).
- **Q8 — Breadcrumb của kind cluster-scoped** (`nodes`, ns `"*"`): **mặc định** hiện `all namespaces` (không tra discovery trong titlebar). Thay thế: ẩn cấp ns khi discovery nói cluster-scoped.
- **Q9 — Cấp `name` cho tab `resources`** (dòng đang chọn): **mặc định không** (selection là state nội bộ của ResourceTable). Follow-up: ResourceTable báo selection lên App.
- **Q10 — Chord `g o`/`g w`, `nextTab/prevTab`:** vẫn hoãn (CS-16a Q4) — không thuộc CS-16b.
- **Q11 — Đếm số object lười theo kind (UXR-28):** không thuộc CS-16b.

> **Superseded (2026-11-14):** the breadcrumb separator is no longer the `▸` glyph. Per DECISIONS #36 and cs-ui-q1 (S3), it is the `chevron-right` SVG `Icon` (decorative, `aria-hidden`).
