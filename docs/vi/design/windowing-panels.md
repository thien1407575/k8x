# Design: Windowing & Panels — tab dock/detach + cửa sổ riêng per cluster

> **Trạng thái:** Draft v0.2 (review: session lifecycle, single-writer, keybinding passthrough, fleet window, Channel streaming, Wayland) · **Ngày:** 2026-11-09 · **Yêu cầu bởi:** maintainer — (1) terminal đẩy được sang sidebar, (2) mở tab riêng cho logs/manifest/terminal, (3) mở cửa sổ riêng cho từng cluster xem song song
> **Liên quan:** [PLAN.md](../PLAN.md) ADR-001 · ADR-007 · **ADR-010** · [ARCHITECTURE.md](../ARCHITECTURE.md) §3/§6 · [PRINCIPLES.md](../PRINCIPLES.md) D8/D10 · [`DECISIONS.md`](../DECISIONS.md) (mục E — Multi-window 🔁) · Demo: [`k8x-ui-demo.html`](./k8x-ui-demo.html) màn **Windows & Panels**
> **Ghi chú:** yêu cầu này **thay đổi quyết định cũ** "Multi-window: Không — 1 window + tab" (2026-11-09 sáng) → đã cập nhật DECISIONS.md.

---

## 1. Yêu cầu

| # | Yêu cầu |
|---|---|
| W1 | **Mọi activity là tab độc lập:** logs, manifest/YAML, terminal, diff, topology, inspector, AI chat — mở nhiều tab song song, pin/khôi phục được (D8) |
| W2 | **Dock linh hoạt:** kéo/đẩy tab giữa các vùng — main area, bottom panel, **right sidebar (auxiliary bar)**, left sidebar. Use case chính: *đẩy terminal sang sidebar phải* để vừa xem bảng resource vừa gõ lệnh |
| W3 | **Detach:** pop-out tab thành **cửa sổ nổi độc lập** (floating window), kéo về lại được (re-dock) |
| W4 | **Window per cluster:** mở cửa sổ riêng cho từng cluster, **xem song song** (vd: prod cửa sổ trái, staging cửa sổ phải); mọi cửa sổ chia sẻ **một Rust core/process** |
| W5 | **Session sống trong Rust, không trong window:** đóng cửa sổ/tab **không giết** exec session, log stream, port-forward, agent session — window khác (hoặc mở lại) **re-attach** được (mô hình tmux) |
| W6 | An toàn không đổi: **mọi window luôn hiện cluster banner** (D4), accent đỏ cho prod; window không phải cách "lách" policy |
| W7 | **Không có session "mồ côi" vô hình:** mọi session đang sống (exec, log, port-forward, agent) luôn nhìn thấy và dừng được từ panel **Sessions**; có idle timeout; agent không tự chạy tiếp khi không còn window nào để duyệt approval (§4.4) |

---

## 2. Mô hình khái niệm

```mermaid
flowchart TB
  subgraph CORE["Rust core — 1 process (không đổi)"]
    WM[WindowManager<br/>registry window, routing event, cluster binding]
    SM[SessionManager<br/>PTY/exec · LogStream · PortForward · AgentSession<br/>(sống độc lập với window — W5)]
    WS[Watchers/Cache per cluster]
  end
  subgraph W1x["Window A — prod-eu-west"]
    L1[Left sidebar] --- M1[Main: tabs Workloads/Topology] --- R1[Right sidebar: 🖥 Terminal docked]
    M1 --- B1[Bottom: Logs tab]
  end
  subgraph W2x["Window B — staging-eu"]
    M2[Main: Manifest YAML + Diff tabs] --- R2[Right: AI chat]
  end
  subgraph FW["Floating window"]
    F1["tab 'logs payments' detach (W3)"]
  end
  W1x <-->|"IPC + windowId"| WM
  W2x <--> WM
  FW <--> WM
  WM --> SM & WS
```

