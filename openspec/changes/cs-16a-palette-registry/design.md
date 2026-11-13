# CS-16a — Design: command registry + palette + `:` jump + namespace switcher + `?` cheat-sheet

- **Zone:** C (`ui/src/**`, docs). **Không Zone A/B**, không Rust, không IPC mới, không `bindings.ts`.
- **Implementer đề xuất:** model rẻ (OpenCode) cho `lib/commands/*` (thuần, test chi tiết) và 2 component; **Sonnet** (escalation) cho bước nối `App.tsx` nếu test cũ `App.*.test.tsx` vỡ sau 2 lần sửa. Thứ tự: `schema` → `when` → `registry` → `keybindings` → `jump` → `palette` → `cheatsheet` → `CheatSheet.tsx` → `CommandPalette.tsx` → `App.tsx`.
- **Phụ thuộc:** CS-05, CS-13a-1 (`searchKinds`/`resolveResource`/`buildKindIndex`, `discoverResources`, `listResourceTable`), CS-18a (shell store), CS-08a/CS-15 (row actions) — đều có trong base `ba01eab`.
- **Deps mới:** không. Overlay tự viết (`<input>` + ARIA listbox, như TabStrip của CS-18a).

## Context

ui-shell §5.1 (palette = 1 input: không prefix = tìm resource, `>` = command, `:` = jump; grammar P1 tối thiểu `:<kind-alias>`/`:ctx`/`:ns`; switcher ≤ 2 thao tác, gõ tay ns khi không có quyền list), §6.1 (ID `domain.verb` ổn định từ CS-16), §6.2 (when grammar + context keys), §6.3 (bảng phím + quy tắc: không `Ctrl+Alt+*`, terminal passthrough, `?` theo ngữ cảnh + migration note k9s), §9 (untrusted → text), §10 (a11y), §13.9 (chấp nhận `Ctrl+Shift+K/N`, `?`, sentinel `"*"`), §13.11 (**`workbench.quickOpen` = `Ctrl+P`; `Ctrl+K` không gán**). DECISIONS #29 (không ghi kubeconfig), #33 (registry = cổng cho app-control tools của CS-20).

## Lệch có chủ đích (ghi vào ui-shell §20 trong cùng change)

1. **`risk` (§6.1) → `mutating: boolean` ở P1.** Enum `Risk` (k8x-core) chưa có binding TS; P1 không có lệnh ghi. CS-12 (mutations) thêm `risk` additive khi có lệnh phá huỷ.
2. **Không prefix = tìm *loại* resource** (kinds mode, Ctrl+P). Object hits (go-to 1 bước) = CS-16b.
3. **Phím view-local không reroute** qua resolver global: `/`, `Esc`, `r` (onViewKeyDown của App), `Enter`/`d`/`l` (PodsTable), phím logs view (LogsView). Chúng được **đăng ký** (descriptor + `Keybinding handledBy: "view"`) để palette/cheat-sheet liệt kê; view vẫn tự xử lý. Row actions (`inspect`/`describe`/`logs` của `PodRowActions`) đi qua `dispatch` với source `menu`.
4. **Chưa làm ở CS-16a:** chord `g o`/`g w`/…; `workbench.nextTab/prevTab` (`Ctrl+Shift+]` ra `}` trên layout US khi giữ Shift — cần quyết định dùng `event.code`); `workbench.toggleSidebar` (chưa có zone trái); `settings.open` (CS-07); `workbench.openCliBar` / phím `:` toàn cục (P2 — `:` chỉ có trong ô palette); `resource.shell/yaml/portForward` (đăng ký cùng CS-10/09/11).
5. **`switchNamespace` mở (dedupe) tab Pods mới** pin ns đã chọn, **không** đổi ns của tab hiện tại (activity pin — UXR-1/§3; `Alt+←` quay về ns trước). Câu hỏi mở Q1.
6. **`:deploy` mở activity `resources`** (`target = gvrKey`) dù body vẫn là placeholder "Not available yet" tới khi CS-13a-2 land (Q2).
7. **`inputFocus` gồm cả `<select>`** (ContextPicker). Hệ quả duy nhất khác B97: macOS + focus trên `<select>` + `Option+←/→` không còn bị chặn (native). Không test cũ nào phủ.

