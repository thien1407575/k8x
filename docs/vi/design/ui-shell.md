# Design: UI Shell — layout, navigation, activities, keybinding, trạng thái

> **Trạng thái:** **v1.0 — APPROVED (Claude review 2026-11-11 — §13 chốt các câu hỏi §11; §13 thắng phần thân khi lệch)** · **Ngày:** 2026-11-11 · **Tác giả:** designer agent (OpenCode) theo design gate (DECISIONS #28, `docs/agent/01-workflow.md` §Design gate)
> **v0.2 — vòng sửa theo UX-R1:** đáp ứng UXR **P0** (1, 2, 3, 4, 5, 10, 14, 15, 17) + **giữ chỗ P1** (9, 11, 12, 19, 20, 22, 25) theo [`research/user-habits.md`](../research/user-habits.md) §5.1 + §7 (Claude review APPROVED — quyết định 10 mâu thuẫn). Thay đổi chính: activity model thêm **`clusterId` + `namespace` bắt buộc** (quyết định #4 — §3); logs UI gắn **CS-15**, palette/registry/`:` gắn **CS-16** (quyết định #1/#2 — §5.2); §6.3 mở rộng bảng phím (`/` filter, phím 1 chữ trên dòng, đổi ctx/ns, `?`, history — quyết định #7); ghi **DECISIONS #29** (không bao giờ viết `current-context` — §4.1/§6.4); idle timeout theo env + cảnh báo (quyết định #8 — §6.4); bảng truy vết **UXR → §** ở §12; §11 câu 2/4 đánh dấu **đã giải**, câu 8 giải một phần. **v0.2 đồng thời hấp thụ phần maintainer bổ sung 2026-11-11** (user-habits §2.1 — **UXR-26..30, P0**; **DECISIONS #30**; TASKS.md: tách **CS-13a**, thêm **CS-17**, mở rộng CS-06/CS-16): tìm kiếm resource thống nhất + go-to 1 bước + breadcrumb (§2.2/§5.1), filter bar ngôn ngữ kubectl (§5.3), cột resource pod rõ nguồn — thay phán quyết cũ "CPU/Mem = P2" (§5.3/§5.2/§7).
> **Vai trò:** doc **nền dùng chung** cho mọi change UI từ CS-05 trở đi. Mỗi `ui-ux.md` per-change phải trích dẫn (không chép lại) các mục: ma trận trạng thái (§7), quy tắc untrusted (§9), keybinding/when (§6), banner (§4). **Riêng `ui-ux.md` của CS-05** phải đáp ứng UXR-1, 3, 10, 17, 20 trong phạm vi frozen; phần vượt frozen ghi "out of scope → CS-06/16" (UX-R1 §7 bàn giao).
> **Nguồn quyết định:** [`reviews/2026-11-11-foundation-review.md`](./reviews/2026-11-11-foundation-review.md) §4 (mục "Quyết định cần chốt cho ui-shell.md" — doc này đáp ứng từng gạch đầu dòng ở đó) · [`research/user-habits.md`](../research/user-habits.md) (UX-R1 v1.0 APPROVED) §5.1 (yêu cầu `UXR-n`) + §7 (quyết định 10 mâu thuẫn) · [`PRINCIPLES.md`](../PRINCIPLES.md) D1–D10, C1–C8 · [`DECISIONS.md`](../DECISIONS.md) #8/#9/#18/#19/#21/**#29**/**#30**, mục E · [`TASKS.md`](../TASKS.md) (CS-13a, CS-15, CS-16, CS-17) · [`PLAN.md`](../PLAN.md) ADR-001/007/008/009/010 · [`ARCHITECTURE.md`](../ARCHITECTURE.md) §5/§6/§8 · [`windowing-panels.md`](./windowing-panels.md) · [`terminal-ui-mapping.md`](./terminal-ui-mapping.md) · [`k8x-ui-demo.html`](./k8x-ui-demo.html) (Design notes) · code thật: `crates/k8x-app/tauri.conf.json`, `ui/src/App.tsx`, `ui/src/index.css`, `ui/src/lib/bindings.ts`.
> **Tham chiếu IPC:** mọi command/event nhắc tới ở đây được định nghĩa trong [`ipc-contract.md`](./ipc-contract.md).

---

## 1. Phạm vi & hiện trạng

- Doc này chốt: layout shell (zones), cluster banner + trạng thái toàn cục, navigation + danh sách activities/views theo phase, command registry + default keybinding + when-clause, theme light/dark, quy ước render nội dung untrusted, a11y.
- **Hiện trạng code (2026-11-11):** `ui/src/App.tsx` là scaffold P0 (titlebar + sidebar tĩnh + statusbar, chưa có `components/`); window `main` min 1100×700, theme Dark (`crates/k8x-app/tauri.conf.json`); token màu nằm ở `ui/src/index.css` (`@theme`, k8x-dark). IPC mới có `app_info`/`app-ready` (`ui/src/lib/bindings.ts`).
- Demo HTML v0.3 là **draft định hướng visual**, không phải spec pixel và **không phải tham chiếu a11y** (nav trong demo là `<div>`, không có `aria-*`/`role`/`tabindex` — foundation-review §1). Demo còn 5 điểm lệch quyết định chưa sửa (foundation-review §6 action #5) — khi xung đột, **doc này + DECISIONS/PRINCIPLES thắng demo** (xem §11).
- **Không tài khoản — offline hoàn toàn (UXR-17, P0):** không login, không account, không gating tính năng theo mạng/telemetry (F8 — [Lens#5444](https://github.com/lensapp/lens/issues/5444); khớp PLAN §1.4 OSS không tài khoản). First-run đi thẳng tới **ContextPicker** (ma trận §7 dòng `first-run`; CS-05/CS-14).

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
| **Titlebar** | cluster banner (pill) + ns picker + **breadcrumb sửa được `cluster ▸ ns ▸ kind ▸ name`** (UXR-27 — CS-16, §5.1) + palette/search trigger + AI pill + gear | P1 (banner: CS-05; breadcrumb: CS-16) | foundation-review §4; demo titlebar; D4; user-habits §2.1 UXR-27 |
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
  A["Activity = tab<br/>{id, kind, clusterId, namespace, target, zone, pinned, sessionId?}"]
  A -->|"Move to ▸ (P1) / DnD (P1 nếu rẻ, else P2)"| ZONES
  A -->|"Pop out (P2)"| FW[Floating window<br/>activity + banner, không sidebar]
  A -.->|"sessionId? (W5)"| SM["Rust SessionManager<br/>(PTY/log/pf/agent — sống ngoài window)"]
  LJ["layout.json — khoá theo cluster context/profile<br/>(Zone A: k8x-config)"] <-->|"2 chiều, debounce 500ms"| ZONES
```

(Nguồn: windowing-panels §2/§4/§5, ADR-010, PRINCIPLES D8/D10, foundation-review §2 — label window là **đề xuất sơ đồ label** chờ Zone A chốt capability, xem §11 câu 5.)

## 3. Activity model & quy tắc tab

- **Activity** = đơn vị tab: `{ id, kind, clusterId, namespace, target, zone, pinned, sessionId? }` — UX-R1 §7 quyết định #4 thêm 2 field **bắt buộc** (UXR-1, P0 — chống F1 "mixed tabs" [Lens#8101](https://github.com/lensapp/lens/issues/8101), [kubectx#12](https://github.com/ahmetb/kubectx/issues/12)):
  - `clusterId` = **tên kubeconfig context được pin lúc mở** — wire là `string` = context name (`ClusterDto.id`, [`ipc-contract.md`](./ipc-contract.md) §4).
  - `namespace` = ns cụ thể được pin lúc mở, hoặc `"*"` = all namespaces (§5.1 — bảng thêm cột `Namespace`); activity cluster-scoped (overview/settings) dùng `"*"`. (Sentinel `"*"` = **đề xuất của doc này** — §11 câu 9.)
  - `target` = đối tượng của activity (ResourceId/GVR + ns + name, hoặc session id, hoặc rỗng với overview/settings) — foundation-review §4.
- **Đổi cluster context trong window — phụ thuộc setting `window.onClusterSwitch` (DECISIONS #43):** mặc định `"newWindow"` ⇒ mở/focus cửa sổ riêng cho cluster mới, cửa sổ hiện tại không đổi (không có tab lẫn cluster); nút **New window** (`workbench.newWindow`) mở cửa sổ trống. Tới khi CS-23 xong, app chỉ có 1 window `main` nên hành vi dưới đây (`"keepTabs"`) là hành vi duy nhất. **Chế độ `"keepTabs"` — quy tắc tường minh theo UXR-1:** tab cũ **giữ nguyên `clusterId` gốc + hiển thị nhãn context trên tab** khi khác context hiện tại của window; **không bao giờ âm thầm đổi nghĩa** tab sang cluster mới. View dữ liệu (bảng/YAML/inspector) của context cũ chuyển **`stale`** (§7) với nhãn `stale — pinned <ctx> ≠ window <ctx>` + hành động "Chuyển window về \<ctx\>" (qua ContextPicker CS-05) hoặc Close. **Tab session (terminal/logs/port-forward) tiếp tục chạy trên context đã pin** — DECISIONS #29: mỗi activity/terminal gắn context riêng lúc mở; W5 (windowing §4.1), §6.4.
- `kind` là **enum đóng**: `overview | workloads | resources | inspector | yaml | diff | logs | terminal | sessions | settings | topology | ai | helm` (foundation-review §4; `helm` = CS-53, tab công cụ, chỉ tồn tại trong phiên — không lưu layout). Thêm kind mới = sửa doc này qua PR (không mở rộng tuỳ tiện trong change per-feature).
- **Mở trùng:** mặc định focus tab cũ cùng `kind + clusterId + namespace + target + zone` (không nhân bản); giữ Shift khi mở = tab mới. Giới hạn số tab/zone: **20** (đề xuất của doc này — vượt thì đóng tab không-pin cũ nhất theo LRU; giá trị chốt khi implement P1, có setting C3).
- **Activity bền (UXR-14, P0):** logs/exec/details là activity **quay lại được sau khi điều hướng** (task bar kiểu Headlamp 2025 — chống F6 "one-off views you lose"); shell có **history back/forward** (`workbench.navigateBack/Forward` — §6.3, tương đương `[`/`]` của k9s) và command **Close all**. Thuộc phạm vi shell CS (§11 câu 3) + CS-08.
- **Pin (D8):** activity pinned khôi phục được sau restart theo `layout.json`; đóng tab terminal/logs **không giết session** (W5 — windowing §4.1); "Stop session" là lệnh riêng có confirm.
- **Quy tắc W5/W7:** không ship cơ chế "đóng tab không giết session" (W5) trước khi có **Sessions panel + idle timeout** (W7) — foundation-review §2 BLOCKER; việc thêm CS cho shell/Sessions panel là hành động của task-planner (foundation-review §6 action #3), doc này chỉ ghi quy tắc ràng buộc.
- Tab context-menu: **Move to ▸** (Main/Bottom/Right/Left) · **Pop out** (P2) · **Pin** · **Split right** (P2+) · **Close** · **Close all** (UXR-14) · **Stop session** (windowing §4.1).

## 4. Cluster banner & trạng thái toàn cục (D4)

### 4.1 Banner

- **Luôn hiển thị, không tắt được** (D4); mọi window kể cả floating (W6); E2E test "window không banner = fail" (windowing §4.3).
- Nội dung bắt buộc (foundation-review §4): **context name · cluster env (chip `PROD`/`staging`/`dev`/`unclassified`) · server version · trạng thái kết nối**.
- **Phân loại prod:** setting `cluster.profiles.<ctx>.environment` = `prod | staging | dev | unknown` (foundation-review §4). Mặc định là heuristic **fail-safe**: tên context khớp `prod|prd|live` → `prod`; `unknown` → chip "unclassified". **Không có toggle bật/tắt prod accent** — đây là phân loại, không phải feature tắt được (foundation-review §1 sửa lỗi demo; D4).
- Prod: accent đỏ (token `--color-prod`, `ui/src/index.css`) trên banner + viền window (windowing §4.3). Fleet window: banner "Multi-cluster", accent prod nếu **bất kỳ** cluster thành viên là prod (foundation-review §2 MINOR).
- Trạng thái **chưa connect** vẫn có banner hợp lệ: `No cluster` (foundation-review §2 MINOR — W6).
- **DECISIONS #29 (UXR-2, P0):** k8x **không bao giờ ghi kubeconfig / `current-context`** — chọn context chỉ là state của app trong window; mỗi activity/terminal pin context riêng lúc mở (§3, §6.4). `kubectl config use-context` chạy trong terminal chỉ được *phản ánh* lên UI, không ghi file (UX-R1 §7 quyết định #3; terminal-ui-mapping §3 chỉ đề nghị chuyển pill).
- **Read-only profile per context (UXR-9 — giữ chỗ P1):** setting `cluster.profiles.<ctx>.readOnly` (tương đương `k9s --readonly`): ẩn/disable mutate kèm tooltip (D6); mặc định **gợi ý bật** cho `environment: prod` (`assumption` — chờ validate UX-R1 §6 Q9). Config ở CS-07, enforce từ CS-12; trạng thái render ở §7 dòng `read-only`.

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
| `Connecting` | `Connecting <ctx>…` (spinner + chữ); **sub-state `auth-wait`** (UXR-20): `Waiting for browser login… (exec plugin/MFA)` + nút **Cancel** + timeout → `Disconnected` (reason `auth`) | skeleton (§7) | CS-05 `cluster_connect`; F9 — Lens#208, Headlamp#358 |
| `Connected` | `<ctx> · env · vX.Y.Z · connected` (xanh) | live | CS-05 |
| `Reconnecting` | vàng `Reconnecting… (retry N)` | giữ dữ liệu cũ + nhãn `stale since <time>` | foundation-review §2 MAJOR; PLAN §11.1 (backoff không mất state) |
| `Disconnected` | đỏ `Disconnected` + nút Reconnect + lý do từ `IpcError` | mờ + `stale since…` | foundation-review §2/§4 |
| `Multi-cluster` | fleet window (P3) | read-only | windowing §2 |

- **Permission denied (403)** không phải trạng thái banner — là trạng thái **per-view/per-action** trong ma trận §7 (D6/D7).
- **Auth tương tác (UXR-20 — giữ chỗ P1):** sub-state `auth-wait` của `Connecting` hiển thị rõ đang chờ đăng nhập trình duyệt/MFA (exec plugin), có nút **Cancel** + timeout; CS-05 đáp ứng trong phạm vi frozen, phần vượt frozen → CS-06 (UX-R1 §7 bàn giao).
- **Cập nhật CS-18a/18b (task-planner, 2026-11-12):** server version lấy bằng command riêng `cluster_server_version` sau connect — lỗi `/version` chỉ làm đoạn version hiện `—` + lý do, **không** chặn `Connected` (lệch có chủ đích với sơ đồ trên; `openspec/changes/cs-18a-shell-foundation/design.md` §Lệch #1). Sub-state `auth-wait` chuyển sang **CS-18b** (Zone A — luồng exec plugin trong connect; `openspec/changes/cs-18b-auth-wait/proposal.md`).
- **Cập nhật CS-18b (Claude planner, 2026-11-12) — chốt `auth-wait`** (`openspec/changes/cs-18b-auth-wait/design.md`): banner `Connecting <ctx>…` chuyển sang `Waiting for browser login… (exec plugin/MFA)` + tên context + đếm ngược `m:ss` + nút **Cancel** khi Rust báo `awaitingCredentials` và đã quá **800 ms**; **Cancel → `NoCluster`** (không phải `Disconnected`, picker về placeholder); **timeout 120 s do Rust quyết → `Disconnected`** (reason `auth`) + Reconnect; chọn context khác khi đang chờ = huỷ attempt cũ. Cancel chỉ là *ngừng chờ* — tiến trình plugin sống tới khi tự thoát. `auth-wait` chỉ lúc connect (login bật lại khi refresh token: ngoài phạm vi). `/version` vẫn không gate `Connected`.
- **Freshness (UXR-19 — giữ chỗ P1):** mỗi bảng live có **"updated Xs ago"/live indicator** + phím refresh thủ công (§6.3 `workbench.refresh`) **kể cả khi đang watch** (CS-06); lỗi kết nối **luôn hiện trên banner**, không giấu sau icon (F5 — [Lens#8101](https://github.com/lensapp/lens/issues/8101), [Headlamp#3139](https://github.com/kubernetes-sigs/headlamp/issues/3139)).
- Session (terminal/logs/pf) có state riêng: `live | reconnecting | ended(reason) | detached` (foundation-review §4): log/pf tự reconnect có backoff; exec WebSocket đứt = `ended`, nút "Reopen"; banner window hiển thị `disconnected/reconnecting` + dữ liệu `stale since…`.

## 5. Navigation & danh sách activities/views

### 5.1 Route nội bộ

- Mỗi view có route/deep-link nội bộ dùng **chung grammar với CLI bar** (C8/ADR-009): dạng `workloads?ns=<ns>&sel=<labelSelector>` (foundation-review §4). Deep link ngoài `k8x://…` chỉ **điều hướng**, không tự `connect`, không mutate (windowing §6 + foundation-review §2 MAJOR — deep link tới cluster chưa connect hiện prompt "Connect to \<ctx\>?"). Route nội bộ **mang theo `clusterId` + `namespace` đã pin của activity** (§3 — UXR-1); filter/sort nằm trong route theo UXR-29 #7 (`workloads?ns=&l=&fs=&sort=` — đặt tên param lệch `sel=` của foundation-review §4 → §11 câu 12, thống nhất ở CS-06) để mở lại/chia sẻ được.
- **Namespace:** quy tắc "all namespaces" vs ns cụ thể; ns mặc định = `ClusterDto.defaultNamespace` (CS-05 design.md — frozen). Khi chọn "all namespaces", bảng thêm cột `Namespace` (foundation-review §4).
  - **Mặc định an toàn cho cluster lớn (UXR-10, P0):** mở cluster với `defaultNamespace` — **không mặc định all-namespaces**; khi chọn all-namespaces (hoặc topology) mà số object vượt **ngưỡng** → cảnh báo + giới hạn + "load more" (giá trị ngưỡng chốt ở CS-06 — §11 câu 10; tham chiếu [Headlamp#3813](https://github.com/kubernetes-sigs/headlamp/issues/3813): map crash ~2k–5k pod). Topology (P2) **không load toàn cluster khi chưa chọn ns**.
  - **Nhiều namespace (UXR-12 — giữ chỗ P1):** chọn **tập con** ns, không chỉ "1 ns hoặc all" → **CS-06** (UX-R1 §7 quyết định #6); `resource_list_pods` frozen chỉ nhận 1 ns → CS-06 thêm command/tham số **additive** theo [`ipc-contract.md`](./ipc-contract.md) §3.
- **Switcher context/namespace bằng bàn phím (UXR-3, P0):** fuzzy search + mục gần đây/yêu thích, **tối đa 2 thao tác** (mở picker → chọn/Enter); ns picker cho phép **gõ tay tên ns khi không có quyền list** ([kubectx#83](https://github.com/ahmetb/kubectx/issues/83)). CS-05 frozen có ContextPicker cơ bản ở titlebar; fuzzy/recent + `:ctx`/`:ns` qua **CS-16**. Binding mặc định: §6.3 (`workbench.switchContext`/`switchNamespace`).
- **Palette = một input duy nhất** (foundation-review §1 MINOR): không prefix = resource search; `>` = command mode; **`:` = CLI mode dùng chung `CliParser` với CLI bar** — không tồn tại 2 parser cho 2 bề mặt. **Phase chốt theo UX-R1 §7 quyết định #2:** palette + command registry + `:` resource jump = **P1, CS-16** (UXR-15, P0) với **grammar P1 tối thiểu**: `:<kind-alias>` (`:po`, `:deploy`…), `:ctx <name>`, `:ns <name>`; parser hỗ trợ **alias ngắn/số ít/số nhiều kiểu k9s** ([k9s README](https://github.com/derailed/k9s)). CLI bar surface riêng vẫn **P2** (dùng lại parser của CS-16). Phạm vi CS-16 mở rộng theo TASKS.md: tìm resource thống nhất (UXR-26) + go-to 1 bước/breadcrumb/recent-ghim (UXR-27) — 2 mục dưới.
- **Tìm kiếm resource thống nhất, gồm cả CRD (UXR-26, P0):** một ô tìm (palette mặc định + `:`) tìm theo **kind/alias/short name/group** của mọi resource từ API discovery (**built-in và CRD**, kể cả CRD mới cài — refresh discovery khi CRD thay đổi), rồi theo **tên object** trong kind đã chọn. Kết quả hiện `kind · group/version · scope (ns/cluster)` và mở thẳng bảng của kind đó; **số object chỉ đếm lười** (khi hover/chọn, có cache) — không đếm trước cho mọi kind (UXR-28). CRD hiển thị printer columns (`additionalPrinterColumns`). **CS-16 (search UI); phần discovery của CS-13 tách thành CS-13a và làm TRƯỚC CS-16** (TASKS.md).
- **Truy cập resource 1 bước — điều hướng phẳng, không bắt đi qua cây (UXR-27, P0):**
  - **Go-to resource** (palette chế độ mặc định): gõ tên object (`nginx`) → kết quả trộn mọi kind/namespace của cluster đang mở, mỗi dòng `kind · namespace · name · status`; `Enter` mở thẳng inspector/bảng đã chọn sẵn dòng đó. Tiền tố thu hẹp là **tuỳ chọn**: `po nginx`, `deploy/api`, `-n prod api`.
  - **Đường dẫn dán được:** chấp nhận `ctx/ns/kind/name` và output kiểu kubectl (`pod/nginx-abc -n web`) → mở thẳng resource.
  - **Breadcrumb sửa được ở mọi cấp** (titlebar — §2.2): `cluster ▸ ns ▸ kind ▸ name` — bấm (hoặc phím) vào 1 cấp mở picker fuzzy của cấp đó; đổi 1 cấp giữ nguyên các cấp còn lại nếu hợp lệ.
  - **Gần đây + ghim (favorites):** resource/kind/namespace mở gần đây và đã ghim hiện trong palette khi chưa gõ gì (truy cập 0–1 phím); **nhớ vị trí theo cluster** (mở lại → đúng ns + kind lần trước) — persist CS-07.
  - **Không bắt chọn group:** danh sách kind **phẳng**, sắp theo tần suất dùng; group/version chỉ hiện để phân biệt khi trùng tên kind (vd 2 CRD cùng `Certificate`).
  - Giới hạn kỹ thuật (chốt ở CS-16 design): index tên object lấy từ cache của các kind đang watch + list theo yêu cầu cho nhóm kind phổ biến (pods, deploy, sts, ds, svc, ing, cm, job, cronjob) trong ns hiện tại; tìm all-namespaces chịu **ngưỡng UXR-10** (cảnh báo + giới hạn kết quả); **Secret chỉ index tên — không bao giờ index data**.
- **CRD nhanh và ngang hàng built-in (UXR-28, P0 — CS-13a):** CRD nằm chung danh sách kind phẳng + search (không bị chôn trong cây "Custom Resources" theo group), ghim được CRD hay dùng lên sidebar; **aggregated discovery** (1–2 request thay vì 1 request/group) + cache theo cluster + refresh nền (watch `customresourcedefinitions`), fallback discovery cũ; **không tải trước** — không list/đếm/watch cho CRD tới khi user mở bảng (demand-driven — ADR-003/R5); bảng CRD qua **server-side Table API** (`as=Table;g=meta.k8s.io;v1`) + `limit`/`continue` + virtual scroll, full object chỉ tải khi mở inspector/YAML. **Ngân sách hiệu năng** (đo trong CI/benchmark CS-13a): search ≥300 kind < 50 ms sau load đầu; bảng CRD 500 object hiện hàng đầu < 1 s; UI không block khi discovery chạy (skeleton + kết quả dần). IPC: `resource_list` generic trả rows dạng Table — additive, chốt ở CS-13a design ([`ipc-contract.md`](./ipc-contract.md) §3).

### 5.2 Danh sách view theo phase

Phase badge bắt buộc trong demo và doc per-change (foundation-review §1 MINOR — chặn scope creep). **Thứ tự ưu tiên P1 sau CS-05** (maintainer xác nhận theo tần suất dùng thật — TASKS.md, user-habits §2.1): trạng thái pod/resource + filter (CS-06) → **logs (CS-15, lên P1 sớm ngay sau CS-06)** → tìm resource/CRD (CS-13a → CS-16) → exec (CS-10) → port-forward (CS-11), rồi mới tới YAML/mutation (CS-09/CS-12).

| View / Activity | `kind` | Phase | Change | Ghi chú |
|---|---|---|---|---|
| ContextPicker + connect | (titlebar) | **P0** | CS-05 | frozen (`openspec/changes/cs-05-ipc-ui-pods/design.md`) |
| Pods table (tĩnh) | `workloads` | **P0** | CS-05 | cột §5.3; loading/empty/error ngay từ CS-05 (foundation-review §1); **cột giữ frozen ở CS-05** — resize/ẩn cột vào CS-06, persist vào CS-07 (UX-R1 §7 qđ #5, UXR-11 — §5.3) |
| Live table (watch) + filter | `workloads` | **P1** | CS-06 | watch-batch event — `ipc-contract.md` §6; **filter bar ngôn ngữ kubectl** (UXR-29 — §5.3): `-l`, `--field-selector`, `-A`, `--sort-by`, `-L`, regex, lọc cột `restarts>3`; param `fieldSelector/sortBy/limit/continue` **additive** cho `resource_list_pods` (ipc-contract §3) |
| Settings UI 2 chiều | `settings` | **P1** | CS-07 | JSON là nguồn sự thật (ADR-008 L1, C3/C6/C7) |
| Inspector (Describe + Events) | `inspector` | **P1** | CS-08 | activity pin được (D8), mặc định ở right sidebar; **requests/limits/QoS/OOMKilled** (kube API, không cần metrics) đặt cạnh số usage (UXR-30 #6 — DECISIONS #30) |
| Pod resource usage (metrics-server): usage per container + tổng pod cạnh request/limit, `%req`/`%lim`, nhãn nguồn + thời điểm mẫu, cột CPU/MEM tuỳ chọn | (cột bảng + inspector) | **P1** | **CS-17** | UXR-30 + DECISIONS #30 (kéo metrics-server từ P2 lên P1); phụ thuộc CS-08; types metrics **additive** chốt ở CS-17 design (ipc-contract §3); không có dữ liệu → "—" + lý do (§7) |
| Prometheus history/throttling (charts, hiện query PromQL đã dùng) | — | **P2** | — | DECISIONS #30 giữ P2; khi cả 2 nguồn có: usage hiện tại = metrics-server, chart = Prometheus — **không trộn trong 1 con số** (UXR-30 #7) |
| YAML view/edit + Diff (dry-run→diff→SSA→verify) | `yaml`, `diff` | **P1** | CS-09 | Monaco lazy-load (DECISIONS #10); dialog Destructive (blast radius + dry-run + gõ xác nhận, D5 — gõ chữ `delete`, xem DECISIONS #40) phải có mockup trước CS-12 (foundation-review §1 MINOR) |
| Terminal (local shell + pod exec) | `terminal` | **P1** | CS-10 | `SessionKind::{LocalShell, PodExec}` (foundation-review §3 BLOCKER) |
| Logs viewer (UI activity) | `logs` | **P1** | **CS-15** | UX-R1 §7 qđ #1 (§11 câu 4 **đã giải**): CS-15 "UI logs viewer" (phụ thuộc CS-04+CS-05 — TASKS.md). Scope tối thiểu UXR-6: follow + **tự pause khi cuộn lên**; search `/` trong log (next/prev); wrap; timestamps; previous container; chọn container; `since`/`tail`; **luôn hiện "đang xem N dòng cuối / từ T"** + nút "load older" — **không cắt âm thầm** (F3 — k9s#1228). IPC dùng lại `logs_start` của CS-04 ([`ipc-contract.md`](./ipc-contract.md) §6.3) — "+B nếu thêm IPC additive" (TASKS CS-15). UXR-7 (logs gộp multi-pod/workload) = P1 sau, task-planner; UXR-8 (JSON logs) = P2 |
| Port-forward + statusbar badge | (statusbar) | **P1** | CS-11 | pf do k8x tạo mới stop được từ UI; pf chạy trong terminal chỉ hiện badge (foundation-review §3 MAJOR) |
| Mutations confirm (delete/scale/restart + force delete pod) | (dialog/menu) | **P1** | CS-12 | D5/D6 (xác nhận gõ theo DECISIONS #40); RBAC check theo từng object: `resource_mutation_access` (SelfSubjectAccessReview), không có lệnh batch `auth_can_i` |
| Bảng generic mọi kind + CRD browser (discovery, printer columns) | `workloads` | **P1** | **CS-13a** | tách từ CS-13 theo UXR-26/28 (TASKS.md): aggregated discovery có cache, server-side Table API, không tải trước, ngân sách hiệu năng (§5.1) — phụ thuộc CS-05, làm **trước CS-16**; CRD ngang hàng built-in, ghim sidebar được (UXR-28) |
| OpenAPI schema cho Monaco (validate/autocomplete CRD trong editor) | — | **P1** | CS-13 | phụ thuộc CS-09 + CS-13a (TASKS.md) |
| Overview | `overview` | **P1** | — | stat cards **cluster-scoped** cần trạng thái "no permission (verb/resource)" per card (D6) + "metrics unavailable" (§7); CPU/Mem **charts lịch sử** (Prometheus) = P2, usage hiện tại = P1 CS-17 (DECISIONS #30 — §5.3) |
| Sessions panel | `sessions` | **P1** (cùng CS-10) | — | W7; xem §3 và §11 câu 3 |
| Command palette + command registry + tìm resource thống nhất + go-to 1 bước + breadcrumb + recent/ghim + `:` resource jump + `?` cheat-sheet | (overlay) | **P1** | **CS-16** | UX-R1 §7 qđ #2 (§11 câu 2 **đã giải**) + scope mở rộng theo TASKS.md (UXR-15/22/26/27 — §5.1): grammar P1 tối thiểu `:`; phụ thuộc CS-05 + **CS-13a**; zone B+C; D2 yêu cầu palette phủ mọi action; việc sửa bảng P2 trong PLAN §6 do Claude thực hiện |
| Topology | `topology` | **P2** | — | foundation-review §1 MINOR (phase badge) |
| CLI bar `:` (surface riêng) | (overlay) | **P2** | — | surface phụ intent layer (ADR-009); `CliParser` + grammar P1 tối thiểu đã có từ **CS-16** qua palette (§5.1) — CLI bar P2 chỉ là surface thứ hai dùng chung parser |
| Terminal ⇄ UI mapping (chip/linkify) | (decoration) | **P2** | — | terminal-ui-mapping §8 |
| Mirror `-f`/`-w` + sensitive + Ask AI on selection | — | **P3** | — | terminal-ui-mapping §8 |
| Copy file vào/ra pod (GUI `kubectl cp`) | — | **P2** | — | UXR-24 ([Lens#1369](https://github.com/lensapp/lens/issues/1369), [k9s#658](https://github.com/derailed/k9s/issues/658)) — chưa có CS |
| Pop-out floating window | — | **P2** | — | windowing §8 |
| Window per cluster + fleet + restore | — | **P3** | — | windowing §8; `WindowManager` stub từ P1; so sánh cluster / cùng resource trên nhiều context (fleet read-only — UXR-23, P2+) |
| AI Assistant chat | `ai` | **P3** | — | AI **tắt mặc định, opt-in** (#18); không provider mặc định — wizard (#19); budget mặc định **150k** co theo context window (#21). Khi user bật AI: mặc định **suggest-only** (UXR-18 — đầu ra là diff/lệnh để user tự chạy; thực thi cần nâng chế độ có chủ đích); chat luôn hiện **context mà agent đang bám**. MCP server read-only (PLAN §1.2): ngoài P1 UI — task-planner tách change sau CS-08 (TASKS.md gap; UX-R1 §7 qđ #9) |

Nav nhóm "Network / Storage / Config / RBAC / Helm" trong demo: chưa có `kind` riêng trong enum đóng — §11 câu 1.

### 5.3 Bảng resource (chuẩn chung)

- **Cột P1 của Pods (chốt tường minh theo `PodRow` frozen):** `Status · Name · Ready · Restarts · Node · IP · Age`; thêm cột `Namespace` khi chọn "all namespaces". **Resource metrics — theo DECISIONS #30 + UXR-30 (thay phán quyết cũ "CPU/Mem = P2" của foundation-review §1 MAJOR):** *khai báo* (requests/limits/QoS/OOMKilled — kube API) = **P1, CS-08**; *sử dụng hiện tại* (metrics-server) = **P1, CS-17** — cột CPU/MEM (usage) **tuỳ chọn, mặc định hiện khi có metrics-server**, header ghi nguồn, tooltip mỗi ô = usage · request · limit · thời điểm; *lịch sử/throttling* (Prometheus) = **P2**. `PodRow` frozen CS-05 chưa có metrics — types additive chốt ở CS-17 design (`ipc-contract.md` §3). Quy tắc số liệu (UXR-30): **tách 3 loại số, không bao giờ trộn**; mỗi con số có **nhãn nguồn** (`spec`/`metrics-server`/`prometheus`) + **thời điểm mẫu và cửa sổ**; CPU millicores/cores theo ngưỡng, memory nhị phân `MiB/GiB`; **`% of request` và `% of limit` là 2 cột riêng** (không request/limit → "no limit", không tính %); memory = **working set** (gọi đúng tên); không đếm trùng (loại pause/`POD` container, init container không cộng vào usage hiện tại, sidecar native tính + gắn nhãn); tín hiệu kube API (QoS, OOMKilled gần nhất, restarts) luôn hiện kể cả không có metrics.
- **Virtual scroll** (TanStack Virtual, ADR-007) + **"load more"/continue token** — **không đánh số trang** (foundation-review §1 MINOR: pagination ≠ virtualization; demo "trang 1/9 (limit 500)" là fixture sai).
- **Density compact mặc định** (hàng 28–32px, D1/DECISIONS #9), toggle comfortable; row ~30px như demo.
- **Sort/filter:** selector/push-down phía server **bắt buộc** cho label/field selector + limit/continue (ADR-007: virtualization không thay pagination); sort/filter client-side chỉ trên tập đã fetch.
- **Filter bar (UXR-4 + mở rộng UXR-29, P0 — CS-06 cho pods, CS-13a cho mọi kind):** mở bằng `/` khi `tableFocus` (§6.3); filter active hiển thị dạng **chip** trên đầu bảng; `Esc` xoá. Cú pháp nền theo k9s ([README](https://github.com/derailed/k9s)): substring/regex, `!` đảo. **Nói được ngôn ngữ kubectl** (UXR-29 — cùng `CliParser`/grammar với palette `:`, UXR-15): label selector đầy đủ (`-l app=web,tier!=db`, `env in (prod,stg)`, `!canary`), field selector (`--field-selector status.phase!=Running,metadata.name=x`), phạm vi (`-n ns`, `-A` — chịu ngưỡng UXR-10), sắp xếp (`--sort-by=.metadata.creationTimestamp`), cột (`-o wide`, `-L app,version`, `--show-labels`); **dán nguyên lệnh `kubectl get …` → bóc phần filter**. Text tự do + regex trên mọi cột hiển thị (`nginx`, `/^api-.*-v2/`, `!nginx`). **Lọc theo cột tiện hơn kubectl** (client-side, P1): `status:CrashLoopBackOff`, `restarts>3`, `age<10m`, `ready!=n/n`, `node:worker-2`. **Minh bạch server/local:** `-l`/`--field-selector` push-down apiserver (theo quy tắc selector ở trên); text/regex/cột lọc trên dữ liệu đã tải — **mỗi chip điều kiện ghi rõ `server`/`local`**. Autocomplete key/value label, field path theo kind, ns, tên cột — từ cache sẵn có, không thêm request. **Lỗi cú pháp hiện ngay dưới ô filter** (vị trí + gợi ý), không xoá bảng; selector sai từ server → hiện lỗi apiserver đã làm sạch (không echo body — §9). **Hai chiều với kubectl:** "Copy as kubectl" ra đúng lệnh tương ứng filter hiện tại (§6.1 — C8); filter + sort lưu thành **view có tên**, ghim được (persist CS-07), nằm trong route nội bộ (§5.1). CRD: field selector chỉ áp cho field khai báo `selectableFields`, còn lại tự chuyển lọc local + ghi chú. IPC: `fieldSelector`, `sortBy`, `limit/continue` là param **additive** cho `resource_list_pods` (CS-06) và `resource_list` (CS-13a) — `ipc-contract.md` §3.
- **Tuỳ chỉnh cột (UXR-11 — giữ chỗ P1):** **resize + ẩn/hiện cột = CS-06b-2** (dời từ CS-06 — TASKS.md, design-review CS-06); **persist vào settings = CS-07** (ADR-008 L1); cột từ label/JSONPath per resource ([k9s#605](https://github.com/derailed/k9s/issues/605)) = P2. CS-05 giữ cột frozen (UX-R1 §7 qđ #5).
- **Freshness (UXR-19 — giữ chỗ P1):** bảng live hiển thị **"updated Xs ago"/live indicator** + refresh thủ công (§4.2, §6.3) — CS-06.
- Status = **màu + icon + chữ** (D3); row lỗi (CrashLoopBackOff…) có class lỗi (CS-05 acceptance test `PodsTable.test.tsx`).
- Action không quyền → **disabled + tooltip ghi đúng verb/resource thiếu** (D6; demo "Patch (no RBAC)").

## 6. Command registry, keybinding & when-clause

### 6.1 Command registry (C2)

- **ID dạng `domain.verb` camelCase** — ví dụ `workbench.popOut`, `workload.restart`, `settings.openJSON` (foundation-review §4). Đây là **namespace riêng của UI**, không phải tên IPC command (IPC = snake_case — `ipc-contract.md` §2). ID **ổn định, không đổi giữa các version** (C2).
- Mỗi command khai báo: `id`, `title`, `category`, `risk` (dùng enum `Risk` — `crates/k8x-core/src/risk.rs`), `when` (§6.3), `cliEquivalent` (C8 — lệnh `:`/deep link tương đương). **"Copy as kubectl"** (từ `cliEquivalent`) hiển thị trong **menu dòng + inspector**, kèm nút copy-name (UXR-16 — CS-06/08; H2: người dùng GUI vẫn muốn giỏi kubectl).
- Các command ID mới ở v0.2 (`table.*`, `resource.*`, `workbench.switchContext/switchNamespace/navigateBack/navigateForward/refresh/showKeybindings/closeAllTabs`) là **đề xuất của doc này** — tập ID chốt khi CS-16 dựng registry (ID ổn định từ đó, C2).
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
| `workbench.quickOpen` (palette mặc định = tìm resource thống nhất + go-to 1 bước — UXR-26/27, CS-16) | `Ctrl+K` (foundation-review §4) — UXR-27 đề xuất `Ctrl+P`: **xung đột, chờ chốt §11 câu 11** | `Cmd+K` / `Cmd+P` | `!terminalFocus` (Ctrl+K = readline kill-line) | P1 |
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
| `workbench.switchContext` | `Ctrl+Shift+K` | `Cmd+Shift+K` | `!terminalFocus` | P1 (CS-05 picker cơ bản; fuzzy/recent = CS-16 — UXR-3) |
| `workbench.switchNamespace` | `Ctrl+Shift+N` | `Cmd+Shift+N` | `!terminalFocus` | P1 (vượt frozen CS-05 → CS-06/16 — UXR-3) |
| `workbench.navigateBack` / `navigateForward` | `Alt+←` / `Alt+→` | `Ctrl+-` / `Ctrl+Shift+-` | (luôn) | P1 (CS-08 + shell — UXR-14; k9s `[`/`]` bind lại được) |
| `workbench.refresh` | `r` | `r` | `tableFocus` | P1 (CS-06 — UXR-19; **tránh `F5`/`Ctrl+R`** = webview reload) |
| `table.filter` (mở filter `/`) | `/` | `/` | `tableFocus` | P1 (CS-06 — UXR-4) |
| `table.filter.clear` | `Esc` | `Esc` | `tableFocus` (filter input mở hoặc chip active) | P1 (CS-06 — UXR-4) |
| `resource.openInspector` | `Enter` | `Enter` | `tableFocus` + row selected | P1 (CS-08 — UXR-5) |
| `resource.describe` | `d` | `d` | `tableFocus` + row selected | P1 (CS-08 — UXR-5) |
| `resource.logs` | `l` | `l` | `tableFocus` + row logs-able | P1 (CS-15 — UXR-5) |
| `resource.shell` | `s` | `s` | `tableFocus` + row pod | P1 (CS-10 — UXR-5) |
| `resource.yaml` | `y` | `y` | `tableFocus` + row selected | P1 (CS-09 — UXR-5) |
| `resource.portForward` | `Shift+F` | `Shift+F` | `tableFocus` + row pf-able | P1 (CS-11 — UXR-5) |
| `workbench.showKeybindings` (`?` cheat-sheet) | `?` (= `Shift+/`) | `?` | `!terminalFocus && !inputFocus && !editorFocus` | P1 (CS-16 — UXR-22) |
| `workbench.closeAllTabs` | (palette/menu) | — | ≥1 tab | P1 (UXR-14) |
| `workbench.popOut` | (context menu/palette) | — | có activity active | P2 |

> `Ctrl+Alt+B` cho right sidebar trong windowing-panels §4.1 **bị loại** (AltGr, foundation-review §2 MAJOR) — thay bằng `Ctrl+Shift+Y` ở trên; windowing-panels sẽ được sửa cho khớp (ngoài phạm vi file của doc này).

**Quy tắc phím 1 chữ trên dòng (UXR-5, P0 — UX-R1 §7 qđ #7):**

- Chỉ hiệu lực khi `tableFocus` (grid focus, không phải input) + có row selected; điều hướng row bằng phím mũi tên (kiểu Headlamp PR#5728).
- **Không trùng prefix chord `g`:** `g` dành riêng làm prefix chord (`g o`, `g w`, `g t`, `g a`, `` g ` `` — bảng trên) — không gán hành động cho phím `g` đơn.
- **Không type-ahead** khi `tableFocus` ở v1: phím chữ = command (k9s-style); nếu sau này cần type-ahead search thì phải mở qua input riêng (không xung đột).
- **Destructive không có phím trực tiếp:** delete/scale/restart luôn qua **dialog D5** (blast radius + dry-run + xác nhận: delete gõ `delete`, force delete pod gõ `force delete`, scale/restart chỉ bấm Confirm sau dry-run — DECISIONS #40, thay cho "gõ tên") — **không** sao chép anti-pattern `ctrl-k` "kill immediately with no dialog" của k9s (F11; D5).
- **Migration note (bắt buộc trong `?` cheat-sheet, CS-16):** ghi rõ các lệch có chủ đích so với k9s — `Ctrl+K` ở k8x = quick open, ở k9s = kill pod (lệch an toàn: k8x không phá); `Ctrl+D` không phải delete. Cheat-sheet **theo ngữ cảnh**: chỉ liệt kê binding đang hiệu lực theo `when` (UXR-22).
- Khi `terminalFocus`, mọi phím 1 chữ đi vào shell (passthrough — quy tắc chung ở trên); các binding `tableFocus` vì thế không bao giờ chạm terminal, không cần thêm vào `commandsToSkipShell`.

- **`terminal.commandsToSkipShell` mặc định** (chỉ phím Shift/Cmd): `workbench.showPalette`, `workbench.nextTab`, `workbench.prevTab`, `workbench.toggleSidebar` (biến thể Shift), `workbench.togglePanel` (biến thể Shift), `workbench.toggleAuxBar`, `workbench.focusMain` + các biến thể macOS `Cmd+…` (windowing §4.1: "command palette, đổi tab, toggle zone qua Ctrl+Shift+…, focus ra ngoài terminal").

### 6.4 Vòng đời app & window (chốt theo foundation-review §2)

- **Đóng window cuối:** Windows/Linux = **thoát app**, nếu còn session sống thì confirm "N session đang sống (M prod) sẽ bị dừng"; macOS giữ convention (đóng window không quit) nhưng vẫn hiển thị badge Dock khi còn session; **tray = P3, optional** (feature `tray-icon` + `libappindicator` Linux — dep/feature cần duyệt O6).
- **Restore:** tách 2 trường hợp — *restore lúc khởi động*: layout + tab; tab terminal = **shell mới** + banner "phiên trước đã kết thúc" (v1 không persist session); *reopen window trong cùng phiên*: re-attach session thật (windowing §4.3 sửa theo review).
- **Idle timeout** (W7, windowing §4.4 sửa theo review; **UX-R1 §7 qđ #8 + UXR-25 — giữ chỗ P1**): idle = **không có input của user**; áp cho *pod exec* + *port-forward*; **local shell không timeout** (chỉ hiện trong Sessions panel). **Cấu hình theo `environment`** (`cluster.profiles.<ctx>.environment` — §4.1), **cảnh báo trước khi cắt** (countdown/toast — không cắt im lặng) để không phá thói quen "mở cả ngày" (k9s open-all-day — HN 23364208/36781077); dev mặc định timeout dài hoặc không có (chờ validate UX-R1 §6 Q7). Giá trị + cơ chế chốt ở **CS-10 design + windowing-panels v0.3**.
- **Terminal pin context (UXR-2, P0 — DECISIONS #29):** mỗi terminal local **pin vào context của window lúc mở** + **nhãn context trên tab terminal**; k8x không bao giờ ghi kubeconfig/`current-context` (§4.1). `kubectl config use-context` trong terminal chỉ được *phản ánh* lên UI (pill/banner), không ghi file. **Cơ chế pin để mở** (ví dụ kubie-style KUBECONFIG tạm per-shell — cách này chép credential ra đĩa, đụng xử lý kubeconfig = **Zone A**): chốt ở **design CS-10, cần security-reviewer duyệt** (UX-R1 §7 qđ #3). Nếu chọn file kubeconfig tạm chứa credential → **phải sửa đổi DECISIONS #29 qua Zone A** trước (0600/ACL, thư mục riêng của app, xoá khi hết session + khi khôi phục sau crash, không log) — **câu hỏi spec chặn** của CS-10.
- Mọi command tạo window là **async** (tránh deadlock Tauri trên Windows — foundation-review §2 MAJOR).

## 7. Ma trận trạng thái (BẮT BUỘC cho mọi view)

Mọi view/doc UI per-change phải xử lý đủ các trạng thái sau (trích dẫn mục này, không chế biến lại — foundation-review §1 MAJOR: demo thiếu toàn bộ; CS-05 cần loading/empty/error ngay):

| Trạng thái | Trigger | Render | Nguồn |
|---|---|---|---|
| `first-run` | lần khởi động đầu, chưa kết nối | đi thẳng tới **ContextPicker** + empty state D7 — **không login/account/telemetry gating** (UXR-17, P0; F8 — Lens#5444; PLAN §1.4) | §1; CS-05/CS-14 |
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
| `read-only` (giữ chỗ P1) | `cluster.profiles.<ctx>.readOnly` = true (UXR-9) | ẩn/disable mutate + tooltip (D6) — cùng cơ chế `forbidden`; chip "read-only" trên banner | §4.1; CS-07 (setting) + CS-12 (enforce) |
| `disconnected` / `reconnecting` / `stale since…` / `stale — pinned <ctx> ≠ window <ctx>` | §4.2 · §3 (đổi context trong window) | giữ dữ liệu cũ, **mờ + nhãn stale**, banner tương ứng; trạng thái bình thường hiện **"updated Xs ago"/live indicator** (UXR-19 — CS-06) | foundation-review §2/§4; UX-R1 |
| `feature-off` | AI tắt (#18) | nút "Ask AI" (**SVG icon inline component, `aria-hidden` + text label** — [`ui-quality.md`](ui-quality.md) §4 Icons; ✦ trong mockup chỉ là placeholder) **disabled + tooltip "AI đang tắt — Enable AI…"** — không ẩn (D6) | foundation-review §1 MAJOR |
| `metrics-unavailable` (P1 — CS-17) | thiếu metrics-server, 403 trên `metrics.k8s.io`, mẫu quá cũ, Prometheus không cấu hình/không truy vấn được | **"—" + lý do + cách khắc phục** (D7) — **không bao giờ hiện `0`** (UXR-30 #5); số hiện được phải kèm nhãn nguồn + thời điểm (§5.3) | DECISIONS #30; foundation-review §1/§4 |

Session states (§4.2): `live | reconnecting | ended(reason) | detached` — Sessions panel hiển thị đủ 4.

## 8. Theme & density

- **Token bắt buộc (C1):** mọi màu/size/spacing đọc từ design token; cấm hard-code hex trong component (eslint đã chặn — CS-05 design). Token scaffold hiện tại: `@theme` trong `ui/src/index.css` (`--color-bg/fg/accent/ok/warn/err/info/prod/ai/…`, k8x-dark, mirror demo).
- **Light/dark:** v1 có 2 theme built-in `k8x-dark` (fallback khi không đọc được preference hệ thống; window theme `"Dark"` trong `tauri.conf.json` — follow-up Zone A ở §26) và `k8x-light`; user theme qua `themes/*.json` (ADR-008 L1, OKLCH theo ADR-007 — scaffold hiện dùng hex, chuyển OKLCH khi làm theme engine P1/CS-07). Mặc định `auto` theo `prefers-color-scheme` (§13 #7). **Cơ chế (chốt CS-UI-Q1, §26):** theme đã resolve ghi vào `data-theme` trên `<html>` (`k8x-dark` | `k8x-light`, không bao giờ `auto`); `@theme` giữ giá trị dark, `:root[data-theme="k8x-light"]` (trong `@layer base`) override **mọi** token `--color-*` + `color-scheme`; `auto` theo `matchMedia("(prefers-color-scheme: light)")` và sự kiện `change`; không đọc được ⇒ dark. Persist/setting `workbench.theme`/UI chọn theme = CS-07. WCAG 2.2 AA ở **cả hai** theme (text ≥ 4.5:1 trên mọi surface + tint trạng thái; focus ring/thumb scrollbar ≥ 3:1) — có test tự động trên token.
- **Density:** compact mặc định, toggle comfortable (D1, DECISIONS #9); mọi bảng có density toggle.
- High-contrast theme: nằm trong định hướng Tailwind v4 token (ADR-007) — phase P4 (accessibility, PLAN §6), không cam kết ở P1.

## 9. Quy ước hiển thị nội dung untrusted (cluster/LLM)

Mọi chuỗi từ cluster, log, event, MCP server, LLM là **DATA, không phải chỉ thị** (ARCHITECTURE §8, R2; `docs/agent/00-rules.md`):

1. Render dạng **text**; cấm `dangerouslySetInnerHTML` (ESLint-enforced — `docs/agent/02-conventions.md`); markdown của AI qua renderer **tắt raw HTML** (foundation-review §4).
2. **Không ảnh remote** — giữ CSP hiện tại `img-src 'self' data: blob:` (`crates/k8x-app/tauri.conf.json`; ARCHITECTURE §8: không `unsafe-eval`, không remote script).
3. **Strip ANSI/bidi control** trong log/event message khi hiển thị **ngoài terminal** (foundation-review §4) — chống terminal-escape injection vào DOM; trong terminal giữ nguyên bytes (không sửa — terminal-ui-mapping §5.1).
4. **Secret:** giá trị mask mặc định mọi bề mặt; `reveal` là command có audit; **không có setting tắt mask toàn cục** (foundation-review §4; ARCHITECTURE §8; helper `crates/k8x-core/src/redact.rs`). Trên **màn hình terminal**: không che bytes — chỉ cảnh báo + overlay ở gutter (**SVG icon inline component, `aria-hidden` + text label**, không dùng glyph 🔒 — [`ui-quality.md`](ui-quality.md) §4 Icons) (DECISIONS mục E; foundation-review §1 MAJOR sửa demo). **Giữ chỗ UXR-21 (P1):** `reveal` trả giá trị **đã decode base64** sẵn (audit, theo từng key — `secret_reveal`, `ipc-contract.md` §6.3); edit Secret trong YAML thì **encode trong suốt**; reveal **tự che lại sau timeout** (`assumption` — chờ validate UX-R1 §6 Q10) — CS-08/09.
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

Không tự chọn khi nguồn mâu thuẫn/thiếu — ghi lại đây chờ Claude review chốt. **v0.2:** câu **2** và **4** đã được giải bởi review UX-R1 ([`research/user-habits.md`](../research/user-habits.md) §7), câu **8** giải một phần; các câu còn lại vẫn mở:

1. **Kind cho nhóm resource khác** (Network/Storage/Config/RBAC/Helm trong demo nav): enum đóng §3 không có kind riêng — tái dùng `workloads` với `target` = GVR, hay mở rộng enum? (demo `k8x-ui-demo.html` nav; foundation-review §4 chỉ chốt enum 11 kind.) **Vẫn mở** — UX-R1 không quyết; UXR-13 (view gộp nhiều loại resource: nhóm "workloads" deploy/sts/ds + pods, CRD kèm printer columns — P1, CS-06/13) làm nhu cầu chốt nav theo nhóm GVR cấp bách hơn.
2. ~~**Palette P1 vs P2**~~ — **ĐÃ GIẢI (UX-R1 §7 quyết định #2):** palette + command registry + `:` resource jump = **P1, CS-16** (grammar P1 tối thiểu §5.1; TASKS.md đã ghi); CLI bar surface riêng = **P2**. Việc sửa bảng P2 trong PLAN §6 do Claude thực hiện (ngoài phạm vi file của doc này).
3. **Sessions panel / shell CS chưa tồn tại:** foundation-review §2 BLOCKER + §6 action #3 — chọn (a) thêm CS "shell: activity model + zones + command registry + layout.json" trước CS-10 (Sessions panel đi cùng CS-10), hoặc (b) P1 đóng tab terminal = stop session có confirm cho đến khi Sessions panel tồn tại. Doc này ghi quy tắc cứng "W5 không ship trước W7"; phương án (a)/(b) chờ task-planner. **Vẫn mở** — v0.2 tăng áp lực cho phương án (a): UXR-14 cần history back/forward + Close all (§3), UXR-1 cần nhãn context/stale per tab (§3).
4. ~~**Logs UI activity thuộc CS nào**~~ — **ĐÃ GIẢI (UX-R1 §7 quyết định #1):** **CS-15 "UI logs viewer"** (P1, phụ thuộc CS-04 + CS-05 — TASKS.md đã ghi); scope UXR-6, UXR-7 multi-pod = P1 sau (task-planner), UXR-8 JSON = P2. Xem §5.2 dòng Logs.
5. **Window label scheme + capability:** `capabilities/default.json` hiện chỉ cấp `"windows": ["main"]`; sơ đồ label `main`/`cw-<n>`/`pop-<n>`/`fleet-<n>` + capability glob là **thay đổi Zone A** (Claude + security-reviewer, foundation-review §2 BLOCKER + §6 action #6) — cần spike verify Tauri 2 nhận glob.
6. **Min size của pop-out window:** chưa có nguồn; chốt ở change P2.
7. **Theme theo OS (`prefers-color-scheme`):** PLAN/ADR-008 chỉ nói `themes/*.json` + setting; chưa chốt có auto-mode hay không.
8. **Demo v0.3 chưa sửa 5 điểm lệch** (foundation-review §1 + §6 action #5 — việc của owner demo): `scrMap` thiếu `win/term/cli`; toggle prod accent (sai D4); AI provider mặc định (sai #18/#19); budget 200k (sai #21 — đúng là 150k); "layout per window" (sai ADR-010); mask secret trên terminal (sai DECISIONS E). Đến khi sửa, mọi màn demo phải đọc kèm ghi chú này. **Giải một phần (UX-R1 §7 quyết định #10):** demo **v0.4** sẽ thêm màn logs đầy đủ trạng thái (search, "đang xem N dòng cuối / load older", previous container, logs gộp multi-pod) khi làm **CS-15** — không chặn CS-05; 5 điểm lệch trên vẫn chờ owner demo.
9. **Giới hạn tab/zone = 20** và binding `Ctrl+Shift+Y`/`Ctrl+Shift+M` là **đề xuất của doc này** (không có trong nguồn ratify) — command ID ổn định, giá trị phím/limit có thể chỉnh khi review hoặc khi implement (bind lại được qua `keybindings.json`). **v0.2 bổ sung đề xuất mới** (UX-R1 yêu cầu *có* binding mặc định nhưng không quy định phím): `Ctrl+Shift+K` (switchContext), `Ctrl+Shift+N` (switchNamespace), phím 1 chữ trên dòng (`Enter`/`d`/`l`/`s`/`y`/`Shift+F`/`r`), `/`, `?`, `Alt+←/→`, sentinel namespace `"*"` (§3) — tất cả chốt giá trị cuối ở CS-16 registry / `keybindings.json`.
10. **Ngưỡng cảnh báo "cluster lớn" (UXR-10):** nguồn không có con số ratify (tham chiếu duy nhất: Headlamp#3813 crash ~2k–5k pod) — giá trị ngưỡng + hành vi giới hạn chốt ở **CS-06** (all-namespaces) và change topology P2.
11. **Phím mở palette/go-to: `Ctrl+K` vs `Ctrl+P`** (mới, từ maintainer bổ sung 2026-11-11): foundation-review §4 chốt `workbench.quickOpen` = `Ctrl+K`; UXR-27 #1 đề xuất go-to resource = `Ctrl+P`/`Cmd+P`. Hai nguồn ratify lệch nhau — doc này **không tự chọn** (§6.3 ghi cả hai); chờ Claude review chốt 1 binding mặc định (bind còn lại vẫn gán được qua `keybindings.json`).
12. **Tên param route nội bộ cho filter** (mới): foundation-review §4 dùng `sel=<labelSelector>`; UXR-29 #7 dùng `?ns=&l=&fs=&sort=` (tách label/field selector + sort). Ngữ nghĩa UXR-29 rộng hơn và mới hơn, nhưng đổi tên param là breaking với grammar đã trích dẫn — thống nhất ở **CS-06 design**, chờ Claude review xác nhận.

## 12. Truy vết UXR → ui-shell (v0.2)

Bàn giao theo UX-R1 §7: **P0** (1, 2, 3, 4, 5, 10, 14, 15, 17) phải được đáp ứng trước khi duyệt; **P1** (9, 11, 12, 19, 20, 22, 25) giữ chỗ. **Maintainer bổ sung 2026-11-11** (user-habits §2.1, các commit `5fdde81..d1815f9`): **UXR-26..30 đều P0**, đích ghi ngay trong `ui-shell.md` — đáp ứng trong v0.2 như bảng dưới. Định nghĩa + bằng chứng từng UXR: [`research/user-habits.md`](../research/user-habits.md) §5.1 + §2.1.

| UXR | Ưu tiên | Mục đáp ứng trong doc này | Change |
|---|---|---|---|
| UXR-1 — activity pin cứng context + namespace | **P0** | §3 (model bắt buộc `clusterId`+`namespace`, nhãn context trên tab, quy tắc đổi context trong window), §2.3 (diagram), §5.1 (route mang pin), §7 (dòng `stale — pinned <ctx> ≠ window <ctx>`) | CS-05/06/08/10 |
| UXR-2 — không bao giờ ghi `current-context`; terminal pin context | **P0** | §4.1 (DECISIONS #29), §6.4 (pin context + nhãn tab terminal; cơ chế chốt ở CS-10 — Zone A, security-reviewer) | CS-05, CS-10 |
| UXR-3 — switcher ctx/ns bằng bàn phím | **P0** | §5.1 (fuzzy + recent/favorites, ≤2 thao tác, gõ tay ns khi không có quyền list), §6.3 (`workbench.switchContext`/`switchNamespace`, `:ctx`/`:ns`) | CS-05 (picker frozen) + CS-16 |
| UXR-4 — `/` filter khi `tableFocus` | **P0** | §5.3 (chip filter, `!` đảo, `-l` push-down server, `Esc` xoá), §6.3 (`table.filter`/`table.filter.clear`) | CS-06 |
| UXR-5 — phím 1 chữ trên dòng đang chọn | **P0** | §6.3 (`Enter`/`d`/`l`/`s`/`y`/`Shift+F` + quy tắc `tableFocus`, không trùng chord `g`, không type-ahead; destructive **luôn** qua dialog D5 — không phím kill trực tiếp) | CS-06/08/09/10/11/12/15 |
| UXR-6 — logs viewer activity | **P0** | §5.2 dòng Logs (scope CS-15: follow+tự pause, search, wrap, timestamps, previous, container, since/tail, **"đang xem N dòng cuối / từ T"** + "load older" — không cắt âm thầm) | **CS-15** (qđ #1) |
| UXR-10 — mặc định an toàn cluster lớn | **P0** | §5.1 (mở theo `defaultNamespace`, không mặc định all-ns; ngưỡng → cảnh báo + giới hạn + "load more"; topology không load trước khi chọn ns), §5.3 | CS-05/06 (+ topology P2) |
| UXR-14 — activity bền + history | **P0** | §3 (logs/exec/details quay lại được; `navigateBack/Forward`; Close all), §6.3 (`Alt+←/→`) | CS-08 + shell CS (§11 câu 3) |
| UXR-15 — `:` resource jump ngay ở P1 | **P0** | §5.1 (palette `:` mode P1, grammar tối thiểu `:<kind-alias>`/`:ctx`/`:ns` + alias k9s), §5.2 dòng palette | **CS-16** (qđ #2) |
| UXR-17 — không tài khoản, offline hoàn toàn | **P0** | §1 (bullet "Không tài khoản — offline hoàn toàn"), §7 (dòng `first-run`) | CS-05, CS-14 |
| UXR-26 — tìm kiếm resource thống nhất, gồm CRD | **P0** | §5.1 (ô tìm duy nhất theo kind/alias/short name/group từ discovery — built-in + CRD; đếm lười; printer columns), §5.2 (dòng CS-13a, dòng palette) | CS-16 (search UI) + **CS-13a** (discovery — làm trước CS-16) |
| UXR-27 — truy cập resource 1 bước, điều hướng phẳng | **P0** | §5.1 (go-to palette mặc định, đường dẫn dán được, recent + ghim, nhớ vị trí theo cluster, không bắt chọn group, Secret chỉ index tên), §2.2 (breadcrumb sửa được ở titlebar), §6.3 (phím mở palette — xung đột `Ctrl+K`/`Ctrl+P` ở §11 câu 11) | CS-16, CS-13a, CS-07 (persist) |
| UXR-28 — CRD nhanh, ngang hàng built-in | **P0** | §5.1 (kind phẳng + ghim sidebar, aggregated discovery + cache + refresh nền, không tải trước — ADR-003/R5, server-side Table API, ngân sách hiệu năng), §5.2 (dòng CS-13a) | CS-13a + CS-16 |
| UXR-29 — filter bar ngôn ngữ kubectl | **P0** | §5.3 (bullet Filter bar: grammar kubectl đầy đủ, chip `server`/`local`, autocomplete, lỗi cú pháp inline, view có tên, "Copy as kubectl" 2 chiều), §5.1 (route mang `l/fs/sort` — §11 câu 12), §6.3 (`/`) | CS-06 (pods), CS-13a (mọi kind), CS-16 (parser chung), CS-07 (persist view) |
| UXR-30 — resource pod rõ nguồn, đúng số | **P0** | §5.3 (bullet cột: tách 3 loại số + nhãn nguồn/thời điểm, `%req`/`%lim` riêng, working set, không đếm trùng, cột CPU/MEM tuỳ chọn), §7 (dòng `metrics-unavailable`: "—" + lý do, không hiện `0`), §5.2 (dòng CS-08, **CS-17**, Prometheus P2) | CS-08 (kube API), **CS-17** (metrics-server — DECISIONS #30), Prometheus P2 |
| UXR-9 — read-only profile per context | P1 (giữ chỗ) | §4.1 (`cluster.profiles.<ctx>.readOnly` — gợi ý bật cho prod, chờ validate Q9), §7 (dòng `read-only`) | CS-07 (setting), CS-12 (enforce) |
| UXR-11 — tuỳ chỉnh cột | P1 (giữ chỗ) | §5.2 dòng Pods (frozen CS-05), §5.3 (resize/ẩn = CS-06, persist = CS-07, label/JSONPath = P2) | CS-06/07 (qđ #5) |
| UXR-12 — nhiều namespace (tập con) | P1 (giữ chỗ) | §5.1 (CS-06; additive theo [`ipc-contract.md`](./ipc-contract.md) §3 — qđ #6) | CS-06 |
| UXR-19 — freshness hiển thị được | P1 (giữ chỗ) | §4.2 ("updated Xs ago"/live indicator + refresh; lỗi luôn ở banner), §5.3, §6.3 (`workbench.refresh`) | CS-06 |
| UXR-20 — auth tương tác (exec plugin/MFA) | P1 (giữ chỗ) | §4.2 (sub-state `auth-wait` + nút Cancel + timeout) | CS-05 (trong frozen) / CS-06 |
| UXR-22 — `?` cheat-sheet theo ngữ cảnh | P1 (giữ chỗ) | §6.3 (`workbench.showKeybindings`; liệt kê binding theo `when` hiệu lực; migration note k9s) | CS-16 |
| UXR-25 — idle timeout không cắt ngang thói quen | P1 (giữ chỗ) | §6.4 (cấu hình theo `environment`, cảnh báo trước khi cắt, dev dài/không — qđ #8) | CS-10 + windowing-panels v0.3 |

Các UXR còn lại của UX-R1 (ngoài danh sách bàn giao) cũng đã có chỗ trong v0.2: UXR-7/8 (§5.2 dòng Logs — P1 sau/P2), UXR-13 (§11 câu 1), UXR-16 (§6.1 "Copy as kubectl"), UXR-18 (§5.2 dòng AI — suggest-only + MCP gap), UXR-21 (§9 mục 4), UXR-23 (§5.2 dòng fleet), UXR-24 (§5.2 dòng copy file).

## 13. Kết luận review (Claude, 2026-11-11) — chốt §11

**Verdict: APPROVED v1.0.** Bảng truy vết §12 đáp ứng đủ UXR P0 (1, 2, 3, 4, 5, 10, 14, 15, 17) và UXR-26..30 của maintainer; giữ chỗ P1 đầy đủ. Quyết định cho §11:

1. **Kind cho resource ngoài workloads:** thêm kind **`resources`** vào enum đóng = bảng generic cho *mọi* GVR (built-in + CRD), `target` = GVR (CS-13a). `workloads` giữ cho pods + nhóm deploy/sts/ds (UXR-13). Nav nhóm Network/Storage/Config/RBAC là **lối tắt** mở `resources` với GVR tương ứng — không thêm kind cho từng nhóm. Enum: `overview | workloads | resources | inspector | yaml | diff | logs | terminal | sessions | settings | topology | ai | helm` (`helm` thêm bởi CS-53: một tab Helm cho mỗi `(clusterId, namespace)`, `target` = `""` hoặc `release/<ns>/<name>`; không persist — Rust `Kind` chưa có `helm`).
2. Đã giải (UX-R1).
3. **Chọn (a):** thêm change **CS-18 "Shell foundation"** (activity model có `clusterId`+`namespace`, tab strip 3 zone main/bottom/right + Move-to, history back/forward, Close all, nhãn context/stale per tab, layout phía UI) — làm **ngay sau CS-06**. Persist `layout.json` (Zone A) do Claude làm trong CS-07. Sessions panel đi cùng CS-10. Fallback cứng tới khi có Sessions panel: **đóng tab terminal/logs = stop session có confirm** (W5 không ship trước W7).
4. Đã giải (CS-15).
5. Hoãn: change P2 đầu tiên mở window thứ 2 (Zone A + spike). Không chặn P1.
6. Hoãn: change pop-out P2.
7. **Theme mặc định `auto`** (theo `prefers-color-scheme`), setting `workbench.theme = auto | k8x-dark | k8x-light | <user theme>`; chốt key trong CS-07.
8. Demo: Claude sửa 5 điểm lệch + thêm màn logs trong **demo v0.4** cùng lúc với CS-15; tới khi đó ghi chú §11.8 vẫn có hiệu lực.
9. **Chấp nhận** các đề xuất: limit 20 tab/zone (setting), `Ctrl+Shift+Y`, `Ctrl+Shift+M`, `Ctrl+Shift+K` (context), `Ctrl+Shift+N` (namespace), phím 1 chữ, `/`, `?`, `Alt+←/→`, sentinel ns `"*"` — tất cả bind lại được; command ID ổn định từ CS-16.
10. **Ngưỡng cluster lớn mặc định = 2000 object** cho all-namespaces/go-to (setting `resources.largeListThreshold`), chốt hành vi chi tiết ở CS-06.
11. **`workbench.quickOpen` (go-to resource 1 bước) = `Ctrl+P` / `Cmd+P`** — yêu cầu xuất phát từ maintainer (UXR-27) và quen tay VS Code; `when: !terminalFocus` (trong terminal `Ctrl+P` là history của readline → passthrough). **`Ctrl+K` không gán mặc định** (tránh nhầm với kill-pod của k9s và kill-line của readline). `Ctrl+Shift+P` = command mode như cũ.
12. **Param route filter theo UXR-29: `?ns=&l=&fs=&sort=`.** `sel=` chưa ship nên đổi không breaking; foundation-review §4 coi như được thay thế.

Ràng buộc cho mọi `ui-ux.md` per-change: trích dẫn §3 (activity model), §5.3 (bảng/filter), §6.3 (phím), §7 (ma trận trạng thái), §9 (untrusted); không định nghĩa lại.

## 14. Cập nhật CS-15 — logs viewer (Claude planner, 2026-11-12)

Chốt theo `openspec/changes/cs-15-logs-viewer/design.md` (không đổi enum kind, không đổi `closeRequiresConfirm`/`activityTitle`):

1. **Activity `logs`:** `target = "pod/<name>"`, `namespace` = ns của pod (không bao giờ `"*"`), mở ở zone **bottom** (mockup §2.1) — tiêu đề tab `Logs · pod/<name>`; mở lại cùng pod = focus (dedupe §3). Lối vào P1 = nút **"Logs"** ở ô cuối mỗi hàng pods (`aria-label="Logs for <pod>"`); phím `l` (`resource.logs`, §6.3) vẫn thuộc CS-08 và gọi **cùng** hành động.
2. **W5/W7 (§13.3 fallback) — CS-15 ship confirm:** tab logs có `sessionId` (stream đang sống) ⇒ Close hiện confirm `role="alertdialog"` "Stop and close / Cancel" (`Esc` = Cancel); stream đã kết thúc ⇒ đóng thẳng. Thay cho việc CS-18a từ chối đóng (B95). Close all vẫn bỏ qua session sống. Đóng tab **vẫn giết session** (W5 chưa ship).
3. **Session sống khi tab bị ẩn:** đổi tab/zone, Move-to, đổi context window ⇒ stream tiếp tục trên context đã pin, tab không bao giờ `stale` (§3); session nằm trong store UI theo activity id. Reload window ⇒ Rust dừng mọi session của window.
4. **Shell store:** thêm action `setSession {id, sessionId | null}` (additive) — App ghi id khi stream sống, xoá khi kết thúc ⇒ `closeRequiresConfirm` phản ánh đúng trạng thái.
5. **Phím trong view logs** (chỉ khi focus nằm trong view — không global, không đụng §6.3): `/` focus ô search; `Enter`/`Shift+Enter` match sau/trước (wrap); `Esc` xoá search; `End` về cuối + bật follow. Đăng ký vào command registry ở CS-16.
6. **§9.3 áp dụng:** ANSI bị **strip** (không render màu), `\r` bỏ, control/bidi còn lại → U+FFFD; text-only, search highlight bằng `<mark>`. Trạng thái §7: skeleton · `error:*` (reason + hint, giữ dòng đã có, Restart) · `Stream ended/stopped` + Restart. **Không** tự reconnect logs ở CS-15 (lệch §4.2 — câu hỏi mở Q2 của CS-15).

## 15. Cập nhật CS-06b-1 — filter kubectl lát 2a (Claude planner, 2026-11-12)

Chốt theo `openspec/changes/cs-06b-1-filter-kubectl/design.md` (mở rộng §5.3 filter bar; grammar CS-06 giữ nguyên, chỉ thêm):

1. **Lọc cột (UXR-29 #3, local):** `[!]<cột><op><giá trị>` với cột `status·name·namespace(ns)·ready·restarts·node·ip·age`, op `: = != > < >= <=` theo kiểu cột (`:` = chứa, không phân biệt hoa thường; `ready=n/n` = đủ ready; `age` dùng tuổi live). Tên không phải cột (`app=web`, `nginx:1.25`) vẫn là text như CS-06; tên sai + `>`/`<` (`restart>3`) → lỗi inline.
2. **`--sort-by` / `-o wide` (local):** whitelist JSONPath (`.metadata.name|namespace|creationTimestamp`, `.status.containerStatuses[0].restartCount`, `.spec.nodeName`, `.status.podIP`), sort tăng dần, null cuối; `-o wide` được chấp nhận (no-op — Node/IP đã là cột mặc định). Chip `local`, không resubscribe.
3. **Dán `kubectl get …` (UXR-29 #1):** `kubectl|kubecolor|oc|k get pods …` → bóc scope/selector/sort/`-o wide`/1 tên pod (→ `metadata.name=`); cờ watch/output/kết nối/credential bị **bỏ theo tên** + notice `filter-ignored` (không bao giờ hiện value); `--context` **không bao giờ** được áp (view giữ pin — §3, DECISIONS #29); cú pháp shell → lỗi. Chỉ parse text — không thực thi.
4. **"Copy as kubectl" (§6.1 C8, UXR-29 #7):** nút `copy-kubectl` trên filter bar → `kubectl get pods --context <pin> (-n <ns>|-A) [-l …] [--field-selector …] [--sort-by=…] [-o wide]`, quote POSIX, từ chối ký tự điều khiển; điều kiện chỉ-local được liệt kê "không gồm". Clipboard qua web API (không capability mới). Bản cho menu dòng/inspector (UXR-16) vẫn thuộc CS-08/CS-16.
5. **Route (§5.1, §13 #12):** codec `?ns=&l=&fs=&sort=` **+ `o` (`wide`) + `q` (điều kiện local dạng text)**; `-A` ↔ `ns=*`. Giải mã coi là untrusted (cap 8192, param trùng → lỗi, `q` không được chứa flag) và luôn đi qua parser. Chưa nối vào history/deep link (CS-06b-2/CS-16).
6. **Chưa làm (CS-06b-2):** resize/ẩn cột (UXR-11), tập con namespace (UXR-12), `-L`/`--show-labels`, autocomplete, view có tên.

## 16. Cập nhật CS-08a — chọn row + phím chữ + Inspector pod (Claude planner, 2026-11-12)

Chốt theo `openspec/changes/cs-08a-row-keys-describe/design.md` (không đổi enum kind, không đổi `shellStore`):

1. **`tableFocus` (§6.2/§6.3) cho bảng pods:** grid = vùng cuộn `pods-scroll` (`tabIndex=0`, `aria-activedescendant` → row đang chọn, `aria-selected` trên `<tr>`; giữ ngữ nghĩa `<table>`). ↑↓/PgUp/PgDn/Home/End chọn row; click row = chọn + focus grid. Selection theo **namespace/name**, giữ qua cập nhật live; row đang chọn biến mất ⇒ con trỏ giữ **vị trí** (k9s). `/` và `r` vẫn chạy khi grid focus.
2. **Phím 1 chữ (§6.3, UXR-5):** `Enter` = `resource.openInspector` (focus ở lại bảng); `d` = `resource.describe` = **cùng tab inspector**, focus chuyển vào inspector; `l` = `resource.logs` = **cùng** `openLogs` của nút Logs (CS-15, zone bottom — §14.1). `s`/`y`/`Shift+F` (CS-10/09/11 chưa có) = thông báo `role="status"` "`<Label> (<key>) is not available yet`" 4 s, không làm gì khác (D6: không ẩn âm thầm). Ctrl/Meta/Alt, `g`, `Delete` = không làm gì; không phím nào là mutate (D5). Phím gõ trên nút con của row (vd nút Logs) không kích hoạt action của row. Đăng ký vào registry/`keybindings.json` + cheat-sheet `?` ở CS-16.
3. **Activity `inspector`:** `target = "pod/<name>"`, `namespace` = ns của pod, mở ở zone **right** (§2.2, §5.2) — tiêu đề `Inspector · pod/<name>`; mở lại = focus (dedupe §3). Là **data kind** ⇒ đổi context window ⇒ `stale` (§3/§7), không gọi lại describe. Không bám selection (mỗi pod 1 tab pinned).
4. **Nội dung (CS-08a):** snapshot describe (`Refresh`, "Fetched HH:MM:SS · source: kube API" — DECISIONS #30): status/QoS/node/IP/owner/SA; mỗi container: state + last state, restarts, image, **badge `OOMKilled`** (chữ + icon, không chỉ màu — D3), **requests/limits** thô (`—` khi không đặt, không bao giờ `0` — §7 `metrics-unavailable`/UXR-30), ports, env (Secret chỉ `secret <name>/<key>`), envFrom; conditions; labels; annotations (`last-applied-configuration` chỉ ghi kích thước). **Events + volumes/probes = CS-08b.** Trạng thái §7: skeleton · `error:*` (reason + hint, Retry) · `stale`.
5. **§9 áp dụng:** mọi chuỗi qua sanitize (Rust + UI), text-only; giá trị Secret không bao giờ tới UI (ipc-contract §16.4).

## 17. Cập nhật CS-17 — pod resource usage (Claude planner, 2026-11-12)

Chốt theo `openspec/changes/cs-17-pod-metrics/design.md` (đánh số §16 để không đụng §15 của CS-08a). Bước A (lib thuần + adapter) làm ngay; Bước B (inspector + cột bảng) sau khi CS-08a merge:

1. **Inspector (Bước B):** section "Usage" ngay sau summary của `InspectorView` (trước card container; nạp **sau** describe như Events) — 2 bảng CPU / **Memory (working set)**, cột `Container · Usage · Request · Limit · % req · % lim`, sidecar native gắn nhãn `(sidecar)`, dòng **Pod total**; nhãn nguồn/thời điểm `metrics-server · 30s window · 12s ago` (tuổi mẫu tăng theo thời gian thực); requests/limits trong bảng này lấy từ `PodUsage` (cùng snapshot); khối requests/limits thô của CS-08a (nhãn `source: kube API`) giữ nguyên. Refresh dùng chung nút của inspector (1 in-flight + gộp); **không tự refresh** (mỗi lần tải còn `GET pod`).
2. **Bảng pods (§5.3, Bước B):** cột `CPU (metrics-server)` / `MEM (metrics-server)` sau `Restarts` — hiện khi list usage của scope **từng** `available` (sau đó giữ, ô `—` + lý do nếu lần sau lỗi); chưa từng available (không có metrics-server / không quyền) ⇒ **ẩn cột** + 1 notice `role="status"` `<lý do> — <hint>` có nút Dismiss theo scope; list bị cắt ⇒ ghi chú. Ô text-only, tooltip = usage · nguồn · cửa sổ · tuổi mẫu (request/limit trong tooltip = follow-up, Q3 của CS-17). **Ẩn/hiện cột do người dùng chọn = CS-06b-2; sort theo usage: ngoài phạm vi** (sort CS-06b-1 = JSONPath `kubectl get` trên field `PodRow` — design.md CS-17 S1/S3).
3. **§7 `metrics-unavailable`:** `—` + nhãn lý do cố định (`metrics-server not available`, `no permission for metrics.k8s.io`, `pod too new — first sample pending`, `pod not running`, `no sample for this pod`, `sample too old`, `metrics request timed out`, `metrics response too large`, `invalid metrics response`, `metrics request failed`; variant lạ → `metrics unavailable`) + hint hành động từ Rust. Tín hiệu kube API (requests/limits/QoS/OOM — CS-08a) luôn hiện kể cả khi không có metrics.
4. **Freshness:** refresh request/response qua `RefreshGate` — **bảng pods**: tự động ≥ 15 s chỉ khi bảng đang hiển thị (tab pods live là tab active) và document visible, thủ công ≥ 1 s qua `r`/Refresh (đang bay ⇒ bỏ), không chồng request, dispose khi unmount/đổi cluster-namespace-selector/disconnect; **inspector**: chỉ khi mở + Refresh. Không stream, không task Rust.

## 18. Cập nhật CS-13a-1 — discovery + bảng generic (Claude planner, 2026-11-12)

Theo `openspec/changes/cs-13a-discovery-generic-table/design.md`. CS-13a tách 2 lát: **13a-1** (change này: discovery + Table API ở Rust, lib UI thuần `lib/discovery/{kinds,table}.ts`, adapter) và **13a-2** (view `ResourceTable` cho activity `resources`, nối App, lối vào tạm trước CS-16). Lệch có chủ đích so với §5.1 (UXR-28), chờ architect chốt (design.md Q1–Q3):

1. **Không fallback discovery cũ** — cluster không có aggregated discovery (< 1.30) nhận lỗi "aggregated discovery unsupported" + hint.
2. **Không watch `customresourcedefinitions` / refresh nền** — cache 300 s theo connection + refresh thủ công + tự refresh 1 lần khi mở kind không còn trong cache.
3. **Bảng generic là snapshot + phân trang** (500/trang, tự trang tới 2 000 — UXR-10 — rồi "Load more"), không live; freshness "updated Xs ago" + `r` (UXR-19) ở 13a-2.
4. Thứ tự kết quả tìm kind (dùng chung cho CS-16): khớp đúng (kind/plural/singular/short name/`plural.group`) → prefix → group → substring; hoà thì built-in trước, rồi theo kind, rồi group; kind trùng tên hiện `Kind (group)` (UXR-27 #6). Ngân sách < 50 ms/truy vấn trên 3 000 kind (test).

## 19. Cập nhật CS-08b-1 — Inspector pod: mục Events (Claude planner, 2026-11-13)

> Đánh số: §17 = CS-17, §18 dành cho CS-13a-1 (đang chờ đánh số lại) — mục này lấy §19; đánh lại khi rebase nếu thứ tự merge khác.

Chốt theo `openspec/changes/cs-08b-inspector-events/design.md` (không đổi enum kind, không đổi `shellStore`, **không sửa `App.tsx`**):

1. **Mục Events** nằm **trong** activity `inspector` của pod (§5.2 "Describe + Events"), dưới nội dung describe; chỉ tải **sau** khi snapshot describe hiện lần đầu (describe lỗi / target lạ ⇒ không gọi events). `Refresh` của inspector tải lại **cả** describe và events; nhãn "Fetched … · source: kube API" (DECISIONS #30) áp dụng chung.
2. **Dòng event** (mới nhất trước): loại (`Warning` = icon `⚠` + chữ + tone warn — không chỉ màu, D3), reason, tuổi kiểu kubectl (`2m (x12 over 1h)`), `from <source>`, message — tất cả text-only qua sanitize (§9).
3. **Trạng thái §7 riêng cho mục:** loading (chỉ lần đầu; reload giữ danh sách cũ) · `error:*` (reason — hint, nút Retry **riêng** chỉ tải lại events; describe vẫn hiện) · rỗng ("No events found — Kubernetes keeps events for about 1 hour by default.") · cắt ("Showing N events — more exist; the list may be incomplete.").
4. **Không live** (snapshot); live events khi có `resource_watch {gvr}` (CS-13a). Volumes/mounts/probes/tolerations/nodeSelector/copy-name = **CS-08b-2**.

## 20. Cập nhật CS-16a — command registry, palette, `:` jump, switcher, `?` (Claude planner, 2026-11-13)

Chốt theo `openspec/changes/cs-16a-palette-registry/design.md` (CS-16 tách **16a** = change này, **16b** = go-to object / dán đường dẫn / breadcrumb / recent-ghim — `openspec/changes/cs-16b-resource-goto/proposal.md`):

1. **Registry (§6.1) — ID ổn định từ đây:** 18 lệnh P1 `workbench.{showPalette, quickOpen, switchContext, switchNamespace, showKeybindings, navigateBack, navigateForward, togglePanel, toggleAuxBar, closeAllTabs, refresh}`, `view.{showWorkloads, showResource}`, `resource.{openInspector, describe, logs}`, `table.{filter, filter.clear}`. Descriptor = JSON thuần (`id, title, category, when, mutating, agentAllowed, args` = JSON-Schema subset, `cliEquivalent`); **`risk` của §6.1 thay bằng `mutating: boolean` ở P1** (CS-12 giữ `mutating`, **không** thêm `risk` — xem openspec/changes/cs-12-mutations/proposal.md). Dispatch đồng bộ: source (`keyboard | palette | menu | agent`) → id → `agent && !agentAllowed ⇒ agentForbidden` → args → `when` → `mutating && agent ⇒ approvalRequired` → handler; mọi lần dispatch ghi 1 dòng audit (ring 200, trong bộ nhớ, không log). **Không lệnh nào nhận `clusterId`** — luôn tác động lên cluster của window; đổi cluster = `workbench.switchContext` = luồng connect thường (DECISIONS #29), **chỉ user được gọi** — agent gắn 1 window và dùng context của window đó (`agentAllowed: false`, DECISIONS #34). Đây là bề mặt CS-20 dùng cho app-control tools (DECISIONS #33).
2. **when (§6.2):** thêm context key `focusedActivityKind` (activity của zone đang focus) và `isMac`; `paletteOpen` = palette **hoặc** cheat-sheet đang mở; `inputFocus` gồm `<select>`. Ngữ cảnh chụp **lúc keydown**, trước khi overlay lấy focus.
3. **Phím (§6.3) — giá trị chốt P1:** `Ctrl/Cmd+Shift+P` palette (`>`), `Ctrl/Cmd+P` quick open (tìm **loại** resource — object hits = 16b), `Ctrl/Cmd+Shift+K` = palette `:ctx `, `Ctrl/Cmd+Shift+N` = palette `:ns `, `?` cheat-sheet, `Alt+←/→`, `Ctrl/Cmd+J`, `Ctrl/Cmd+Shift+Y` (di trú từ listener CS-18a, giữ ngoại lệ macOS Option+Arrow trong ô nhập). `Ctrl+K` **không gán** (§13.11). Phím view-local (`/`, `Esc`, `r`, `Enter`, `d`, `l`, phím logs) vẫn do view xử lý nhưng được đăng ký để palette/cheat-sheet liệt kê. Chord `g *`, `nextTab/prevTab`, `toggleSidebar`, `settings.open`, phím `:` toàn cục (= `openCliBar`, P2) **chưa gán** ở 16a. Binding khớp ⇒ luôn `preventDefault` (`Ctrl+P` không mở hộp in, `Alt+←` không reload WebView2).
4. **Palette (§5.1):** `>` lệnh (fuzzy, hiện phím), `:` jump (`:po`/`:pod`/`:pods` mở Pods không chờ discovery; `:<kind>` qua `resolveResource`/`searchKinds` của CS-13a-1 ⇒ activity `resources`, `target = gvrKey`; `:ctx [name]`; `:ns [name|*]`; `:po nginx` = lỗi "not supported yet" tới 16b), không prefix = tìm loại resource. Modal (`role=dialog`, combobox + listbox), Esc trả focus, text-only.
5. **Switcher namespace (UXR-3):** danh sách = 1 trang `v1/namespaces` (ipc-contract §21) + `All namespaces`; chọn ⇒ mở/dedupe **tab Pods mới** pin ns đó (không đổi ns của tab đang mở — activity pin §3; `Alt+←` quay lại); không có quyền list ⇒ hiện lý do + vẫn gõ tay được tên ns hợp lệ. `*` đi qua gate UXR-10 như mọi watch.
6. **Cheat-sheet `?` (UXR-22):** mục `Global` (binding global đang hiệu lực), `Table` (khi grid pods có focus), `Logs view` (khi tab logs đang focus), `Coming from k9s` (luôn: `Ctrl+K` không kill pod, `Ctrl+D` không delete, dùng `:` trong palette).

## 21. Cập nhật CS-13a-2 — bảng generic cho activity `resources` (Claude planner, 2026-11-13)

Chốt theo `openspec/changes/cs-13a-2-generic-table/design.md` (Zone C, không IPC mới). Thân tab `resources` (`target = gvrKey`, mở bởi `:<kind>` / `Ctrl+P` của §20) = **ResourceTable**:

1. **Cột từ server** (Table API — printer columns, gồm `additionalPrinterColumns` của CRD): mặc định chỉ cột `priority 0`; nút `Wide` (hoặc `-o wide` trong filter) hiện mọi cột. Cột `Namespace` đứng **đầu** chỉ khi kind namespaced liệt kê all namespaces; kind cluster-scoped không bao giờ có. Chip scope: `namespace: <ns>` / `all namespaces` / `cluster-scoped`.
2. **Phân trang (§5.3 + UXR-10):** 500 hàng/trang, ≤ 1 request in-flight, tự theo `continue` tới **2 000** hàng rồi dừng với "Showing N rows — about M more" + **Load more = đúng 1 trang/lần**; trần UI 50 000 (`truncated`). Virtualized như bảng pods. Trang muộn của lần tải cũ (sau Refresh/đổi filter) bị bỏ (generation token).
3. **Filter `/`** cùng grammar với pods (§5.3): `-n`/`-A`/`-l`/`--field-selector` đẩy xuống server; text/regex/cột lọc local trên tên, namespace và ô đang hiện. Cột generic: `name`/`namespace` = định danh, `age` = `creationTimestamp` (`> < >= <=`), cột khác = cột Table cùng tên, chỉ so chuỗi (`:` `=` `!=`; `ready:n/n`). **Lệch §5.3 (CRD field selector):** field không đánh giá local được (ô Table không mang field) ⇒ với group không built-in chỉ nhận `metadata.name`/`metadata.namespace`, còn lại báo lỗi, không gửi request. `--sort-by` chỉ `.metadata.name|namespace|creationTimestamp`. Không "Copy as kubectl" ở bảng generic (chỉ pods).
4. **Ma trận §7:** skeleton; rỗng "No <resource> in namespace <ns>"; "No rows match the filter"; `forbidden` "Forbidden — cannot list <resource>" + hint + Retry; "Resource type <gvr> not found" + **Refresh resource list** (discovery `refresh=true` 1 lần rồi tải lại); 410 trang sau ⇒ giữ hàng + Reload; cắt hàng/cột có thông báo; freshness "updated Xs ago" + Refresh / `r` (snapshot, không live — CS-13a-1 Q3). Tab pin cluster khác ⇒ `stale` (§3), không gọi IPC.
5. **Phím (view-local, §6.3):** `/` focus filter, `r` refresh, `Esc` trên lưới xoá filter, mũi tên/PgUp/PgDn/Home/End chọn hàng. **Hàng generic chưa có action** (không có IPC describe/YAML generic) ⇒ `Enter`/`d`/`l`/`s`/`y`/`Shift+F` hiện "… is not available yet". Lưới generic chưa bật `tableFocus` (cheat-sheet chỉ mục Global từ lưới này) — follow-up.

## 22. Cập nhật CS-16b — go-to object, đường dẫn dán, breadcrumb, recent/ghim (Claude planner, 2026-11-13)

Chốt theo `openspec/changes/cs-16b-resource-goto/design.md` (Zone C, không IPC mới, không lệnh registry mới):

1. **Go-to object (§5.1 UXR-26/27):** Ctrl+P không prefix = loại resource (≤ 5 hit, giữ thứ tự CS-16a) **rồi** object hit `name` · `Kind · namespace · status`; `<kind> <name>`, `:<kind> <name>`, `:<kind> -n <ns>`, `-n`/`-A` thu hẹp. `Enter`: pod → inspector; kind khác → bảng `resources` của ns object, **dòng được chọn + focus** (`view.showResource {select}`; chưa có trong hàng đã tải ⇒ "<name> is not in the loaded rows", Load more/Refresh tự chọn khi tới). Grammar dùng chung `parseGoto` cho Ctrl+P và `:` (một parser — §5.1). **Supersede CS-16a §20.4:** `:po nginx` không còn là lỗi.
2. **Index object (giới hạn kỹ thuật §5.1 — giá trị chốt):** pods từ cache watch (tab Pods live phủ scope); kind khác = 1 trang Table 200 hàng/kind/scope (không theo `continue`), chỉ khi palette mở; 9 kind phổ biến (lọc theo discovery) × 200 = 1 800 ≤ ngưỡng UXR-10; ≤ 3 request song song, ≤ 1/kind, ≤ 18 list/lần mở palette, debounce 150 ms, đổi tên không request; list bị cắt ⇒ dòng "Some lists are cut at 200 rows — narrow with -n or a kind". **Secret** chỉ khi gõ rõ kind, entry chỉ tên + ns (ô Table không bao giờ được đọc).
3. **Đường dẫn dán:** `kind/name` (`pod/x -n web`, `deployment.apps/api`) và `ctx/…/ns/kind/name` (đọc từ phải — tên context có thể chứa `/`) mở thẳng, không list. Context khác window ⇒ chỉ item user "Switch to context X" (không xâu chuỗi mở object — DECISIONS #34). `ns/kind/name` (3 đoạn) không hỗ trợ (trùng dạng gvr key). Cờ khác `-n`/`-A` (gồm `--context`/`--kubeconfig`/`--cluster`) bị từ chối.
4. **Breadcrumb titlebar (§2.2):** `cluster ▸ ns ▸ kind ▸ name` của **tab active zone main**; mỗi cấp là nút (bàn phím được) dispatch lệnh có sẵn với source `menu`: cluster = `switchContext {}` (mở picker `:ctx`); ns = `switchNamespace {}` (Pods) hoặc `showPalette {":ns ", gvr}` (kind khác — **ns chọn mở lại cùng kind**); kind = `showPalette {"", namespace}` (giữ ns); name (pod) = `showPalette {":pods -n <ns> "}`. Đổi cluster không giữ ns/kind (Q2).
5. **Recent + ghim:** khi palette rỗng: ghim (`pinned · …`) rồi gần đây — chỉ của cluster window hiện tại, chỉ mục chạy từ palette thành công (object/kind/ns/Pods); `Ctrl/Cmd+Enter` ghim/bỏ ghim (palette giữ mở). Chỉ trong phiên — persist + "nhớ vị trí theo cluster" + sắp theo tần suất = **CS-07**.
6. **Registry (§6.1) — arg additive, ID không đổi:** `view.showResource {gvr, namespace?, select?}`, `workbench.showPalette {text?, namespace?, gvr?}`; không arg cluster/context; `switchContext` vẫn `agentAllowed: false`.

## 23. Cập nhật CS-08b-2 — Inspector pod: Pod spec (volumes/mounts/probes/scheduling) + copy-name (Claude planner, 2026-11-13)

Chốt theo `openspec/changes/cs-08b-2-pod-spec/design.md` (không đổi enum kind, không đổi `shellStore`, **không sửa `App.tsx`**):

1. **Mục "Pod spec"** nằm **trong** activity `inspector` của pod (§5.2), tải **sau** khi snapshot describe hiện lần đầu (song song với Usage/Events; mỗi mục ≤ 1 request in-flight, Refresh khi đang chờ gộp thành 1 lần tải sau — CS-H1 §5; an toàn StrictMode — CS-H1c L3). `Refresh` của inspector tải lại cả mục này. Vị trí trong inspector do ui-ux chốt.
2. **Nội dung (text-only, từ vựng kubectl describe):** Volumes `tên: loại + tên tham chiếu` (projected: `service account token (expires Ns), configmap …, downward API` — **không** audience/giá trị); **hostPath = ⚠ + chữ + tone warn** (D3 — không chỉ màu); theo container (chỉ khi có mount/probe; `(init)`/`(ephemeral)`): mounts `path from volume (ro|rw[, subPath …])`, `Liveness:/Readiness:/Startup: http-get http://:8080/healthz (headers: tên) delay=…s timeout=…s period=…s #success=… #failure=…` / `exec (sh)` (không bao giờ argv) / `tcp-socket :5432` / `grpc :9090`; Tolerations `key=value:Effect op=Exists for 300s`; Node-Selectors `key=value`; `Affinity: node affinity: 1 required, 0 preferred · …` (chỉ đếm).
3. **Trạng thái §7 riêng cho mục:** loading ("Loading pod spec…", chỉ lần đầu; reload giữ nội dung cũ) · `error:*` (reason — hint, Retry **riêng**; describe vẫn hiện) · rỗng ("No volumes, probes or scheduling constraints.") · cắt ("Pod spec truncated — some entries were cut to fit the inspector bounds.").
4. **Copy name (UXR-16):** nút `Copy name` ở header inspector → clipboard qua web API (`copyText`, không capability) với **tên lấy từ target của activity** (không từ chuỗi cluster); báo `Copied` / `Copy failed`. "Copy as kubectl" trong inspector **hoãn** sang CS-16 (`cliEquivalent`) / CS-20.

## 24. Cập nhật CS-06b-2a — tập con namespace (UXR-12) + `-L` / `--show-labels` (Claude planner, 2026-11-13)

Chốt theo `openspec/changes/cs-06b-2a-ns-subset-labels/design.md` (phần còn lại của CS-06b-2 → `cs-06b-2b-columns-views/proposal.md`):

1. **UXR-12 (ruling kiến trúc, bắt buộc):** tập con namespace = **N watch pods hiện có, mỗi namespace 1 watch**, gộp ở UI — **không bao giờ** `-A` + lọc local (user RBAC theo namespace không list được toàn cluster). Lối vào CLI-first: `-n a,b,c` (cả trong lệnh dán), **≤ 6** namespace khác nhau (cap per-cluster 8 giữ nguyên — chừa chỗ cho window khác); picker multi-select ở titlebar = CS-06b-2b. Thay cho dự kiến §5.1 "thêm command/tham số additive" — **không IPC mới** cho subset.
2. **Hành vi:** đóng mọi watch cũ **trước** khi mở watch mới (tuần tự, theo thứ tự nhập; đổi filter giữa chừng → đóng hết watch đã mở dở); bảng gộp (dedupe theo `uid`), cột `Namespace`, scope `Pods · namespaces: a, b, c`. **Lỗi từng namespace cô lập** (403, cap, …): namespace đó rời bảng, các namespace khác vẫn live, notice `ns-failures` (`role="status"`) ghi `<ns>: <hint đã làm sạch>`; chỉ khi **mọi** namespace lỗi thì view lỗi như 1 watch. **UXR-10 trên tập gộp:** > 2000 hàng gộp → cảnh báo, đóng mọi watch; "Load anyway" mở lại mọi namespace (`allowLarge`), trần gộp 50 000.
3. **`-L k1,k2` / `--label-columns` / `--show-labels`** (gõ hoặc dán): chip `local`; bật/tắt ⇒ resubscribe 1 lần (yêu cầu label), đổi key ⇒ không. Cột: mỗi key 1 cột sau `Age` (header = key), `--show-labels` → cột `Labels` (`k=v,…`, `<none>`, `…` khi bị cắt), `—` khi chưa có label; text-only. Giá trị của key trông như bí mật hiện `***REDACTED***` (giống inspector). Route chưa mang `-L`/`--show-labels` (CS-06b-2b); subset mã hoá `ns=a,b,c`.
4. **Copy as kubectl** từ chối subset (kubectl không có dạng này — không bao giờ in `-A`); `-L`/`--show-labels` được in sau `-o wide`.

## 25. Cập nhật CS-06b-2b — follow-up bảo mật 2a, sort header/giảm dần, route → history/deep link (Claude planner, 2026-11-13)

Chốt theo `openspec/changes/cs-06b-2b-columns-views/design.md` (Zone C thuần, không IPC/dependency mới). Phần còn lại của dòng CS-06b-2 (UXR-11 cột, autocomplete, view có tên, picker ns multi-select) → `cs-06b-2c-columns-autocomplete/proposal.md`.

1. **Trần tập con (follow-up MEDIUM của 2a):** trần gộp 50 000 tính **cả hàng đang staging** (bộ nhớ thật); ngưỡng UXR-10 2000 tính **snapshot dự kiến** (staging khi đang resync, không đếm trùng hàng stale khi resubscribe). Khi tập gộp `tooLarge`, mọi namespace bị thu về **placeholder chỉ còn số đếm** ngay trong reducer (không giữ hàng; batch đến muộn của watch đã đóng bị bỏ; số trên cảnh báo đứng yên). Không có `max_rows` theo namespace phía Rust (không IPC mới).
2. **Đóng watch (follow-up LOW của 2a):** mọi lần đóng ngoài một lượt (đóng tab live, cảnh báo tooLarge, unmount) được theo dõi; lượt mở mới **chờ chúng xong** rồi mới xin watch nào — không bao giờ chạm cap 8/cluster vì watch chưa đóng.
3. **Sort (§5.3):** click header `Name`/`Namespace`/`Restarts`/`Node`/`IP`/`Age` → tăng → giảm → bỏ (`aria-sort`, mũi tên chỉ bằng CSS); `Status`/`Ready`/cột label/usage không sort. Giảm dần có dạng text **`--sort-by=-<path>`** (riêng k8x — kubectl không có; "Copy as kubectl" từ chối, như subset). Click header ghi lại filter thành **text chuẩn** (thứ tự grammar, bỏ cờ dán bị ignore) — sort local, không resubscribe.
4. **Route (§5.1, §13 #12):** param `?ns=&l=&fs=&sort=&o=&L=&sl=&q=` — `L` = `-L` (key nối `,`), `sl=1` = `--show-labels` (giá trị khác → lỗi), `sort=-<path>` = giảm dần; `q` không được chứa cờ label.
5. **History:** mỗi tab Pods nhớ filter của nó dưới dạng **route** (`toRouteQuery`, không bao giờ text thô — giá trị `--token=…` dán vào không bao giờ được lưu); tab live lại (Alt+←/→, focus, resume) ⇒ filter được áp lại (giải mã như input untrusted, luôn `allowLarge: false`). Tab chưa từng có filter vẫn bắt đầu rỗng (CS-18a Q4 còn hiệu lực cho tab đó); Reconnect cũng áp lại route đã lưu thay vì reset (Esc để xoá). Đổi filter trong cùng tab **không** tạo mục history.
6. **Deep link nội bộ (§6.1):** `view.showWorkloads {namespace?, route?}` — `route` ≤ 8192, không ký tự điều khiển, giải mã đủ mọi cap **trước** khi mở tab; route sai ⇒ lỗi, không đổi gì. Mở/dùng lại tab Pods (`namespace` ghim tab; `ns` trong route chỉ là scope của filter), tab đang live ⇒ áp lại tại chỗ. Không `allowLarge`, không connect, không đổi cluster (DECISIONS #34). Đăng ký scheme ngoài `k8x://` = việc Zone A (Claude) sau.

## 26. Cập nhật CS-UI-Q1 — lỗ hổng chất lượng UI + icon SVG (Claude planner, 2026-11-14)

Chốt theo `openspec/changes/cs-ui-q1-quality-gaps/design.md` (Zone C thuần, không IPC/dependency; DECISIONS #36; `ui-quality.md` §4–§5).

1. **Chọn/copy:** bỏ `user-select: none` khỏi `body`; chỉ chrome (`button`, `[role="tab"]`, `nav`, `th`, …) không chọn được — rule trong `@layer base` để utility `select-text`/`select-none` vẫn thắng. `header` không phải chrome (header Inspector chứa tên pod). Giá trị bị che vẫn che (che ở text render, §9.4).
2. **Reduced motion:** `animation: none` (skeleton đứng yên), `transition-property` chỉ còn màu/opacity/box-shadow, `scroll-behavior: auto`; bỏ kiểu ép mọi duration `0.01ms`.
3. **Theme (§8):** `data-theme` trên `<html>`, mặc định `auto`; palette light đủ mọi token; dark `--color-faint` nâng lên ≥ 4.5:1 (trước đó 3.19:1 trên `bg`, 2.71:1 trên `panel2` mà vẫn mang nội dung thật — Age/Node, timestamp log, số đếm). `border`/`border2` là đường phân cách trang trí, ngoài bộ kiểm 3:1. **Follow-up Zone A (Claude):** window `"theme": "Dark"` trong `tauri.conf.json` nhiều khả năng ghim `prefers-color-scheme` của WebView về dark ⇒ trong app desktop `auto` ra dark tới khi CS-07 điều khiển window theme theo setting.
4. **Bề mặt mặc định:** `::selection`, `caret-color`, `:focus-visible` outline (accent, ≥ 3:1), `scrollbar-color` + `::-webkit-scrollbar-thumb` (WebKit macOS/Linux) từ token; `table { font-variant-numeric: tabular-nums }`.
5. **Icon (§9.4, `ui-quality.md` §4):** component `<Icon name=…>` (13 icon SVG viết bằng JSX trong `ui/src/components/icons/Icon.tsx`, `aria-hidden`, `focusable=false`, `1em`, `currentColor`) thay mọi glyph-icon (⚠ ✕ ● ◌ ◆ ⟳ ⬤ ⓘ ✓ ▸ ⋯ × và ↑/↓ dạng nút). ✦/🔒 chưa render ⇒ thêm icon khi CS-10/bề mặt AI render chúng. Ký tự typography (`·` `—` `…` `→`) và tên phím `←→↑↓` trong `<kbd>` giữ nguyên.
6. **Ngoài phạm vi:** type-scale token + căn phải cột số → `cs-ui-q2`; persist/chọn theme → CS-07.

## 27. Cập nhật CS-10a — terminal local ở bottom panel (Claude planner, 2026-11-14)

Chốt theo `openspec/changes/cs-10a-local-shell/design.md` §4.1/§4.2 (DECISIONS #35 — pin **best-effort**, không bao giờ gọi là "cô lập"):

1. **Command mới:** `workbench.toggleTerminal` (`Toggle Terminal`, when `clusterConnected`, **`agentAllowed: false`** — agent không bao giờ có shell; không args) và `workbench.focusMain` (`Focus Main Area`). Keybinding mới: `mod+shift+m` → `workbench.focusMain` khi `terminalFocus`. `toggleTerminal` **chưa có phím mặc định** ở 10a (chord `` g ` `` cần engine sequence) — mở qua palette và nút `+ Terminal` của bottom zone.
2. **`terminalFocus`** (§6.2) giờ có thật: target nằm trong `.terminal-view`. Khi true, App ép `inputFocus = tableFocus = false`; các phím `!terminalFocus` (`mod+p`, `mod+shift+k`, `mod+shift+n`, `?`) và phím chữ của bảng đi thẳng vào shell; `mod+shift+p`, `mod+j`, `mod+shift+y` vẫn chạy.
3. **Activity `terminal`** (kind đã có, session kind ⇒ không stale): ghim context + namespace của window lúc mở (`*` ⇒ namespace của context). Tab đầu `Terminal`; `+ Terminal` mở thêm `Terminal · 2`, `· 3`… Đóng tab có shell đang chạy ⇒ confirm `Stop and close` (§13.3 fallback). **Đổi tab, mở tab Logs, ẩn panel (`mod+j`) không dừng shell**: mọi `TerminalView` của zone luôn mounted (tab không active thì `hidden`), zone có terminal khi ẩn vẫn ở DOM với `hidden`. Chuyển tab sang zone khác ⇒ shell khởi động lại (10a; sessions panel/detach để sau).
4. **TerminalView:** banner pin (`Pin lost` / `Context changed in terminal` / `Pin not applied`, icon + chữ), banner thoát `Shell exited (code N)` + `Reopen`, và **luôn có** `About terminal pinning` (best-effort; lệnh `kubectl config` vẫn sửa file kubeconfig của user; kubectl đã kiểm, helm/k9s dự kiến chạy, client khác chưa kiểm, kubectx fail-closed; credential gõ bằng `set-credentials` nằm trong overlay tới hết session). Output chỉ render trong xterm (escape giữ nguyên), banner là text React. Theme xterm từ token CSS, không WebGL.

> **Ghi chú CS-07 (spec owner, 2026-11-15):** key `workbench.theme` đã chốt (§13 #7); Settings là **overlay** trong L1
> (D10), không phải activity; command id là `workbench.openSettings` (`mod+,`), thay tên `settings.open` ở §6.3;
> `layout.json` tách khỏi CS-07 (follow-up). Hợp đồng IPC: `ipc-contract.md` §31.