- **Activity** = đơn vị tab (id, kind, target, zone, windowId). Kind: `logs | yaml | diff | terminal | topology | inspector | ai | settings | overview`.
- **Zone** trong 1 window: `main | bottom | right | left` — mỗi zone là một tab-strip; kéo thả giữa các zone (W2).
- **Window** = `WebviewWindow` của Tauri, có `windowId` (chỉ sống trong phiên chạy), layout riêng. Hai loại:
  - **Cluster window** — bind **1 cluster context** (W4). Đổi cluster trong window = thao tác **nguyên tử** trong `WindowManager`: huỷ subscription cũ → đổi binding + accent/banner → subscribe mới; UI không được render dữ liệu cluster mới dưới banner cluster cũ (và ngược lại) — có contract test.
  - **Fleet window** — **không bind cluster**, dùng cho view đa cluster (overview, so sánh, tìm kiếm chéo). Banner "Multi-cluster", **chỉ đọc**: mọi intent ghi phải mở/chuyển sang cluster window tương ứng trước.
- **Session** (Rust): PTY/exec, log stream, port-forward, agent conversation — attach/detach theo `sessionId`, không theo window (W5). Một session có thể hiển thị đồng thời ở 2 window (shared view, cùng byte stream) với quy tắc:
  - **Single writer:** chỉ **1 view giữ quyền nhập** (mặc định view mở session); view khác **read-only**, hiện badge "Viewing — input ở window X" và lệnh **Take control** (ghi audit). Tránh gõ nhầm vào exec prod từ một floating window bị quên.
  - **Kích thước PTY** theo **view đang giữ quyền nhập**; view read-only hiển thị theo kích thước đó (scroll/letterbox), không gửi resize.

## 3. Cơ chế Tauri 2

| Vấn đề | Giải pháp |
|---|---|
| Nhiều window, 1 bundle | Mỗi `WebviewWindow` load `index.html?win=<windowId>`; state UI khởi động từ `layout.json` của window đó (fetch qua IPC `window.layout.get`) |
| Routing event | **Event** (`emit_to` theo label window) chỉ cho dữ liệu nhỏ/thưa: `k8x://watch.batch` → **chỉ window đang bind cluster đó**; `k8x://window.*` → broadcast đồng bộ state. **Luồng lớn (terminal bytes, log lines) dùng `tauri::ipc::Channel`** — mỗi view attach session nhận một Channel riêng (throughput tốt hơn event system, tự đóng khi view đóng), không đi qua `term.chunk` event |
| Tạo window | Command `window.open{cluster?, layout?}` (đăng ký command ID — C2, gõ được từ CLI bar `: open-window prod-eu-west` và palette) |
| Đóng window | Không tắt core; session vẫn chạy (W5); layout persist; tray icon hiện "2 windows · 3 sessions live" |
| Trong 1 window: nhiều webview? | **v1: KHÔNG** — panes là DOM trong 1 webview/window (rẻ bộ nhớ). Multi-webview (Tauri 2 có) chỉ cân nhắc sau nếu terminal/AI panel có vấn đề perf |
| Bộ nhớ | Mỗi webview window ≈ 100–150MB → setting `windows.maxParallel` (default 4, **chỉ cảnh báo** khi vượt, không chặn); window dùng chung watcher/cache của cluster (2 window cùng cluster = 1 bộ watcher). **Chỉ tiêu RAM tách theo window** (sửa PLAN §11.1): 1 window idle < 300MB; **mỗi window thêm < 150MB**; đo riêng trên Linux/WebKitGTK |
| Vị trí window (Linux Wayland) | Wayland **không cho app tự đặt vị trí** window → restore chỉ khôi phục danh sách window + kích thước + layout, **không khôi phục vị trí**. Hạn chế chấp nhận, ghi trong docs user; X11/Windows/macOS khôi phục đủ |

## 4. UX chi tiết