## Frozen interfaces

Nguồn sự thật = các file stub đã commit (`ui/src/lib/commands/*.ts`, `ui/src/components/palette/*.tsx` — header mỗi file là contract chi tiết). Tóm tắt:

### `schema.ts`
```ts
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [k: string]: JsonValue };
export type StringSchema = { type: "string"; maxLength: number; minLength?: number; enum?: readonly string[]; pattern?: string; description?: string };
export type BooleanSchema = { type: "boolean"; description?: string };
export type ArgsSchema = { type: "object"; properties: Readonly<Record<string, StringSchema | BooleanSchema>>; required: readonly string[]; additionalProperties: false };
export type CommandArgs = Readonly<Record<string, string | boolean>>;
export type ArgsError = { path: string | null; reason: "notObject"|"forbiddenKey"|"unknownProperty"|"missing"|"type"|"tooShort"|"tooLong"|"enum"|"pattern" };
export function validateArgs(schema: ArgsSchema, args: unknown): { ok: true; value: CommandArgs } | { ok: false; error: ArgsError };
// + FORBIDDEN_ARG_KEYS, DNS1123_LABEL_PATTERN, NAMESPACE_ARG_PATTERN, DNS1123_SUBDOMAIN_PATTERN,
//   CONTEXT_NAME_PATTERN, GVR_KEY_PATTERN, PALETTE_TEXT_PATTERN, EMPTY_ARGS
```
Schema là tập con JSON Schema thật ⇒ CS-20 đưa thẳng vào MCP `inputSchema`. Validate: plain object (proto `Object.prototype`/`null`), own keys, khoá cấm → lạ → theo thứ tự `properties`; lỗi không bao giờ echo value hay khoá lạ.

### `when.ts`
```ts
export const MAX_WHEN_LEN = 256; export const MAX_WHEN_DEPTH = 16;
export type WhenContext = Readonly<Record<string, boolean | string>>;
export type WhenExpr = {op:"true"} | {op:"key";key} | {op:"eq";key;value} | {op:"not";expr} | {op:"and";left;right} | {op:"or";left;right};
export function parseWhen(src: string): WhenExpr | null;
export function evalWhen(expr: WhenExpr, ctx: WhenContext): boolean;
export function whenMatches(src: string, ctx: WhenContext): boolean;
```
Precedence `!` > `&&` > `||`; own keys only; không `eval`.

**Context keys App cung cấp (CS-16a):** `inputFocus`, `tableFocus` (từ `focusFacts(event.target)` lúc keydown), `terminalFocus` = `false`, `editorFocus` = `false` (CS-10/09 đặt), `paletteOpen` (palette **hoặc** cheat-sheet đang mở), `clusterConnected` (`pinned !== null`), `hasTabs`, `activeActivityKind` (tab active zone main, `""` nếu không), `focusedActivityKind` (mới — `focusedActivity(shell)?.kind ?? ""`), `isMac` (mới — cùng phép thử platform của B97). `clusterEnv`/`aiEnabled` chưa đặt (missing ⇒ false).

