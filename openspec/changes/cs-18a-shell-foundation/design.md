# CS-18a — Design: shell foundation (activity/tab/history) + server version

- **Zone:** B (`crates/k8x-kube/src/version.rs`, `crates/k8x-kube/src/lib.rs`, `crates/k8x-app/src/{commands,lib}.rs`) + C (`ui/src/**`, docs). **Không Zone A.**
- **Implementer đề xuất:** model rẻ (OpenCode) cho cả change — Rust chỉ là 1 hàm bounded + 1 command mỏng (test fake-server chi tiết); UI là reducer thuần + 1 component + nối dây App (test chấp nhận chi tiết). Thứ tự: Rust (bindings đã regen ở commit `[red]`) → `lib/shell/*` → `TabStrip` → `api.serverVersion` → `App.tsx`. Escalate Sonnet nếu `App.live.test.tsx` vỡ sau 2 lần sửa.
- **Phụ thuộc:** CS-05, CS-06 (đã nằm trong base `ai/cc/p1-integration` @ 44769bb).
- **Deps mới:** **không có.** Fake API server trong test dùng `std::net` (giống `pod_table_hardening.rs`); menu/tab strip tự viết (Base UI chưa có trong `ui/package.json` — dùng `<button>` + ARIA thật, không thêm package).

## Context

ui-shell v1.0 §2.2 (zones; P1 = main + bottom + right, Move-to qua menu; DnD/left zone = P2), §3 (activity model, dedupe, limit 20/zone, pin, Close all, W5/W7), §4.1/§4.2 (banner bắt buộc có server version), §6.3 (`workbench.navigateBack/Forward` = `Alt+←/→`, `togglePanel` = `Ctrl+J`, `toggleAuxBar` = `Ctrl+Shift+Y`, `closeAllTabs`), §7 (`stale — pinned <ctx> ≠ window <ctx>`), §9 (untrusted), §10 (a11y), §13.1 (enum 12 kind có `resources`), §13.3 (CS-18 scope; fallback "đóng tab session = stop có confirm"), §13.9 (limit 20, sentinel `"*"`). ipc-contract v1.0 §3 (additive), §4 (camelCase, DTO ở crate không link tauri), §8 (validate biên, ≤253, không body/token trong lỗi). DECISIONS #29 (không bao giờ ghi kubeconfig/current-context — CS-18a không đọc/ghi kubeconfig). R5/ADR-003 (chỉ watch view đang mở; cap 8 watch/cluster).

## Lệch có chủ đích (ghi vào ui-shell/ipc-contract trong cùng change)