### 4.1 Tab & dock (W1/W2)
- Tab context-menu: **Move to ▸** (Main / Bottom / **Right sidebar** / Left) · **Pop out** (W3) · **Pin 📌** · **Split right** (main area, P2+) · **Close** (session vẫn sống nếu là terminal/logs — có lệnh riêng "Stop session").
- **Drag & drop trong window:** kéo tab giữa các zone, có drop indicator; thả terminal vào right sidebar = use case chuẩn.
- Right sidebar mặc định chứa: Inspector · AI chat · **Terminal** (sau khi user đẩy sang) — nhớ vị trí theo layout.json.
- Mỗi zone có toggle ẩn/hiện (`Ctrl+B` left, `Ctrl+J` bottom, `Ctrl+Alt+B` right — bind lại được trong keybindings.json).
- **Keybinding passthrough khi terminal focus:** `Ctrl+B` (readline lùi con trỏ, prefix tmux), `Ctrl+J` (newline), `Ctrl+A/E/R/W/U/K/L`… là phím của shell. Khi terminal có focus, **mặc định mọi phím đi vào shell**; chỉ danh sách trong setting `terminal.commandsToSkipShell` (mặc định: command palette, đổi tab, toggle zone qua `Ctrl+Shift+…`, focus ra ngoài terminal) được app bắt. Mô hình giống `terminal.integrated.commandsToSkipShell` của VS Code; keybinding có điều kiện `when: !terminalFocus`.

### 4.2 Pop-out / floating window (W3)
- "Pop out" → `WebviewWindow` mới, frame gọn, title = `<activity> — <cluster>` + badge PROD nếu prod (D4/W6).
- **Hạn chế kỹ thuật (chấp nhận ở v1):** không drag-and-drop xuyên OS window (HTML5 DnD không vượt window; Tauri không có native tab tear-off như Electron) → pop-out/re-dock bằng **command/context-menu**, không bằng kéo chuột. Ghi rõ trong docs user.
- Floating window cũng là "window" đầy đủ với WindowManager (có thể bind cluster khác nếu muốn).