### `registry.ts`
```ts
export const COMMAND_IDS = [/* 18, xem bảng */] as const; export type CommandId = (typeof COMMAND_IDS)[number];
export const COMMAND_ID_PATTERN = /^(workbench|view|resource|table)\.[a-z][A-Za-z]*(\.[a-z][A-Za-z]*)?$/;
export type CommandSource = "keyboard" | "palette" | "menu" | "agent";
export type CommandDescriptor = { id; title; category: "Workbench"|"View"|"Resource"|"Table"; when: string; mutating: boolean; agentAllowed: boolean; args: ArgsSchema; cliEquivalent: string | null };
export const COMMANDS: readonly CommandDescriptor[];
export type CommandOutcome = { ok: true; value?: JsonValue } | { ok: false; code: "unavailable" | "failed"; message: string };
export type CommandHandler = (args: CommandArgs, source: CommandSource) => CommandOutcome;
export type DispatchErrorCode = "invalidRequest"|"unknownCommand"|"agentForbidden"|"invalidArgs"|"disabled"|"approvalRequired"|"unavailable"|"failed";
export type DispatchResult = { ok: true; id: CommandId; value: JsonValue } | { ok: false; id: CommandId | null; code: DispatchErrorCode; message: string };
export type CommandRequest = { id: unknown; args?: unknown; source: unknown };
export type AuditEntry = { seq; atMs; id: CommandId | null; source: CommandSource | null; args: CommandArgs | null; outcome: "ok" | DispatchErrorCode };
export const AUDIT_LIMIT = 200;
export type CommandRegistry = { descriptors(); descriptor(id: string); setHandlers(h); hasHandler(id); isEnabled(id, ctx); dispatch(req, ctx): DispatchResult; audit() };
export function createCommandRegistry(options?: { catalog?; now? }): CommandRegistry;
```
`dispatch` **đồng bộ**, thứ tự kiểm (lỗi đầu tiên thắng, mỗi lần đúng 1 audit entry): source → id (own key) → `agent && !agentAllowed` ⇒ `agentForbidden` "<id> is not available to agents" (args không đọc, audit `args: null`) → args → `when` → `mutating && agent` ⇒ `approvalRequired` → handler thiếu ⇒ `unavailable` → handler throw ⇒ `failed` "command failed". Không log. Hiệu ứng async (connect/watch) quan sát qua state app — CS-20 đọc "user đang nhìn gì" từ shell state, không chờ trong dispatch.