1. **`Connected` KHÔNG chờ `/version`.** ui-shell §4.2 vẽ `Connecting → Connected: ClusterDto + /version OK`. CS-18a giữ `cluster_connect` (frozen CS-05) không làm network I/O; version lấy bằng **command riêng** sau connect. Lỗi version **không** đổi trạng thái banner — chỉ đoạn version hiện `—` + lý do (tooltip). Lý do: không đổi hành vi command frozen; banner vẫn "connected" khi `/version` bị chặn RBAC/proxy hiếm gặp; reachability thật vẫn do watch (`reconnecting`/`failed`) báo. Gắn `/version` vào connect (fail-fast) cân nhắc lại ở CS-18b khi đằng nào cũng sửa luồng connect.
2. **`ClusterDto` không thêm field** (frozen CS-05) — version là DTO riêng `ServerVersion`.
3. **Tab strip/menu tự viết** (không Base UI — chưa có dep; DECISIONS #8 vẫn áp dụng khi primitives được thêm bằng change riêng).
4. **History = lịch sử *focus activity*** (không phải lịch sử filter/scroll trong view) — đủ cho UXR-14 ở P1 (CS-08 thêm inspector activity → back quay về bảng).
5. **Namespace của tab pods = pin lúc mở, filter `-n`/`-A` không đổi pin.** Filter là override cấp view (chip `server` của CS-06 hiển thị); `Esc` quay về namespace đã pin của tab (CS-06: về `defaultNamespace` — trùng giá trị cho tab mở lúc connect).

## Frozen interfaces

### Rust — `crates/k8x-kube/src/version.rs` (mới; stub đã commit)

```rust
pub const VERSION_TIMEOUT: Duration = Duration::from_secs(10);
pub const MAX_VERSION_LEN: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ServerVersion { pub git_version: String }          // wire: { gitVersion: string }

pub fn sanitize_version(info: &k8s_openapi::apimachinery::pkg::version::Info) -> Option<ServerVersion>;
pub async fn server_version(conn: &ClusterConnection, timeout: Duration) -> Result<ServerVersion, K8xError>;
```

**`sanitize_version`** (test: `crates/k8x-kube/tests/server_version.rs`):
- `clean(s, max)` = giữ **chỉ** ký tự `char::is_ascii_graphic()` (loại control, ESC, DEL, space, bidi, mọi non-ASCII), cắt ≤ `max` ký tự.
- `clean(git_version, MAX_VERSION_LEN)` khác rỗng → `Some`.
- Ngược lại fallback: `major = clean(major, 8)`; rỗng → `None`; `minor = clean(minor, 8)`; kết quả `v<major>.<minor>` (hoặc `v<major>` khi minor rỗng).
- Mọi field khác của `Info` (compiler, commit, buildDate, platform, goVersion…) bị bỏ — không bao giờ rời module.

**`server_version`**:
1. `tokio::time::timeout(timeout, conn.client().apiserver_version())`.
2. Hết giờ → `K8xError::K8s { code: Unknown, reason: "timeout", hint: "no response from the API server within <N>s — check VPN/proxy, cluster health, or a pending exec-plugin login" }` (N = `timeout.as_secs()`; test chỉ kiểm `reason` + hint khác rỗng).
3. Lỗi kube → `error::map_kube_error(&e, "get", "/version", None)` (bất biến CS-02: không body/`Status.message`).
4. `sanitize_version(&info)` `None` → `K8xError::K8s { code: Unknown, reason: "invalid version response", hint: "the API server returned no usable version — retry; if it persists, check the server URL" }`.
5. **Không log** (k8x-kube không có dependency `tracing`; không thêm). Không retry.

### Rust — `crates/k8x-app/src/commands.rs` (stub đã commit, đã đăng ký trong `lib.rs`, bindings đã regen)

```rust
#[tauri::command] #[specta::specta]
pub async fn cluster_server_version(state: tauri::State<'_, AppState>, cluster_id: String)
    -> Result<k8x_kube::version::ServerVersion, IpcError>;
```
TS sinh ra: `commands.clusterServerVersion(clusterId)` → `typedError<ServerVersion, IpcError>`.

Rules: `validate_arg(&cluster_id, "cluster_id", MAX_CONTEXT_LEN)` → lock `connections`, `get(..).cloned()` → nhả lock → không có → `NotFound { "cluster `<id>` is not connected" }` (không auto-connect) → `version::server_version(&conn, VERSION_TIMEOUT).await.map_err(IpcError::from)`. Không spawn task, không state mới, không event → không cần dọn khi window reload/destroy (request/response bị chặn bởi timeout 10 s).

### TypeScript — `ui/src/lib/shell/activity.ts` (stub đã commit)

```ts
export const ACTIVITY_KINDS = ["overview","workloads","resources","inspector","yaml","diff","logs","terminal","sessions","settings","topology","ai"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
export const ALL_NAMESPACES = "*";
export const ZONES = ["main", "bottom", "right"] as const; export type ZoneId = (typeof ZONES)[number];
export const ZONE_LABELS: Readonly<Record<ZoneId, string>>;   // Main area / Bottom panel / Right sidebar
export const SESSION_KINDS: readonly ActivityKind[];           // ["logs", "terminal"]
export type Activity = { id: string; kind: ActivityKind; clusterId: string; namespace: string; target: string; zone: ZoneId; pinned: boolean; sessionId: string | null };
export type TabBadge = { contextLabel: string | null; stale: boolean };
export function activityTitle(a: Activity): string;
export function tabBadge(a: Activity, windowClusterId: string | null): TabBadge;
export function staleLabel(a: Activity, windowClusterId: string | null): string;
export function closeRequiresConfirm(a: Activity): boolean;
export function dedupeKey(a: Pick<Activity, "kind" | "clusterId" | "namespace" | "target" | "zone">): string;
```
Semantics (test: `activity.test.ts`):
- `activityTitle`: `workloads` → `Pods · <ns>` (`"*"` → `all namespaces`); kind khác → nhãn kind (`Overview, Pods, Resources, Inspector, YAML, Diff, Logs, Terminal, Sessions, Settings, Topology, AI`) + ` · <target>` khi `target` khác rỗng.
- `tabBadge`: `contextLabel = a.clusterId` khi `a.clusterId !== windowClusterId` (kể cả window `null`), ngược lại `null`; `stale = contextLabel !== null && !SESSION_KINDS.includes(a.kind)`.
- `staleLabel` = `stale — pinned <a.clusterId> ≠ window <windowClusterId ?? "none">`.
- `closeRequiresConfirm` = `SESSION_KINDS.includes(kind) && sessionId !== null`.
- `dedupeKey` = `JSON.stringify([kind, clusterId, namespace, target, zone])` (hoặc tương đương không va chạm qua ký tự phân tách).

### TypeScript — `ui/src/lib/shell/shellStore.ts` (stub đã commit)

```ts
export const MAX_TABS_PER_ZONE = 20; export const MAX_HISTORY = 50; export const PODS_TARGET = "v1/pods";
export type ZoneState = { tabs: readonly string[]; active: string | null; visible: boolean };
export type ShellState = { activities: Readonly<Record<string, Activity>>; zones: Readonly<Record<ZoneId, ZoneState>>; focusedZone: ZoneId;
                           history: readonly string[]; historyIndex: number; recency: readonly string[]; nextId: number };
export type OpenRequest = { kind: ActivityKind; clusterId: string; namespace: string; target: string; zone?: ZoneId; pinned?: boolean; sessionId?: string | null };
export type ShellAction =
  | { type: "open"; request: OpenRequest; newTab?: boolean } | { type: "focus"; id: string } | { type: "close"; id: string }
  | { type: "closeAll"; zone?: ZoneId } | { type: "moveTo"; id: string; zone: ZoneId } | { type: "togglePin"; id: string }
  | { type: "navigateBack" } | { type: "navigateForward" } | { type: "toggleZone"; zone: ZoneId };
export function initialShellState(): ShellState;                  // đã implement (không sửa)
export function shellReducer(state: ShellState, action: ShellAction): ShellState;
export function tabsOf(s: ShellState, zone: ZoneId): Activity[];
export function activeOf(s: ShellState, zone: ZoneId): Activity | null;
export function focusedActivity(s: ShellState): Activity | null;   // activeOf(s, s.focusedZone)
export function canNavigateBack(s: ShellState): boolean;
export function canNavigateForward(s: ShellState): boolean;
export function liveWorkloadsId(s: ShellState, windowClusterId: string | null): string | null;
```

**shellStore semantics** (test: `shellStore.test.ts`). Thuần, không mutate input; no-op ⇒ trả **cùng object** state.
- *focusCore(id)* (dùng chung): `zones[a.zone].active = id`, `visible = true`, `focusedZone = a.zone`, `recency` = đưa `id` về cuối.
- *recordHistory(id)*: nếu `history[historyIndex] !== id` → cắt mọi entry sau `historyIndex`, push `id`, bỏ entry cũ nhất khi > `MAX_HISTORY`, `historyIndex` = cuối.
- `open`: kind ∉ `ACTIVITY_KINDS` / `clusterId` rỗng / `namespace` rỗng → no-op. Không `newTab` và có activity cùng `dedupeKey` (zone mặc định `main`) → như `focus`. Ngược lại: nếu zone đầy (`MAX_TABS_PER_ZONE`) → evict tab **ít được focus gần nhất** (theo `recency`) của zone đó mà `!pinned && !closeRequiresConfirm`; không có → no-op. Tạo `a-<nextId>` (`nextId+1`, **không tái dùng**), append cuối `zones[zone].tabs`, focusCore + recordHistory.
- `focus`: id lạ → no-op; focusCore + recordHistory.
- `close`: id lạ → no-op. Xoá khỏi `activities`/`tabs`/`recency` (history giữ nguyên — bị bỏ qua khi điều hướng). Nếu là `active` của zone → active = tab của zone đó xuất hiện **muộn nhất trong `recency`**, hoặc `null`. Nếu zone đang focus thành rỗng → `focusedZone = "main"`. **Không** ghi history. (Reducer không hỏi confirm — App phải kiểm `closeRequiresConfirm` trước khi dispatch.)
- `closeAll {zone?}`: đóng mọi tab **không pin** và **không `closeRequiresConfirm`** của zone đó (hoặc mọi zone) — quy tắc như `close`. Pinned + session sống sót (fallback W5/W7: CS-10/15 thêm luồng confirm "N session sẽ dừng").
- `moveTo`: id lạ hoặc cùng zone → no-op. Zone đích đầy → evict như `open` (không có → no-op). Gỡ khỏi zone cũ (quy tắc active như `close`), append zone đích, `activity.zone = zone`, focusCore + recordHistory. Không dedupe khi move.
- `togglePin`: lật `pinned`.
- `navigateBack`: tìm `j` lớn nhất `< historyIndex` mà activity `history[j]` còn tồn tại **và** khác `focusedActivity(s)?.id`; không có → no-op; `historyIndex = j` + focusCore (không ghi history). `navigateForward` đối xứng (`j` nhỏ nhất `> historyIndex`). `canNavigateBack/Forward` = tồn tại `j` như trên.
- `toggleZone`: `main` → no-op; lật `visible`; ẩn zone đang focus → `focusedZone = "main"`.
- `tabsOf` theo thứ tự `tabs`; `activeOf` = `activities[zones[z].active]` hoặc `null`.
- `liveWorkloadsId`: `windowClusterId === null` → `null`. Duyệt zone theo thứ tự `[focusedZone, main, bottom, right]` (bỏ trùng), chỉ zone `visible`; lấy active tab đầu tiên có `kind === "workloads"` và `clusterId === windowClusterId`; không có → `null`.

### TypeScript — `ui/src/lib/shell/layout.ts` (stub đã commit)

```ts
export const LAYOUT_VERSION = 1; export const MAX_LAYOUT_NAME_LEN = 253; export const MAX_LAYOUT_TARGET_LEN = 512;
export type LayoutTab = { kind: ActivityKind; clusterId: string; namespace: string; target: string; zone: ZoneId };
export type LayoutSnapshot = { version: 1; zones: Record<ZoneId, { visible: boolean }>; pinned: LayoutTab[] };
export function snapshotLayout(s: ShellState): LayoutSnapshot;
export function restoreLayout(raw: unknown): ShellState;
```
**layout semantics** (test: `layout.test.ts`): snapshot = visible của 3 zone + **chỉ tab pinned** theo thứ tự zone `main → bottom → right` rồi thứ tự tab; bỏ `id`/`sessionId`/`pinned`. Restore = input **untrusted** (CS-07 đọc từ file): không bao giờ throw; không phải object / `version !== 1` / `pinned` không phải mảng → `initialShellState()`; mỗi entry phải là object với `kind ∈ ACTIVITY_KINDS`, `zone ∈ ZONES`, `clusterId`/`namespace` string 1..253, `target` string 0..512 — sai → bỏ entry; tối đa `MAX_TABS_PER_ZONE`/zone (bỏ phần thừa); chỉ đọc field đã biết (không spread/assign object input — chống `__proto__`); tab restore `pinned: true`, `sessionId: null`, id mới `a-<n>`; mỗi zone active = tab đầu; `visible` = boolean hợp lệ hoặc `true`, `main` luôn `true`; `focusedZone: "main"`, history rỗng, `recency` = thứ tự restore. **Không** đọc/ghi file ở CS-18a.

### TypeScript — `ui/src/components/shell/TabStrip.tsx` (stub đã commit)

```ts
export type TabStripProps = { zone: ZoneId; tabs: Activity[]; activeId: string | null; windowClusterId: string | null;
  onFocus(id: string): void; onClose(id: string): void; onCloseAll(zone: ZoneId): void; onMoveTo(id: string, zone: ZoneId): void; onTogglePin(id: string): void };
export default function TabStrip(props: TabStripProps): JSX.Element;
```
**TabStrip contract** (test: `TabStrip.test.tsx`; chi tiết DOM ở header của file stub):
- root `role="tablist"`, `aria-label="<ZONE_LABELS[zone]> tabs"`, `data-testid="tabstrip-<zone>"`;
- mỗi tab: `<button role="tab" data-testid="tab" data-activity-id aria-selected>`; roving `tabIndex` (active = 0, còn lại −1; không active → tab đầu 0); nội dung = `activityTitle` + `tab-context` (chỉ khi `tabBadge.contextLabel`) + `tab-stale` (chữ `stale`, khi `tabBadge.stale`; thêm `data-stale="true"` trên tab) + `tab-pinned` khi pin;
- nút anh em: `tab-close` (`aria-label="Close <title>"`) và `tab-menu-button` (`aria-label="Tab actions for <title>"`, `aria-haspopup="menu"`, `aria-expanded`);
- menu `role="menu"` `data-testid="tab-menu"`, `role="menuitem"` theo thứ tự: `Move to <label>` cho mỗi zone **khác** (thứ tự main → bottom → right), `Pin`/`Unpin`, `Close`, `Close all` (→ `onCloseAll(zone)`); mở bằng nút actions, chuột phải trên tab (`preventDefault`), `Shift+F10` hoặc phím `ContextMenu` trên tab (focus vào item đầu); `Escape` đóng + trả focus về tab; chọn item → callback rồi đóng;
- `ArrowRight/ArrowLeft` (vòng), `Home/End` chỉ **di chuyển focus** giữa các tab (manual activation; click/Enter/Space → `onFocus`);
- text-only (ui-shell §9): tên cluster/namespace không bao giờ thành HTML. Màu qua token (`text-warn`, `border-border`…), không hex.

### TypeScript — `ui/src/lib/api.ts` (stub đã commit) + `mock-data.ts`

```ts
export type { ServerVersion };                               // từ bindings
export function serverVersion(clusterId: string): Promise<ServerVersion>;
export const MOCK_SERVER_VERSIONS: Readonly<Record<string, string>>;   // mock-data.ts (đã commit)
```
Tauri: `unwrap(commands.clusterServerVersion(clusterId))` (rethrow `IpcError` nguyên dạng). Mock: `{ gitVersion: MOCK_SERVER_VERSIONS[clusterId] }`; id lạ → reject `{ kind: "notFound", message: "cluster `<id>` is not connected" }`. Không network.

### App wiring — `ui/src/App.tsx` (test: `App.shell.test.tsx`; `App.test.tsx` + `App.live.test.tsx` phải giữ xanh **không sửa**)

1. `useReducer(shellReducer, undefined, initialShellState)`; `windowClusterId = pinned?.id ?? null` (`pinned` = `ClusterDto` của window hiện có).
2. **Chọn context (picker/Reconnect):** như CS-06 (connect, reset filter) rồi `open { kind: "workloads", clusterId: cluster.id, namespace: cluster.defaultNamespace, target: PODS_TARGET }` (zone main, dedupe). Không gọi `startWatch` trực tiếp nữa.
3. **Một subscription duy nhất** cho `liveId = liveWorkloadsId(shell, windowClusterId)`: khi `liveId` đổi → unwatch cũ, reset filter về `EMPTY_FILTER`/`allowLarge=false`, subscribe với namespace của activity đó; `liveId === null` → unwatch, không subscribe. Filter/Refresh/Load anyway của CS-06 resubscribe như cũ trên `liveId`. `buildArgs` khi `ast.scope === null`: `activity.namespace === "*"` → `allNamespaces: true`, ngược lại `namespace: activity.namespace`. Không bao giờ có 2 `pods-view` cùng lúc.
4. **Zones:** `<section data-testid="zone-<z>" aria-label="<ZONE_LABELS[z]>">` chứa `TabStrip` + body tab active. `zone-main` luôn render; `zone-bottom`/`zone-right` chỉ render khi `visible && tabs.length > 0` (bottom: dải dưới main, cao ~40%; right: cột phải ~380 px; kích thước cố định, resize = P2/CS-07). Thứ tự DOM main → bottom → right (tab order, ui-ux §5 CS-05).
5. **Body của main** theo ưu tiên: (a) lỗi `contexts`/`connect` → `ErrorState` (CS-05); (b) `connecting` → skeleton; (c) tab active → *tab body*; (d) không tab: có `windowClusterId` → `data-testid="empty-main"` ("No open tabs" + nút `data-testid="open-pods"` "Open Pods" → `open` workloads cho cluster của window, `defaultNamespace`); không context → "No Kubernetes contexts found"; còn lại → "No cluster connected". Zone bottom/right: luôn *tab body*.
6. **Tab body** của activity `A`: `A.id === liveId` → pods view CS-06 nguyên vẹn (`pods-view`, FilterBar, PodsTable, `error-state` surface pods…); `tabBadge(A, window).stale` → `data-testid="stale-tab"` chứa `staleLabel(A, window)` + nút `switch-window-context` ("Switch window to <A.clusterId>") + `close-stale-tab` ("Close tab"); `workloads` cùng cluster nhưng không live → `data-testid="tab-paused"` + nút `resume-tab` ("Resume here" → `focus(A.id)`); kind khác → placeholder "Not available yet" (không tạo được ở CS-18a).
7. **Switch window to <ctx>:** connect như (2) nhưng thay `open` bằng `focus(A.id)` — **không tạo tab mới**. Không bao giờ ghi kubeconfig/current-context (DECISIONS #29 — chỉ là state của window).
8. **Close / Close all:** `onClose(id)`: `closeRequiresConfirm(A)` → **từ chối (no-op)** ở CS-18a (CS-10/15 thêm dialog confirm); ngược lại `close`. `onCloseAll(zone)` → `closeAll { zone }`. Menu "Close all" là lối vào `workbench.closeAllTabs` (registry = CS-16).
9. **Phím** (listener `keydown` trên `window`, đăng ký 1 lần, gỡ khi unmount): `Alt+ArrowLeft`/`Alt+ArrowRight` (không Ctrl/Meta/Shift) → **luôn `preventDefault()`** (WebView2 coi là back/forward của trang → reload → `on_page_load` dừng mọi watch) rồi `navigateBack`/`navigateForward`; `Ctrl|Cmd+J` (không Shift/Alt) → `preventDefault` + `toggleZone bottom`; `Ctrl|Cmd+Shift+Y` → `preventDefault` + `toggleZone right`. So khớp `event.key` không phân biệt hoa thường. Binding cứng tới khi có registry (CS-16), như CS-06.
10. **Banner version:** khi `pinned` đổi → `serverVersion(pinned.id)`; bỏ kết quả trễ của cluster cũ. Trong pill `Connected` (và `Reconnecting`) thêm `<span data-testid="banner-version">`: đang tải `v…`; OK → `gitVersion` (text); lỗi → `—` với `title` = lý do (k8s → `hint`, khác → `message`, không rõ → `unknown error`) và `aria-label="Server version unavailable: <lý do>"`. Lỗi version **không** đổi trạng thái banner. `banner-pill` vẫn duy nhất.

## Câu hỏi mở cho architect (không chặn implement — mặc định là phương án đã freeze ở trên)

1. **macOS back/forward:** ui-shell §6.3 ghi macOS = `Ctrl+-` / `Ctrl+Shift+-`; CS-18a freeze `Alt+←/→` trên mọi OS + luôn `preventDefault` ⇒ trên macOS chặn Option+← (nhảy từ) trong ô filter. Đề xuất: ghi nhận là lệch tạm tới CS-16 (registry + binding theo OS), hoặc miễn trừ target editable chỉ trên macOS (test hiện dispatch trên `window` nên vẫn xanh).
2. **Close all** giữ tab pinned + tab session sống (kiểu VS Code) — xác nhận.
3. **Ẩn zone dừng watch** của tab live trong zone đó (theo R5) — user có thể bất ngờ; xác nhận hoặc chuyển sang "giữ watch khi ẩn".
4. **Filter reset** khi tab live đổi (không nhớ filter per tab ở CS-18a; view có tên/persist = CS-06b/CS-07).
5. **`/version` không gate `Connected`** (lệch #1) — chốt lại ở CS-18b.
6. Đổi context **không disconnect** connection cũ trong Rust (có từ CS-05/06): tab stale không tốn watch nhưng connection vẫn giữ; chính sách dọn connection (LRU/idle) chưa có CS.

## Threat model (Zone B)

| Mối đe doạ | Biện pháp |
|---|---|
| Chuỗi `/version` độc (ESC/OSC 8/bidi/HTML, cực dài) từ API server giả mạo/MITM | `sanitize_version`: chỉ ASCII graphic, ≤ 64 ký tự; mọi field build khác bị bỏ; UI render text-only (§9). Test: `sanitize_*`, `server_version_sanitizes_a_hostile_server_string` |
| API server treo / exec plugin chờ login trong lúc refresh token | `tokio::time::timeout` 10 s quanh request; lock `connections` nhả trước await; không retry. Test: `server_version_times_out_on_a_hung_server` |
| Lộ body/token trong lỗi | `map_kube_error` (không `Status.message`); hint tĩnh. Test: `server_version_maps_403_without_leaking_the_body` |
| Arg IPC độc (`clusterId` rỗng/quá dài) | `validate_arg` ≤ 253 → `invalid`; không connect → `notFound`, không auto-connect |
| Rò tài nguyên khi window reload/đóng | Command request/response, không task/state/event → không cần cleanup; bounded 10 s. Watch vẫn dọn theo `stop_window_watches` (CS-06) |
| `layout.json` độc (CS-07 sẽ đọc) | `restoreLayout` validate đủ field/độ dài/số lượng, không spread input, không throw. Test: `layout.test.ts` |
| Nhầm cluster (UXR-1) | Tab pin `clusterId`; tab dữ liệu khác cluster → `stale` + nhãn context, không bao giờ hiện dữ liệu cluster A dưới tab cluster B; chỉ 1 subscription cho tab live đúng cluster |
| Đóng tab session làm mất session ngầm (W5) | `closeRequiresConfirm`; `close` bị App từ chối, `closeAll`/LRU bỏ qua tab session cho tới CS-10/15 |
| `Alt+←` reload webview → mất watch | `preventDefault` bắt buộc (test kiểm `fireEvent.keyDown` trả `false`) |

## Evidence plan (04-evidence.md)

- **EVD-cs-18a-1** (video/GIF, mock mode `pnpm -C ui dev`): connect prod-eu-west → đổi sang kind-k8x-test → tab cũ có nhãn context + stale → click → "Switch window to prod-eu-west".
- **EVD-cs-18a-2** (video): Move to Bottom panel / Right sidebar, `Ctrl+J`, `Ctrl+Shift+Y`, `Alt+←/→`, Close all + Open Pods.
- **EVD-cs-18a-3** (screenshot, app thật trên kind): banner `kind-k8x-test · … · v1.33.x · connected`.
- **EVD-cs-18a-4** (log): `just check`, `just ui-check`, `just guard` (`BASE_REF=44769bb`).

## Acceptance tests (đã commit `[red]`)

| File | Test | Với stub |
|---|---|---|
| `crates/k8x-kube/tests/server_version.rs` | 11 | **đỏ 10**; xanh 1 guard (`sanitize_returns_none_when_nothing_is_displayable`) |
| `crates/k8x-core/tests/wire_version.rs` | 1 | xanh (chốt shape wire `{gitVersion}`) |
| `ui/src/lib/shell/activity.test.ts` | 12 | **đỏ 9**; xanh 3 (hằng số + cùng cluster) |
| `ui/src/lib/shell/shellStore.test.ts` | 33 | **đỏ 24**; xanh 9 guard (no-op/purity) |
| `ui/src/lib/shell/layout.test.ts` | 7 | **đỏ 6**; xanh 1 (input rác → initial) |
| `ui/src/components/shell/TabStrip.test.tsx` | 10 | **đỏ 10** |
| `ui/src/lib/api.version.test.ts` | 2 | **đỏ 2** |
| `ui/src/App.shell.test.tsx` | 14 | **đỏ 14** |
| CS-05/06 cũ (`App.test.tsx`, `App.live.test.tsx`, …, `wire.rs`, `wire_watch.rs`) | — | xanh, phải giữ xanh |