### 4.3 Window per cluster (W4)
- Mở: nút **"New window"** (titlebar; lệnh `workbench.newWindow`, `mod+shift+n` — mở cửa sổ trống có ContextPicker, DECISIONS #43) · palette/CLI `window.open prod-eu-west` · context-menu cluster pill → **"Open Window for Cluster"** · tray menu.
- **Đổi cluster trong cửa sổ đã gắn cluster** theo setting `window.onClusterSwitch` (DECISIONS #43): `"newWindow"` (mặc định) — mở cửa sổ mới cho cluster đó hoặc focus cửa sổ đã gắn nó, cửa sổ hiện tại giữ nguyên; `"keepTabs"` — đổi tại chỗ, tab cũ giữ pin + `stale` (ui-shell §3, UXR-1). Cửa sổ chưa gắn cluster luôn connect tại chỗ.
- Window mới: khởi động ở Overview của cluster đó; taskbar/dock title = `k8x — prod-eu-west`; **viền accent màu cluster** (prod = đỏ, W6).
- 2 window cùng 1 cluster: chia sẻ watcher/cache/session; activity mở ở window này có thể "Open in other window" từ context menu.
- Startup restore (setting `window.restorePrevious`, default true): khôi phục danh sách window + zone + tab + session còn sống (PTY sống sót trong phiên app; sau khi app restart → tab terminal mở lại shell mới, cảnh báo "session trước đã kết thúc"). Trên Wayland không khôi phục vị trí (§3).
- KPI an toàn: **không bao giờ** có window mà thiếu cluster banner — test E2E bắt buộc (fleet window hiện banner "Multi-cluster").

### 4.4 Sessions panel & vòng đời session (W5/W7)
- **Panel "Sessions"** (activity kind `sessions`, mở từ status bar/tray/palette `: sessions`): liệt kê mọi session đang sống — loại, cluster (accent prod), target, window đang attach (hoặc **"detached"**), view giữ quyền nhập, thời gian idle, local port (port-forward). Hành động: Attach here · Take control · **Stop** · Stop all detached.
- Tray + status bar hiện số session **detached** nổi bật (vd `⚠ 2 detached · 1 prod`).
- **Idle timeout** (setting, schema hoá — C3): mặc định exec/terminal prod **15 phút**, non-prod 60 phút, port-forward prod 30 phút; log stream detached dừng sau 10 phút. Cảnh báo trước 1 phút ở mọi window; hết hạn → stop + audit.
- **Agent session không có window nào attach → tạm dừng (paused)**, không tự gọi tool tiếp. Approval request chỉ hiện ở window đang attach agent session; nếu không còn window → giữ ở trạng thái `awaiting-approval` và nhắc qua tray. Không bao giờ auto-approve vì "không ai trả lời".
- **Audit** ghi cả: session start/stop, attach/detach, take control, timeout (actor = `user` / `system:idle-timeout`).

## 5. State & persistence

| State | Nơi giữ | Persist |
|---|---|---|
| Window registry + cluster binding | Rust `WindowManager` | `layout.json`: danh sách window mở + layout **khoá theo cluster context / profile** (vd `layouts["prod-eu-west"]`, `layouts["fleet"]`) — **không khoá theo `windowId`** (id chỉ sống trong phiên); debounce 500ms |
| Zone/tab arrangement | Rust (nguồn sự thật) → UI render | như trên, gồm pinned activities |
| Session (PTY scrollback, log buffer, pf, agent) | Rust `SessionManager` | scrollback ring 4MB/session (re-attach replay); không persist qua app restart (v1) |
| Input owner + kích thước PTY | Rust `SessionManager` | không (transient) |
| Focus/selection transient | UI (Zustand) | không |

`layout.json` là config user-visible (ADR-008 L1): sửa tay được, schema hoá, C6 (sai → giữ last-good + báo lỗi).

## 6. Intent layer bổ sung (C8/ADR-009)

```
App::OpenWindow { cluster: Option<ClusterId>, layout: Option<LayoutId> }
App::MoveActivity { activity: ActivityId, to: Zone | Window(WindowId) }
App::PopOutActivity { activity } / App::ReDockActivity { activity, zone }
App::AttachSession { session, window } / App::DetachSession { session }
App::TakeControl { session, view } / App::StopSession { session }
App::OpenFleetWindow { clusters: Vec<ClusterId> }
```
Tất cả có command ID + CLI grammar (`: open-window staging-eu`, `: move terminal right`, `: popout logs`, `: sessions`) + deep link `k8x://win/...` — đúng C8.

> **Deep link từ bên ngoài** (browser, Slack, terminal khác) chỉ được **điều hướng** — `OpenWindow`, `OpenFleetWindow`, mở view/activity. **Không** kích hoạt intent thay đổi trạng thái (`TakeControl`, `StopSession`, attach exec, mutate resource…); những intent đó chỉ đến từ UI/CLI bar/palette trong app.

## 7. An toàn

- Window không có quyền riêng: mọi IPC vẫn validate + policy như window chính; windowId chỉ để routing.
- Floating/detached window hiển thị dữ liệu nhạy cảm? — không: cùng redaction/masking như UI chính (secret mask theo setting, không theo window).
- Prod accent bắt buộc mọi window/banner; E2E test "window không banner = fail".
- Session re-attach yêu cầu đúng window của user (không cross-user; app local 1 user nên mặc định đạt).
- **Không session vô hình** (W7): Sessions panel + idle timeout + audit attach/detach (§4.4). Port-forward detached vẫn chỉ bind `127.0.0.1`.
- **Single writer** cho terminal/exec dùng chung; "Take control" ghi audit (§2).
- **Agent không chạy khi không ai giám sát:** không window attach → paused; không auto-approve (§4.4).
- **Fleet window chỉ đọc**; đổi cluster của cluster window là nguyên tử, không lẫn banner/dữ liệu (§2).
- **Deep link ngoài chỉ điều hướng**, không mutate (§6).
- Keybinding passthrough: phím app không được "nuốt" input đang gõ vào shell prod (§4.1).

## 8. Lộ trình

| Phase | Phạm vi |
|---|---|
| **P1** | Activity/tab model + zones (main/bottom/right/left) + **Move-to-zone** (W1/W2 — terminal đẩy sang sidebar) + layout.json persist + SessionManager nền (PTY/log sống trong Rust, **Channel streaming**) + **Sessions panel + idle timeout** (W7) + **keybinding passthrough** terminal |
| **P2** | Pop-out floating window + re-dock bằng command (W3); split main area; **single writer / Take control** (cần khi cùng session hiện ở 2 view) |
| **CS-23 (kéo lên từ P3 — DECISIONS #43)** | **Window per cluster** (W4) + nút New window + setting `window.onClusterSwitch`: WindowManager routing đầy đủ, cluster binding + đổi cluster nguyên tử, **fleet window** (read-only), restore multi-window, tray menu; agent pause khi không có window (cùng P3 AI) |
| P4+ | Multi-webview trong 1 window (nếu cần perf), native tab tear-off nếu Tauri hỗ trợ, session persist qua app restart (opt-in) |

> W2 (đẩy terminal sang sidebar) cố tình đặt ở **P1** vì rẻ và là trải nghiệm lõi; W4 đắt nhất (routing + restore) đặt P3 nhưng `WindowManager` stub phải có từ P1 để không phải đập lại.

## 9. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Bộ nhớ N window (WebKitGTK Linux nặng hơn) | `windows.maxParallel`, dùng chung watcher/cache, đo RSS theo window trong perf test |
| Event routing phình to, sai window nhận event | Router tập trung trong `WindowManager`, contract test theo windowId; event schema có `audience` |
| xterm.js trong tab ẩn/detach mất đồng bộ | Grid/scrollback authoritative ở Rust (ADR-007), re-attach = replay ring buffer; damage-sync |
| Drag xuyên window không làm được (v1) | UX thay thế: command/context-menu + phím tắt; docs nói rõ |
| Layout corruption | C6 last-good + schema validate + "Reset layout" command |
| Session mồ côi (exec prod / port-forward chạy ngầm) | Sessions panel, badge detached ở tray/status bar, idle timeout chặt cho prod, audit (§4.4) |
| Gõ nhầm vào session dùng chung | Single writer + Take control có audit (§2) |
| App nuốt phím shell khi terminal focus | `commandsToSkipShell` + `when: !terminalFocus` (§4.1); E2E test gõ `Ctrl+B/J` vào shell |
| Đổi cluster trong window để lộ dữ liệu sai banner | Chuyển binding nguyên tử + contract test (§2) |
| Wayland không restore vị trí | Chấp nhận, docs user (§3) |

## 10. Câu hỏi mở — đã chốt (2026-11-09)

1. Right sidebar mặc định: ✅ **Inspector** (user tự kéo terminal sang).
2. Layout template theo cluster: ⏳ **P4** cùng profile. Lưu ý: "prod chỉ read-only" là việc của **policy**, không phải layout (layout user sửa được).
3. `windows.maxParallel`: ✅ **4, chỉ cảnh báo** khi vượt, không chặn.
4. Pop-out window: ✅ **gọn** — chỉ activity + cluster banner, không sidebar riêng.

## 11. Tham khảo

- VS Code: floating editor windows, Panel/Sidebar move, auxiliary bar — <https://code.visualstudio.com/docs/editor/custom-layout>
- Tauri 2 multi-window & multi-webview — <https://tauri.app/learn/window-customization/>, <https://v2.tauri.app/reference/javascript/api/namespacesourcewindow/>
- Mô hình session-daemon/re-attach + scrollback replay: v-terminal (Tauri) — <https://github.com/futureCreator/v-terminal>
- Headlamp activities/taskbar (bài học activity model) — <https://kubernetes.io/blog/2026-01-22/headlamp-in-2025-project-highlights/>
- Terminal grid authoritative ở Rust: TUICommander — <https://tuicommander.com/blog/native-terminal.html>