**Bất biến cho CS-20 (DECISIONS #33):** descriptor là JSON thuần (test round-trip); **không lệnh nào nhận `clusterId`** — lệnh luôn tác động lên cluster của window, đổi cluster chỉ qua `workbench.switchContext` = luồng connect thường (không ghi kubeconfig, DECISIONS #29); **agent gắn 1 window, không bao giờ đổi context (DECISIONS #34)** — `workbench.switchContext` có `agentAllowed: false`, mọi lệnh khác `true`; lệnh `mutating` bị từ chối với `agent` tới khi CS-20 có approval trong UI; audit ring lưu args **đã validate** (tên ns/pod/context — không secret) và chỉ trong bộ nhớ.

### Catalog P1 (18 lệnh — ID ổn định từ đây, C2)

| ID | Args (validated) | Descriptor `when` | Phím (global / view) | Handler (App) |
|---|---|---|---|---|
| `workbench.showPalette` | `{text?: ≤256, không control}` | — | `Ctrl/Cmd+Shift+P` → `{text:">"}` | mở palette với `text ?? ""` |
| `workbench.quickOpen` | `{}` | — | `Ctrl/Cmd+P` (`!terminalFocus`) | mở palette `""` (kinds mode) |
| `workbench.switchContext` | `{context?: 1..253, không control}` | — | `Ctrl/Cmd+Shift+K` (`!terminalFocus`) | không arg → palette `:ctx `; có arg → phải **trùng chính xác** 1 tên trong `contexts` (ngược lại `failed` "unknown context") → `selectContext(name)` (luồng connect CS-05/18b) → `{ok, value:{context}}` |
| `workbench.switchNamespace` | `{namespace?: label \| "*"}` | `clusterConnected` | `Ctrl/Cmd+Shift+N` (`!terminalFocus`) | không arg → palette `:ns `; có arg → shell `open {workloads, pinned.id, namespace, PODS_TARGET}` (dedupe) → `{namespace}` |
| `workbench.showKeybindings` | `{}` | — | `?` (`!inputFocus && !terminalFocus && !editorFocus && !paletteOpen`) | mở cheat-sheet với ctx đã chụp lúc dispatch |
| `workbench.navigateBack` / `navigateForward` | `{}` | — | `Alt+←/→` (`!(isMac && inputFocus)`) | shell `navigateBack/Forward` |
| `workbench.togglePanel` | `{}` | — | `Ctrl/Cmd+J` | shell `toggleZone bottom` |
| `workbench.toggleAuxBar` | `{}` | — | `Ctrl/Cmd+Shift+Y` | shell `toggleZone right` |
| `workbench.closeAllTabs` | `{zone?: main\|bottom\|right}` | `hasTabs` | (palette) | shell `closeAll {zone}` (pin/session sống sót như CS-18a/15) |
| `workbench.refresh` | `{}` | `clusterConnected` | `r` (view) | không có tab pods live ⇒ `unavailable` "no live pods view"; ngược lại `refresh()` hiện có |
| `view.showWorkloads` | `{namespace?}` | `clusterConnected` | (`:po`) | ns = arg ?? ns của tab pods live ?? `pinned.defaultNamespace` → shell `open` workloads (dedupe) |
| `view.showResource` | `{gvr: GVR key, namespace?}` | `clusterConnected` | (`:<kind>`, Ctrl+P) | `parseGvrKey` null ⇒ `failed` "invalid resource type"; `v1/pods` ⇒ như `view.showWorkloads`; ngược lại shell `open {kind:"resources", pinned.id, namespace: arg ?? ns hiện tại, target: gvrKey}` zone main |
| `resource.openInspector` | `{namespace: label, name: subdomain}` | `clusterConnected` | `Enter` (view) | `openInspector({namespace,name}, focus=false)` hiện có |
| `resource.describe` | như trên | `clusterConnected` | `d` (view) | `openInspector(..., focus=true)` |
| `resource.logs` | như trên | `clusterConnected` | `l` (view) | `openLogs({namespace,name})` hiện có |
| `table.filter` / `table.filter.clear` | `{}` | `tableFocus` | `/`, `Esc` (view) | **không handler** (view-local) ⇒ palette ẩn, dispatch ⇒ `unavailable` |

### `keybindings.ts`
```ts
export type Keybinding = { key: KeyChord; command: CommandId; args?: CommandArgs; when: string; handledBy: "global" | "view" };
export const DEFAULT_KEYBINDINGS: readonly Keybinding[];          // 15 entry, bảng trên
export function chordOf(e: Pick<KeyboardEvent,"key"|"ctrlKey"|"metaKey"|"altKey"|"shiftKey">): KeyChord | null;
export function resolveKeybinding(bindings, chord, ctx): Keybinding | null;   // global only, LAST match wins
export function formatChord(chord, isMac): string;
export function keybindingLabel(bindings, command, isMac): string | null;
export function focusFacts(target: EventTarget | null): { inputFocus: boolean; tableFocus: boolean };
```
Chord `[mod+][alt+][shift+]<key>`; `mod` = Ctrl **hoặc** Cmd (giữ ngữ nghĩa B97); ký tự in được không phải chữ cái bỏ `shift` (`?`, `/`). `tableFocus` = class ngữ nghĩa `pods-grid`/`pods-view` (không test-id).

### `jump.ts`, `palette.ts`, `cheatsheet.ts`
```ts
export type JumpAst = {kind:"empty"} | {kind:"context";name:string|null} | {kind:"namespace";name:string|null} | {kind:"resource";token:string} | {kind:"error";message:string};
export function parseJump(text: string): JumpAst | null;

export type PaletteMode = "command" | "jump" | "kinds";
export type NamespaceList = {state:"idle"} | {state:"loading"} | {state:"ok";names;truncated} | {state:"error";reason};
export type KindsState = {state:"idle"} | {state:"loading"} | {state:"ok";index:KindIndex} | {state:"error";reason};
export type PaletteRequest = { id: CommandId; args: CommandArgs };
export type PaletteItem = { key; label; detail; keybinding: string|null; request: PaletteRequest|null; fill: string|null };
export type PaletteInput = { text; commands; isEnabled(id); keybindings; isMac; contexts; currentContext; currentNamespace; namespaces; kinds };
export function paletteMode(text): PaletteMode; export function paletteNeeds(text): {namespaces;kinds};
export function fuzzyScore(query, candidate): number | null; export function paletteItems(input): PaletteItem[];
export const MAX_PALETTE_ITEMS = 50; export const POD_ALIASES = ["po","pod","pods"];

export function cheatSheet(input: {commands; keybindings; ctx; isMac}): CheatSheetSection[];
export const LOGS_VIEW_KEYS; export const K9S_MIGRATION_NOTES;
```

### Palette items (chi tiết — test `palette.test.ts`)

| Text | Items (theo thứ tự) |
|---|---|
| `>q` | lệnh `isEnabled` + không có `required` arg, trừ `showPalette`/`quickOpen`; điểm = max(fuzzy(q,title), fuzzy(q,id)); điểm giảm dần rồi thứ tự catalog; key `cmd:<id>`, `detail` = category, `keybinding` = `keybindingLabel`; rỗng ⇒ `{key:"none", label:"No matching commands"}` |
| `:` | hint `:po`/`:ctx`/`:ns` (`key hint:*`, `fill` `:po`/`:ctx `/`:ns `, detail `Pods`/`Switch context`/`Switch namespace`) |
| `:<lỗi>` | 1 item inert `key:"error"`, label = message của parser |
| `:ctx q` | contexts có `fuzzyScore(q, name) !== null` (điểm giảm dần, rồi thứ tự list), key `ctx:<name>`, `detail` `current` cho `currentContext`, request `switchContext {context}`; rỗng ⇒ `{key:"ctx:none", label:"No context matches"}` |
| `:ns q` | `switchNamespace` không enabled ⇒ duy nhất `{key:"connect", label:"Connect to a cluster first"}`. Ngược lại: `All namespaces` (`key ns:*`, detail `*`, ns `*`) khi q rỗng hoặc `*`; khi `ok`: tên khớp fuzzy (q ≠ `*`; key `ns:<name>`, detail `current` cho `currentNamespace`); `Use namespace <q>` (`ns:manual`) khi q là DNS-1123 label ≤ 63 và (không `ok` hoặc không có trong list); q không phải label và ≠ `*` ⇒ inert `ns:invalid` "Not a valid namespace name"; cuối cùng status: `idle`/`loading` ⇒ `ns:loading` "Loading namespaces…"; `error` ⇒ `ns:error` "Can't list namespaces — <reason>" detail "Type a namespace name"; `ok && truncated` ⇒ `ns:truncated` "List truncated — type a name to use any namespace" |
| `:<token>` và kinds mode (`text` không prefix, token = text trim) | `view.showResource` không enabled ⇒ duy nhất `connect`. Ngược lại: token ∈ `POD_ALIASES` ⇒ item `kind:v1/pods` label `Pod` detail `v1 · namespaced` request `view.showWorkloads {}`; khi `ok`: `searchKinds(index, token, MAX)` → bỏ `v1/pods` nếu đã có; `v1/pods` ⇒ `view.showWorkloads {}`, khác ⇒ `view.showResource {gvr}` + `namespace:"*"` nếu cluster-scoped; key `kind:<gvrKey>`, label = `entry.label`, detail `<group/version | version> · namespaced\|cluster`; status: `idle`/`loading` ⇒ `kinds:loading` "Loading resource types…"; `error` ⇒ `kinds:error` "Can't load resource types — <reason>"; `ok` + không item nào ⇒ `kinds:none` "No resource type matches" |

Mọi item inert: `keybinding:null, request:null, fill:null, detail:""` (trừ khi ghi khác). Danh sách cắt `MAX_PALETTE_ITEMS`; key duy nhất. `fuzzyScore`: equal > prefix > substring > subsequence, không phân biệt hoa thường.

### Components
`CommandPalette(props: CommandPaletteProps)` và `CheatSheet(props: CheatSheetProps)` — contract DOM/phím trong header file stub (test `CommandPalette.test.tsx`, `CheatSheet.test.tsx`). Điểm chốt: `role="dialog" aria-modal`, combobox + listbox + `aria-activedescendant`, Enter = `onClose()` **rồi** `onRun(request)`, Esc đóng, Tab bị nuốt, loader gọi tối đa 1 lần/mount, lý do lỗi loader chỉ lấy `err.reason` (IpcError k8s) hoặc "request failed" (không bao giờ message của `Error`), text-only.

## App wiring (`ui/src/App.tsx`)

1. `const registryRef = useRef<CommandRegistry | null>(null)` → `createCommandRegistry()` một lần/App.
2. Mỗi render: `registry.setHandlers({...})` cho 16 lệnh có handler (bảng catalog). Handler trả `CommandOutcome`, không throw; không lệnh nào truyền `clusterId`.
3. **Thay listener B97** bằng 1 listener `keydown` duy nhất trên `window`: `chord = chordOf(e)`; `ctx = whenContext(e.target)` (focusFacts + app facts ở §when.ts); `b = resolveKeybinding(DEFAULT_KEYBINDINGS, chord, ctx)`; có `b` ⇒ `e.preventDefault()` **luôn** (kể cả khi dispatch ra `disabled` — `Ctrl+P` không được mở hộp in, `Alt+←` không được reload WebView2) rồi `lastCtxRef.current = ctx; registry.dispatch({id: b.command, args: b.args ?? {}, source: "keyboard"}, ctx)`. Kết quả lỗi bỏ qua im lặng (không log). Listener đọc state qua ref (đăng ký 1 lần).
4. Overlay state: `{kind:"palette", text, ctx, seq} | {kind:"cheatsheet", ctx} | null`. Mở overlay lưu `document.activeElement` (HTMLElement) để **trả focus khi đóng** (Esc/backdrop/run). Mở palette khi đang mở = thay text (key `seq` mới ⇒ remount). Cheat-sheet dùng ctx của lần dispatch mở nó (chụp **trước** khi overlay lấy focus) ⇒ `?` từ grid hiện mục Table.
5. Palette props: `commands = COMMANDS`, `isEnabled = id => registry.isEnabled(id, ctx mở palette + app facts hiện tại)`, `contexts = contexts?.map(c => c.name) ?? []`, `currentContext = pinned?.id ?? null`, `currentNamespace` = ns tab pods live ?? `pinned?.defaultNamespace ?? null`; `loadNamespaces` = `listResourceTable({clusterId: pinned.id, group:"", version:"v1", resource:"namespaces", namespace:null, allNamespaces:false, labelSelector:null, fieldSelector:null, limit:500, continueToken:null})` → `{names: rows.map(r => r.name), truncated: continueToken !== null}` (không có `pinned` ⇒ reject); `loadKinds` = `discoverResources(pinned.id)` → `buildKindIndex`. `onRun(req)` ⇒ `registry.dispatch({...req, source:"palette"}, ctx)` với ctx = focus facts lúc mở + app facts hiện tại + `paletteOpen:false`.
6. Row actions (`rowActions` của PodsTable) ⇒ `dispatch` `resource.openInspector|describe|logs {namespace: pod.namespace, name: pod.name}` source `menu` — hành vi giữ nguyên (test CS-08a/15).
7. `onViewKeyDown` (`/`, `r`) và PodsTable **không đổi**. Thêm class `pods-view` vào div `data-testid="pods-view"` (marker ngữ nghĩa cho `focusFacts`).
8. Render overlay ở cuối root (ngoài zone). Không `dangerouslySetInnerHTML`; màu qua token.

## Mini threat model (Zone C, nhưng registry là bề mặt CS-20)

| Mối đe doạ | Giảm thiểu (có test) |
|---|---|
| Args độc (agent/palette) gây prototype pollution / vượt quyền | `validateArgs` own keys, cấm `__proto__`/`constructor`/`prototype`, `additionalProperties:false`, pattern + độ dài; giá trị/khoá lạ không bao giờ echo (`schema.test`, `registry.test`) |
| Lệnh nhắm cluster chưa connect / bỏ qua luồng connect | Không lệnh nào nhận `clusterId` (test catalog); `switchContext` chỉ nhận tên có trong `listContexts` và chạy `selectContext` (pin, auth-wait, không ghi kubeconfig — DECISIONS #29) |
| Bỏ qua guard sẵn có | `switchNamespace`/`showWorkloads` đi qua shell `open` + watch hiện có ⇒ dedupe, pin context, gate UXR-10 (`allowLarge:false` — test App); RBAC do API server; không lệnh ghi (`mutating` false, `agent` + mutating ⇒ `approvalRequired`) |
| Tên context/ns/kind độc (HTML/ANSI/bidi) | render text-only (test hostile name ở palette, cheat-sheet); `CONTEXT_NAME_PATTERN` loại control; palette parser loại control |
| Lộ secret qua lỗi/log | Không `console`; handler throw ⇒ "command failed" cố định; lỗi loader chỉ dùng `reason` của IpcError (đã sanitize phía Rust — CS-H1) hoặc "request failed" |
| DoS (when/parse/palette) | `MAX_WHEN_LEN`/`MAX_WHEN_DEPTH`, `MAX_JUMP_LEN`, `MAX_PALETTE_ITEMS`, audit ring `AUDIT_LIMIT`, namespaces `limit:500` 1 trang, `searchKinds` ngân sách 50 ms (CS-13a-1) |
| Phím bị webview nuốt/kích hoạt hành vi trình duyệt | binding khớp ⇒ `preventDefault` luôn (`Ctrl+P` print, `Alt+←` back); `Ctrl+K` không gán |

## Evidence plan

- **EVD-cs-16a-1** (log tự động — bắt buộc): `just ui-check` (tsc + eslint + vitest toàn bộ) + `BASE_REF=ba01eab just guard`.
- **EVD-cs-16a-2** (GUI, `deferred (pre-demo)` theo DECISIONS #32): ảnh palette `>`; `Ctrl+Shift+N` → `:ns ` có danh sách ns + chọn → tab Pods mới; `:deploy`; `?` cheat-sheet từ grid (có mục Table + ghi chú k9s); `Ctrl+P` không mở hộp in trên WebView2.

## Câu hỏi mở (mặc định đã chọn — implementer theo mặc định)

- **Q1** `switchNamespace` đổi ns của tab hiện tại (kiểu k9s) hay mở tab mới? **Mặc định: mở/dedupe tab mới** (activity pin, back/forward quay lại ns trước). Đổi tại chỗ = action shell mới (additive) ở change sau nếu maintainer muốn.
- **Q2** `:deploy` trước CS-13a-2: **mặc định mở activity `resources` (placeholder)**; CS-13a-2 dùng quy ước `target = gvrKey`, `namespace` = ns hiện tại hoặc `"*"` cho kind cluster-scoped.
- **Q3** Phím `:` toàn cục (k9s) — **mặc định không gán ở P1** (§6.3 `workbench.openCliBar` = P2); dùng `Ctrl+Shift+P` rồi gõ `:`.
- **Q4** Chord `g w`/`g o`, `nextTab/prevTab` — **mặc định CS-16b hoặc change keybindings.json (CS-07)**.
- **Q5** `workbench.switchContext` sang context đang là window cluster — **mặc định chạy lại `selectContext`** (hành vi picker hiện có: reconnect + focus tab dedupe).
