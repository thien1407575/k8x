# Design: UI Shell — layout, navigation, activities, keybinding, trạng thái

> **Trạng thái:** **Draft v0.1 — chờ Claude review** · **Ngày:** 2026-11-11 · **Tác giả:** designer agent (OpenCode) theo design gate (DECISIONS #28, `docs/agent/01-workflow.md` §Design gate)
> **Vai trò:** doc **nền dùng chung** cho mọi change UI từ CS-05 trở đi. Mỗi `ui-ux.md` per-change phải trích dẫn (không chép lại) các mục: ma trận trạng thái (§7), quy tắc untrusted (§9), keybinding/when (§6), banner (§4).
> **Nguồn quyết định:** [`reviews/2026-11-11-foundation-review.md`](./reviews/2026-11-11-foundation-review.md) §4 (mục "Quyết định cần chốt cho ui-shell.md" — doc này đáp ứng từng gạch đầu dòng ở đó) · [`PRINCIPLES.md`](../PRINCIPLES.md) D1–D10, C1–C8 · [`DECISIONS.md`](../DECISIONS.md) #8/#9/#18/#19/#21, mục E · [`PLAN.md`](../PLAN.md) ADR-001/007/008/009/010 · [`ARCHITECTURE.md`](../ARCHITECTURE.md) §5/§6/§8 · [`windowing-panels.md`](./windowing-panels.md) · [`terminal-ui-mapping.md`](./terminal-ui-mapping.md) · [`k8x-ui-demo.html`](./k8x-ui-demo.html) (Design notes) · code thật: `crates/k8x-app/tauri.conf.json`, `ui/src/App.tsx`, `ui/src/index.css`, `ui/src/lib/bindings.ts`.
> **Tham chiếu IPC:** mọi command/event nhắc tới ở đây được định nghĩa trong [`ipc-contract.md`](./ipc-contract.md).

---

## 1. Phạm vi & hiện trạng

- Doc này chốt: layout shell (zones), cluster banner + trạng thái toàn cục, navigation + danh sách activities/views theo phase, command registry + default keybinding + when-clause, theme light/dark, quy ước render nội dung untrusted, a11y.
- **Hiện trạng code (2026-11-11):** `ui/src/App.tsx` là scaffold P0 (titlebar + sidebar tĩnh + statusbar, chưa có `components/`); window `main` min 1100×700, theme Dark (`crates/k8x-app/tauri.conf.json`); token màu nằm ở `ui/src/index.css` (`@theme`, k8x-dark). IPC mới có `app_info`/`app-ready` (`ui/src/lib/bindings.ts`).
- Demo HTML v0.3 là **draft định hướng visual**, không phải spec pixel và **không phải tham chiếu a11y** (nav trong demo là `<div>`, không có `aria-*`/`role`/`tabindex` — foundation-review §1). Demo còn 5 điểm lệch quyết định chưa sửa (foundation-review §6 action #5) — khi xung đột, **doc này + DECISIONS/PRINCIPLES thắng demo** (xem §11).

## 2. Layout shell

### 2.1 Mockup ASCII (window `main`, trạng thái connected)

```
┌───────────────────────────────────────────────────────────────────────────────────────────┐
│ TITLEBAR  k8x │ [◆ prod-eu-west ·PROD· v1.33.2 ▾] [ns: checkout ▾] [🔍 Search… Ctrl+Shift+P] [✦ AI: off] [⚙] │
├──────┬─────────────────┬───────────────────────────────────────────────┬──────────────────┤
│ ACT. │ LEFT SIDEBAR    │ MAIN AREA                                     │ RIGHT SIDEBAR    │
│ RAIL │                 │ ┌─────────────┬──────────────┬───┐            │ (aux bar)        │
│      │ Navigate        │ │▦ Workloads  │📄 api.yaml ✕ │ + │            │ ┌──────────────┐ │
│ ◉ ▦  │  ◉ Overview g o │ ├─────────────┴──────────────┴───┤            │ │📌 Inspector  │ │
│ ⌘ 📄 │  ▦ Workloads g w│ │                                 │            │ │  Overview    │ │
│ ✦ ⚙  │  ⌘ Topology  g t│ │   bảng resource / Monaco YAML   │            │ │  YAML        │ │
│      │ Activities (D8) │ │   / diff / topology             │            │ │  Events      │ │
│      │  📄 api.yaml    │ │                                 │            │ │  ✦ Ask AI    │ │
│      │  ▤ logs pod-x   │ │                                 │            │ └──────────────┘ │
│      │  🖗 Sessions    │ ├─────────────────────────────────┴────────────┤  Inspector là     │
│      │ System          │ │ BOTTOM PANEL                                 │  activity mặc     │
│      │  ✦ AI (P3)      │ │ [🖥 TERMINAL] [▤ LOGS] [⚠ PROBLEMS]          │  định (windowing  │
│      │  ⚙ Settings Ctrl,│ │ $ kubectl get pods -n checkout …            │  §10 câu 1)       │
├──────┴─────────────────┴────────────────────────────────────────────────┴──────────────────┤
│ STATUSBAR ● prod-eu-west connected │ RBAC: …patch denied │ api 42ms · watchers 7 │ ⇄ :8080 │ ✦ tokens 51.2k/150k │ k8x 0.1.0 · audit #A-2291 │
└─────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 Danh sách zone

| Zone | Nội dung | Phase | Nguồn |
|---|---|---|---|
| **Titlebar** | cluster banner (pill) + ns picker + palette/search trigger + AI pill + gear | P1 (banner: CS-05) | foundation-review §4; demo titlebar; D4 |
| **Activity rail + left sidebar** | nav theo use-case + danh sách activities pinned | P1 | demo sidebar; D8; ADR-007 (activities/taskbar kiểu Headlamp) |
| **Main area** | tab strip + nội dung activity (bảng, Monaco, diff, topology…) | P1 (CS-05 mở đầu bằng PodsTable) | windowing §2 (zone `main`) |
| **Bottom panel** | tab strip: Terminal / Logs / Problems | P1 | windowing §2 (zone `bottom`) |
| **Right sidebar (aux)** | tab strip: Inspector / AI chat / Terminal (sau khi user đẩy sang) | P1 | windowing §2/§4.1/§10 |
| **Statusbar** | kết nối, RBAC tóm tắt, watchers/latency, port-forward badge (CS-11), token/budget AI (P3), version + audit id | P1 từng phần theo CS | demo statusbar; TASKS CS-11 |

- Kích thước tối thiểu window `main`: **1100×700** (`crates/k8x-app/tauri.conf.json` `minWidth/minHeight`). Pop-out/floating window có min size riêng — giá trị cụ thể chốt trong OpenSpec change P2 (foundation-review §4; §11 câu 6 dưới đây).
- **Phase per zone** (foundation-review §4): P1 = main + bottom + right với **Move-to qua context menu/command**; DnD kéo-thả giữa các zone = P1 nếu rẻ, ngược lại dời P2; left zone **nhận tab** (user đẩy activity vào left) = P2.
- Mọi zone ẩn/hiện được bằng command (§6); arrangement persist vào `layout.json` **khoá theo cluster context/profile** (`layouts["<context>"]`, `layouts["fleet"]`), **không theo `windowId`** (windowing §5, ADR-010). Phần ghi `layout.json` thuộc crate `k8x-config` = **Zone A** (foundation-review §2): UI cập nhật optimistic + Rust xác nhận/rollback; model rẻ chỉ làm phần UI.
- v1 **không** dùng multi-webview trong 1 window — panes là DOM (windowing §3).

### 2.3 Diagram — mô hình activity/zone/window

```mermaid
flowchart TB
  subgraph WIN["Window (WebviewWindow — label 'main', P2+: 'cw-n'/'pop-n'/'fleet-n')"]
    TB2[Titlebar<br/>banner + ns picker + palette + AI pill]
    subgraph ZONES["4 zone — mỗi zone là một tab-strip"]
      L[Left sidebar<br/>nav + activities]
      M[Main area]
      B[Bottom panel]
      R[Right sidebar aux]
    end
    SB[Statusbar]
    TB2 --- ZONES --- SB
  end
  A["Activity = tab<br/>{id, kind, target, zone, pinned, sessionId?}"]
  A -->|"Move to ▸ (P1) / DnD (P1 nếu rẻ, else P2)"| ZONES
  A -->|"Pop out (P2)"| FW[Floating window<br/>activity + banner, không sidebar]
  A -.->|"sessionId? (W5)"| SM["Rust SessionManager<br/>(PTY/log/pf/agent — sống ngoài window)"]
  LJ["layout.json — khoá theo cluster context/profile<br/>(Zone A: k8x-config)"] <-->|"2 chiều, debounce 500ms"| ZONES
```

(Nguồn: windowing-panels §2/§4/§5, ADR-010, PRINCIPLES D8/D10, foundation-review §2 — label window là **đề xuất sơ đồ label** chờ Zone A chốt capability, xem §11 câu 5.)

## 3. Activity model & quy tắc tab

- **Activity** = đơn vị tab: `{ id, kind, target, zone, pinned, sessionId? }` (foundation-review §4). `target` = đối tượng của activity (ResourceId/GVR + ns + name, hoặc session id, hoặc rỗng với overview/settings).
- `kind` là **enum đóng**: `overview | workloads | inspector | yaml | diff | logs | terminal | sessions | settings | topology | ai` (foundation-review §4). Thêm kind mới = sửa doc này qua PR (không mở rộng tuỳ tiện trong change per-feature).
- **Mở trùng:** mặc định focus tab cũ cùng `kind + target + zone` (không nhân bản); giữ Shift khi mở = tab mới. Giới hạn số tab/zone: **20** (đề xuất của doc này — vượt thì đóng tab không-pin cũ nhất theo LRU; giá trị chốt khi implement P1, có setting C3).
- **Pin (D8):** activity pinned khôi phục được sau restart theo `layout.json`; đóng tab terminal/logs **không giết session** (W5 — windowing §4.1); "Stop session" là lệnh riêng có confirm.
- **Quy tắc W5/W7:** không ship cơ chế "đóng tab không giết session" (W5) trước khi có **Sessions panel + idle timeout** (W7) — foundation-review §2 BLOCKER; việc thêm CS cho shell/Sessions panel là hành động của task-planner (foundation-review §6 action #3), doc này chỉ ghi quy tắc ràng buộc.
- Tab context-menu: **Move to ▸** (Main/Bottom/Right/Left) · **Pop out** (P2) · **Pin** · **Split right** (P2+) · **Close** · **Stop session** (windowing §4.1).

## 4. Cluster banner & trạng thái toàn cục (D4)

### 4.1 Banner

- **Luôn hiển thị, không tắt được** (D4); mọi window kể cả floating (W6); E2E test "window không banner = fail" (windowing §4.3).
- Nội dung bắt buộc (foundation-review §4): **context name · cluster env (chip `PROD`/`staging`/`dev`/`unclassified`) · server version · trạng thái kết nối**.
- **Phân loại prod:** setting `cluster.profiles.<ctx>.environment` = `prod | staging | dev | unknown` (foundation-review §4). Mặc định là heuristic **fail-safe**: tên context khớp `prod|prd|live` → `prod`; `unknown` → chip "unclassified". **Không có toggle bật/tắt prod accent** — đây là phân loại, không phải feature tắt được (foundation-review §1 sửa lỗi demo; D4).
- Prod: accent đỏ (token `--color-prod`, `ui/src/index.css`) trên banner + viền window (windowing §4.3). Fleet window: banner "Multi-cluster", accent prod nếu **bất kỳ** cluster thành viên là prod (foundation-review §2 MINOR).
- Trạng thái **chưa connect** vẫn có banner hợp lệ: `No cluster` (foundation-review §2 MINOR — W6).

### 4.2 State machine kết nối (toàn cục, per cluster window)

```mermaid
stateDiagram-v2
  [*] --> NoContext: 0 context trong kubeconfig
  [*] --> NoCluster: có context, chưa connect
  NoCluster --> Connecting: cluster_connect(ctx)
  Connecting --> Connected: ClusterDto + /version OK
  Connecting --> Disconnected: lỗi (IpcError.auth/config/k8s)
  Connected --> Reconnecting: mất kết nối / watch 410 liên tục
  Reconnecting --> Connected: backoff+jitter thành công
  Reconnecting --> Disconnected: hết retry / user disconnect
  Connected --> NoCluster: cluster_disconnect
  Disconnected --> Connecting: user retry
  NoContext --> NoCluster: user thêm kubeconfig
```

| Trạng thái | Banner hiển thị | Dữ liệu trong view | Nguồn |
|---|---|---|---|
| `NoContext` | `No cluster` + nút "Add kubeconfig…" (empty state D7) | — | foundation-review §2 MINOR; `crates/k8x-kube/src/kubeconfig/mod.rs` (0 context → list rỗng) |
| `NoCluster` | `No cluster` + ContextPicker | — | `ui/src/App.tsx` ("no cluster connected") |
| `Connecting` | `Connecting <ctx>…` (spinner + chữ) | skeleton (§7) | CS-05 `cluster_connect` |
| `Connected` | `<ctx> · env · vX.Y.Z · connected` (xanh) | live | CS-05 |
| `Reconnecting` | vàng `Reconnecting… (retry N)` | giữ dữ liệu cũ + nhãn `stale since <time>` | foundation-review §2 MAJOR; PLAN §11.1 (backoff không mất state) |
| `Disconnected` | đỏ `Disconnected` + nút Reconnect + lý do từ `IpcError` | mờ + `stale since…` | foundation-review §2/§4 |
| `Multi-cluster` | fleet window (P3) | read-only | windowing §2 |

- **Permission denied (403)** không phải trạng thái banner — là trạng thái **per-view/per-action** trong ma trận §7 (D6/D7).
- Session (terminal/logs/pf) có state riêng: `live | reconnecting | ended(reason) | detached` (foundation-review §4): log/pf tự reconnect có backoff; exec WebSocket đứt = `ended`, nút "Reopen"; banner window hiển thị `disconnected/reconnecting` + dữ liệu `stale since…`.

## 5. Navigation & danh sách activities/views

### 5.1 Route nội bộ

- Mỗi view có route/deep-link nội bộ dùng **chung grammar với CLI bar** (C8/ADR-009): dạng `workloads?ns=<ns>&sel=<labelSelector>` (foundation-review §4). Deep link ngoài `k8x://…` chỉ **điều hướng**, không tự `connect`, không mutate (windowing §6 + foundation-review §2 MAJOR — deep link tới cluster chưa connect hiện prompt "Connect to \<ctx\>?").
- **Namespace:** quy tắc "all namespaces" vs ns cụ thể; ns mặc định = `ClusterDto.defaultNamespace` (CS-05 design.md — frozen). Khi chọn "all namespaces", bảng thêm cột `Namespace` (foundation-review §4).
- **Palette = một input duy nhất** (chốt theo đề xuất foundation-review §1 MINOR): không prefix = resource search; `>` = command mode; **`:` = chuyển sang CLI mode dùng chung `CliParser` với CLI bar** — không tồn tại 2 parser cho 2 bề mặt.

### 5.2 Danh sách view theo phase

Phase badge bắt buộc trong demo và doc per-change (foundation-review §1 MINOR — chặn scope creep).

| View / Activity | `kind` | Phase | Change | Ghi chú |
|---|---|---|---|---|
| ContextPicker + connect | (titlebar) | **P0** | CS-05 | frozen (`openspec/changes/cs-05-ipc-ui-pods/design.md`) |
| Pods table (tĩnh) | `workloads` | **P0** | CS-05 | cột §5.3; loading/empty/error ngay từ CS-05 (foundation-review §1) |
| Live table (watch) + filter | `workloads` | **P1** | CS-06 | watch-batch event — `ipc-contract.md` §6 |
| Settings UI 2 chiều | `settings` | **P1** | CS-07 | JSON là nguồn sự thật (ADR-008 L1, C3/C6/C7) |
| Inspector (Describe + Events) | `inspector` | **P1** | CS-08 | activity pin được (D8), mặc định ở right sidebar |
| YAML view/edit + Diff (dry-run→diff→SSA→verify) | `yaml`, `diff` | **P1** | CS-09 | Monaco lazy-load (DECISIONS #10); dialog Destructive (gõ tên + blast radius + dry-run, D5) phải có mockup trước CS-12 (foundation-review §1 MINOR) |
| Terminal (local shell + pod exec) | `terminal` | **P1** | CS-10 | `SessionKind::{LocalShell, PodExec}` (foundation-review §3 BLOCKER) |
| Logs viewer (UI activity) | `logs` | **P1** | — | CS-04 chỉ làm CLI `k8x logs`; TASKS.md chưa có CS riêng cho logs UI — §11 câu 4 |
| Port-forward + statusbar badge | (statusbar) | **P1** | CS-11 | pf do k8x tạo mới stop được từ UI; pf chạy trong terminal chỉ hiện badge (foundation-review §3 MAJOR) |
| Mutations confirm (delete/scale/restart) | (dialog/menu) | **P1** | CS-12 | D5/D6; RBAC check `auth_can_i` |
| CRD browser | `workloads` | **P1** | CS-13 | discovery + schema cho Monaco |
| Overview | `overview` | **P1** | — | stat cards **cluster-scoped** cần trạng thái "no permission (verb/resource)" per card (D6) + "metrics unavailable"; CPU/Mem charts = P2 (foundation-review §1 MAJOR) |
| Sessions panel | `sessions` | **P1** (cùng CS-10) | — | W7; xem §3 và §11 câu 3 |
| Command palette + command registry | (overlay) | **P1** | — | D2 yêu cầu palette phủ mọi action; PLAN §6.1 "keyboard palette" P1; mâu thuẫn PLAN P2 — §11 câu 2 |
| Topology | `topology` | **P2** | — | foundation-review §1 MINOR (phase badge) |
| CLI bar `:` | (overlay) | **P2** | — | surface phụ intent layer (ADR-009) |
| Terminal ⇄ UI mapping (chip/linkify) | (decoration) | **P2** | — | terminal-ui-mapping §8 |
| Mirror `-f`/`-w` + sensitive + Ask AI on selection | — | **P3** | — | terminal-ui-mapping §8 |
| Pop-out floating window | — | **P2** | — | windowing §8 |
| Window per cluster + fleet + restore | — | **P3** | — | windowing §8; `WindowManager` stub từ P1 |
| AI Assistant chat | `ai` | **P3** | — | AI **tắt mặc định, opt-in** (#18); không provider mặc định — wizard (#19); budget mặc định **150k** co theo context window (#21) |

Nav nhóm "Network / Storage / Config / RBAC / Helm" trong demo: chưa có `kind` riêng trong enum đóng — §11 câu 1.

### 5.3 Bảng resource (chuẩn chung)

- **Cột P1 của Pods (chốt tường minh theo `PodRow` frozen):** `Status · Name · Ready · Restarts · Node · IP · Age`; thêm cột `Namespace` khi chọn "all namespaces". **CPU/Mem = P2** (metrics; `PodRow` không có — foundation-review §1 MAJOR).
- **Virtual scroll** (TanStack Virtual, ADR-007) + **"load more"/continue token** — **không đánh số trang** (foundation-review §1 MINOR: pagination ≠ virtualization; demo "trang 1/9 (limit 500)" là fixture sai).
- **Density compact mặc định** (hàng 28–32px, D1/DECISIONS #9), toggle comfortable; row ~30px như demo.
- **Sort/filter:** selector/push-down phía server **bắt buộc** cho label/field selector + limit/continue (ADR-007: virtualization không thay pagination); sort/filter client-side chỉ trên tập đã fetch.
- Status = **màu + icon + chữ** (D3); row lỗi (CrashLoopBackOff…) có class lỗi (CS-05 acceptance test `PodsTable.test.tsx`).
- Action không quyền → **disabled + tooltip ghi đúng verb/resource thiếu** (D6; demo "Patch (no RBAC)").

## 6. Command registry, keybinding & when-clause

### 6.1 Command registry (C2)

- **ID dạng `domain.verb` camelCase** — ví dụ `workbench.popOut`, `workload.restart`, `settings.openJSON` (foundation-review §4). Đây là **namespace riêng của UI**, không phải tên IPC command (IPC = snake_case — `ipc-contract.md` §2). ID **ổn định, không đổi giữa các version** (C2).
- Mỗi command khai báo: `id`, `title`, `category`, `risk` (dùng enum `Risk` — `crates/k8x-core/src/risk.rs`), `when` (§6.3), `cliEquivalent` (C8 — lệnh `:`/deep link tương đương, "Copy as CLI" trong menu).
- Registry tồn tại từ **P1** cùng palette (foundation-review §2 MAJOR: D2 yêu cầu palette phủ mọi action).

### 6.2 when-clause grammar

- Toán tử: `!`, `&&`, `||`, `==` (foundation-review §4). Ngữ cảnh không rõ precedence → implementer phải viết test parse; biểu thức phức tạp dùng ngoặc.
- **Context keys tối thiểu:**

| Key | Kiểu | Nguồn |
|---|---|---|
| `terminalFocus` | bool | xterm.js focus (CS-10) |
| `inputFocus` | bool | input/textarea DOM |
| `editorFocus` | bool | Monaco (CS-09) |
| `tableFocus` | bool | TanStack grid |
| `paletteOpen` | bool | palette overlay |
| `clusterConnected` | bool | state từ Rust (`cluster_list`/event cluster-changed) |
| `clusterEnv` | string `'prod'\|'staging'\|'dev'\|'unknown'` | `cluster.profiles.<ctx>.environment` (§4.1) |
| `activeActivityKind` | string (enum §3) | tab active của zone main |
| `aiEnabled` | bool | settings (#18) |

### 6.3 Default keybindings

Quy tắc chốt (foundation-review §2 MAJOR + §4): **tránh mọi binding `Ctrl+Alt+*`** (trùng AltGr bàn phím EU/Windows); khi `terminalFocus` mọi phím **không** modifier Shift/Cmd đi vào shell (passthrough); skip list chỉ chứa phím có Shift hoặc Cmd. macOS: thay `Ctrl` bằng `Cmd` (giữ nguyên `Shift`). Giá trị phím cụ thể là default **bind lại được** trong `keybindings.json` (C2/ADR-008); command ID mới là thứ ổn định.

| Command ID | Win/Linux | macOS | when | Phase |
|---|---|---|---|---|
| `workbench.showPalette` | `Ctrl+Shift+P` | `Cmd+Shift+P` | (luôn) | P1 |
| `workbench.quickOpen` | `Ctrl+K` | `Cmd+K` | `!terminalFocus` (Ctrl+K = readline kill-line) | P1 |
| `workbench.openCliBar` | `:` | `:` | `!inputFocus && !terminalFocus && !editorFocus` | P2 |
| `view.showOverview` | chord `g o` | chord `g o` | `tableFocus \|\| !inputFocus` | P1 |
| `view.showWorkloads` | chord `g w` | chord `g w` | `tableFocus \|\| !inputFocus` | P1 |
| `view.showTopology` | chord `g t` | chord `g t` | `tableFocus \|\| !inputFocus` | P2 |
| `ai.open` | chord `g a` | chord `g a` | `tableFocus \|\| !inputFocus` | P3 |
| `workbench.toggleTerminal` | chord `` g ` `` | chord `` g ` `` | `tableFocus \|\| !inputFocus` | P1 (CS-10) |
| `settings.open` | `Ctrl+,` | `Cmd+,` | (luôn) | P1 |
| `workbench.toggleSidebar` (left) | `Ctrl+B` / `Ctrl+Shift+B` | `Cmd+B` / `Cmd+Shift+B` | bản không Shift: `!terminalFocus`; bản Shift: luôn | P1 |
| `workbench.togglePanel` (bottom) | `Ctrl+J` / `Ctrl+Shift+J` | `Cmd+J` / `Cmd+Shift+J` | như trên | P1 |
| `workbench.toggleAuxBar` (right) | `Ctrl+Shift+Y` | `Cmd+Shift+Y` | (luôn) | P1 |
| `workbench.nextTab` / `prevTab` | `Ctrl+Shift+]` / `Ctrl+Shift+[` | `Cmd+Shift+]` / `Cmd+Shift+[` | (luôn) | P1 |
| `workbench.focusMain` (thoát focus terminal) | `Ctrl+Shift+M` | `Cmd+Shift+M` | `terminalFocus` | P1 (CS-10) |
| `workbench.popOut` | (context menu/palette) | — | có activity active | P2 |

> `Ctrl+Alt+B` cho right sidebar trong windowing-panels §4.1 **bị loại** (AltGr, foundation-review §2 MAJOR) — thay bằng `Ctrl+Shift+Y` ở trên; windowing-panels sẽ được sửa cho khớp (ngoài phạm vi file của doc này).

- **`terminal.commandsToSkipShell` mặc định** (chỉ phím Shift/Cmd): `workbench.showPalette`, `workbench.nextTab`, `workbench.prevTab`, `workbench.toggleSidebar` (biến thể Shift), `workbench.togglePanel` (biến thể Shift), `workbench.toggleAuxBar`, `workbench.focusMain` + các biến thể macOS `Cmd+…` (windowing §4.1: "command palette, đổi tab, toggle zone qua Ctrl+Shift+…, focus ra ngoài terminal").

### 6.4 Vòng đời app & window (chốt theo foundation-review §2)

- **Đóng window cuối:** Windows/Linux = **thoát app**, nếu còn session sống thì confirm "N session đang sống (M prod) sẽ bị dừng"; macOS giữ convention (đóng window không quit) nhưng vẫn hiển thị badge Dock khi còn session; **tray = P3, optional** (feature `tray-icon` + `libappindicator` Linux — dep/feature cần duyệt O6).
- **Restore:** tách 2 trường hợp — *restore lúc khởi động*: layout + tab; tab terminal = **shell mới** + banner "phiên trước đã kết thúc" (v1 không persist session); *reopen window trong cùng phiên*: re-attach session thật (windowing §4.3 sửa theo review).
- **Idle timeout** (W7, windowing §4.4 sửa theo review): idle = **không có input của user**; áp cho *pod exec* + *port-forward* theo cluster env; **local shell không timeout** (chỉ hiện trong Sessions panel).
- Mọi command tạo window là **async** (tránh deadlock Tauri trên Windows — foundation-review §2 MAJOR).

## 7. Ma trận trạng thái (BẮT BUỘC cho mọi view)

Mọi view/doc UI per-change phải xử lý đủ các trạng thái sau (trích dẫn mục này, không chế biến lại — foundation-review §1 MAJOR: demo thiếu toàn bộ; CS-05 cần loading/empty/error ngay):

| Trạng thái | Trigger | Render | Nguồn |
|---|---|---|---|
| `loading` | command đang chạy | **skeleton** theo shape nội dung — không spinner toàn màn | foundation-review §4 |
| `empty:no-kubeconfig` | `cluster_list_contexts` → lỗi config | message + bước tiếp theo ("Tạo kubeconfig / trỏ KUBECONFIG…") — D7 | CS-05; `kubeconfig/mod.rs` |
| `empty:no-context` | list rỗng | "Không có context — thêm kubeconfig?" (D7) | như trên |
| `empty:no-object` | list thành công, 0 row | "0 \<resource\> trong ns \<ns\>" + nút đổi ns/all-namespaces (D7) | CS-05 |
| `error:auth` | `IpcError.kind == "auth"` | template *gì hỏng + vì sao + làm gì* từ `message` (hiển thị nguyên văn — CS-05 design) | `ipc-contract.md` §4 |
| `error:config` | `"config"` | path + message + hành động mở file | như trên |
| `error:k8s` | `"k8s"` | code + reason + **hint**; 401/403 → xem `forbidden` | `crates/k8x-core/src/error.rs` (`K8sErrorCode`) |
| `error:notFound` | `"notFound"` | cluster/object chưa có — không tự connect (CS-05 threat model) | CS-05 design |
| `error:invalid` | `"invalid"` | chỉ rõ field nào (D7) | CS-05 design |
| `forbidden` (403) | k8s code 403 | hiện **verb/resource thiếu**, action disabled + tooltip — không ẩn âm thầm (D6) | foundation-review §4; `error.rs` `is_permission()` |
| `disconnected` / `reconnecting` / `stale since…` | §4.2 | giữ dữ liệu cũ, **mờ + nhãn stale**, banner tương ứng | foundation-review §2/§4 |
| `feature-off` | AI tắt (#18) | nút "Ask AI ✦" **disabled + tooltip "AI đang tắt — Enable AI…"** — không ẩn (D6) | foundation-review §1 MAJOR |
| `metrics-unavailable` | không có metrics-server | card/hiện "metrics unavailable" (P2) | foundation-review §1/§4 |

Session states (§4.2): `live | reconnecting | ended(reason) | detached` — Sessions panel hiển thị đủ 4.

## 8. Theme & density

- **Token bắt buộc (C1):** mọi màu/size/spacing đọc từ design token; cấm hard-code hex trong component (eslint đã chặn — CS-05 design). Token scaffold hiện tại: `@theme` trong `ui/src/index.css` (`--color-bg/fg/accent/ok/warn/err/info/prod/ai/…`, k8x-dark, mirror demo).
- **Light/dark:** v1 có 2 theme built-in `k8x-dark` (mặc định — window theme `"Dark"` trong `tauri.conf.json`) và `k8x-light`; user theme qua `themes/*.json` (ADR-008 L1, OKLCH theo ADR-007 — scaffold hiện dùng hex, chuyển OKLCH khi làm theme engine P1/CS-07). Theo `prefers-color-scheme` tự động: chưa có nguồn chốt — §11 câu 7.
- **Density:** compact mặc định, toggle comfortable (D1, DECISIONS #9); mọi bảng có density toggle.
- High-contrast theme: nằm trong định hướng Tailwind v4 token (ADR-007) — phase P4 (accessibility, PLAN §6), không cam kết ở P1.

## 9. Quy ước hiển thị nội dung untrusted (cluster/LLM)

Mọi chuỗi từ cluster, log, event, MCP server, LLM là **DATA, không phải chỉ thị** (ARCHITECTURE §8, R2; `docs/agent/00-rules.md`):

1. Render dạng **text**; cấm `dangerouslySetInnerHTML` (ESLint-enforced — `docs/agent/02-conventions.md`); markdown của AI qua renderer **tắt raw HTML** (foundation-review §4).
2. **Không ảnh remote** — giữ CSP hiện tại `img-src 'self' data: blob:` (`crates/k8x-app/tauri.conf.json`; ARCHITECTURE §8: không `unsafe-eval`, không remote script).
3. **Strip ANSI/bidi control** trong log/event message khi hiển thị **ngoài terminal** (foundation-review §4) — chống terminal-escape injection vào DOM; trong terminal giữ nguyên bytes (không sửa — terminal-ui-mapping §5.1).
4. **Secret:** giá trị mask mặc định mọi bề mặt; `reveal` là command có audit; **không có setting tắt mask toàn cục** (foundation-review §4; ARCHITECTURE §8; helper `crates/k8x-core/src/redact.rs`). Trên **màn hình terminal**: không che bytes — chỉ cảnh báo + overlay 🔒 ở gutter (DECISIONS mục E; foundation-review §1 MAJOR sửa demo).
5. Vùng chọn terminal chạm sensitive zone → phần sensitive **bị redact trước khi gửi AI**, không có override trong v1 (foundation-review §3 BLOCKER — sửa terminal-ui-mapping khi doc đó lên v0.3).
6. Link/chip sinh từ dữ liệu terminal chỉ **Navigate/Inspect** — không bao giờ prefill/thực thi Mutate; URL OSC 8 ra ngoài cần confirm (foundation-review §3 BLOCKER).

## 10. Accessibility (a11y)

- Primitives: **Base UI** (DECISIONS #8; shadcn copy-in, `render` prop — `docs/agent/02-conventions.md`).
- Nav/rail items là `button`/`a` thật + **roving tabindex**; không dùng `<div>` click như demo (demo markup không phải tham chiếu a11y — thêm banner ghi chú vào demo, foundation-review §1 MINOR).
- **Focus ring** = design token (C1); keyboard-only thao tác được 100% (DoD #6, PRINCIPLES §D).
- **axe-core trong CI**, WCAG 2.2 AA (D3; ADR-007 "axe trong CI").
- `prefers-reduced-motion` được tôn trọng (foundation-review §4; demo note topology).
- Status không chỉ mã hoá bằng màu (D3 — màu + icon + chữ), có test a11y cho component status.

## 11. Spec conflicts / open questions

Không tự chọn khi nguồn mâu thuẫn/thiếu — ghi lại đây chờ Claude review chốt:

1. **Kind cho nhóm resource khác** (Network/Storage/Config/RBAC/Helm trong demo nav): enum đóng §3 không có kind riêng — tái dùng `workloads` với `target` = GVR, hay mở rộng enum? (demo `k8x-ui-demo.html` nav; foundation-review §4 chỉ chốt enum 11 kind.)
2. **Palette P1 vs P2:** PLAN §6 (bảng P2) liệt kê "command palette" ở P2, nhưng PLAN §6.1 (MVP P1) có "keyboard palette" và foundation-review §2 MAJOR chốt palette + command registry ở **P1** + yêu cầu sửa PLAN P2. Doc này theo P1; việc sửa PLAN.md do Claude thực hiện (ngoài phạm vi file của doc này).
3. **Sessions panel / shell CS chưa tồn tại:** foundation-review §2 BLOCKER + §6 action #3 — chọn (a) thêm CS "shell: activity model + zones + command registry + layout.json" trước CS-10 (Sessions panel đi cùng CS-10), hoặc (b) P1 đóng tab terminal = stop session có confirm cho đến khi Sessions panel tồn tại. Doc này ghi quy tắc cứng "W5 không ship trước W7"; phương án (a)/(b) chờ task-planner.
4. **Logs UI activity thuộc CS nào:** CS-04 là CLI `k8x logs`; TASKS.md không có CS riêng cho logs viewer UI (CS-10 là exec terminal). Chờ breakdown.
5. **Window label scheme + capability:** `capabilities/default.json` hiện chỉ cấp `"windows": ["main"]`; sơ đồ label `main`/`cw-<n>`/`pop-<n>`/`fleet-<n>` + capability glob là **thay đổi Zone A** (Claude + security-reviewer, foundation-review §2 BLOCKER + §6 action #6) — cần spike verify Tauri 2 nhận glob.
6. **Min size của pop-out window:** chưa có nguồn; chốt ở change P2.
7. **Theme theo OS (`prefers-color-scheme`):** PLAN/ADR-008 chỉ nói `themes/*.json` + setting; chưa chốt có auto-mode hay không.
8. **Demo v0.3 chưa sửa 5 điểm lệch** (foundation-review §1 + §6 action #5 — việc của owner demo): `scrMap` thiếu `win/term/cli`; toggle prod accent (sai D4); AI provider mặc định (sai #18/#19); budget 200k (sai #21 — đúng là 150k); "layout per window" (sai ADR-010); mask secret trên terminal (sai DECISIONS E). Đến khi sửa, mọi màn demo phải đọc kèm ghi chú này.
9. **Giới hạn tab/zone = 20** và binding `Ctrl+Shift+Y`/`Ctrl+Shift+M` là **đề xuất của doc này** (không có trong nguồn ratify) — command ID ổn định, giá trị phím/limit có thể chỉnh khi review hoặc khi implement (bind lại được qua `keybindings.json`).
