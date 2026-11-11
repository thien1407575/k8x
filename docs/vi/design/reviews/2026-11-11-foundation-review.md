# Review nền tảng design — demo v0.3 · windowing-panels v0.2 · terminal-ui-mapping v0.2

> **Ngày:** 2026-11-11 · **Reviewer:** Claude (architect/reviewer) · **Branch:** `ai/cc/design-gate`
> **Đối chiếu:** `PLAN.md` (ADR-001/007/008/009/010, §6, §11.1) · `ARCHITECTURE.md` (§2, §3, §5, §6, §8) · `DECISIONS.md` · `PRINCIPLES.md` v1.2.1 · `TASKS.md` (CS-05..CS-14) · `openspec/changes/cs-05-ipc-ui-pods/*` (frozen) · code thật: `crates/k8x-app/src/lib.rs`, `crates/k8x-app/capabilities/default.json`, `crates/k8x-app/tauri.conf.json`, `ui/src/App.tsx`, `ui/src/lib/bindings.ts`, `crates/k8x-kube/src/{resources.rs,kubeconfig/mod.rs}`, `crates/k8x-core/src/{error,id,risk}.rs`.
>
> **Quy tắc verdict (áp dụng đồng nhất):** **CHANGES REQUIRED** chỉ khi doc mâu thuẫn quyết định đã ratify (DECISIONS / PRINCIPLES D·C / interface frozen của CS-05) **hoặc** làm gãy/chặn một CS trong CS-05..14. Còn lại là **APPROVED WITH CHANGES**. Mỗi BLOCKER ghi rõ CS bị chặn.
>
> **Hiện trạng code liên quan:** chỉ có 1 command (`app_info`) và 1 event (`app-ready`) trong `bindings.ts`; capability `default.json` chỉ cấp cho window label `main`; chưa có crate `k8x-term`/`k8x-intent`, chưa có PTY/portable-pty/alacritty trong workspace; `ui/src/App.tsx` vẫn là scaffold P0 (sidebar tĩnh, chưa có `components/`).

---

## 1. `k8x-ui-demo.html` (Draft v0.3)

**Verdict: APPROVED WITH CHANGES** — hướng thiết kế (bảng thay card, status màu+icon+chữ, inspector là activity, luồng dry-run→diff→SSA→verify, approval card, intent layer) đúng với ADR-007/008/009 và PRINCIPLES. Tuy nhiên có 5 chỗ lệch quyết định đã ratify; phải sửa trước khi demo được coi là "reference visual" cho `ui-shell.md` và các doc UI per-change.

- [MAJOR] Script cuối file (`const scrMap={overview:…,topology:'topology'}`, ~dòng 1052) — `scrMap` thiếu key `win`, `term`, `cli` → `notes[scrMap[id]]||''` trả rỗng: nút 📝 Design notes **trống đúng 3 màn đang review** (Windows & Panels, Terminal ⇄ UI, CLI bar), trái README ("Design notes cho từng màn hình") — thêm `win:'win',term:'term',cli:'cli'` (hoặc bỏ `scrMap`, dùng `notes[id]`).
- [MAJOR] Màn Settings, `settings.json` dòng 4 `"cluster.prodAccent": true` + hàng Settings UI "Cluster prod accent" — setting bật/tắt được prod accent **mâu thuẫn D4** ("hiển thị vĩnh viễn, không tắt được") — đổi thành `cluster.profiles.<ctx>.environment: "prod"|…` (phân loại, không phải toggle); hàng Settings UI hiển thị "Locked (D4)".
- [MAJOR] Titlebar `✦ agent: local · qwen3-coder` + note AI "Model local mặc định" + Settings `"ai.provider": "ollama"` như mặc định — mâu thuẫn **DECISIONS #18** (AI tắt, opt-in) và **#19** (không có provider mặc định; wizard) — titlebar mặc định hiện "AI: off · Enable…"; note sửa thành "không provider mặc định, wizard gợi ý Ollama nếu đang chạy".
- [MINOR] Statusbar `budget 200k` — DECISIONS #21 chốt **150k mặc định, co theo context window** — sửa fixture.
- [MAJOR] Màn Windows & Panels, khối "Ghi nhớ" + note `win` ("Layout per window persist vào layout.json") — mâu thuẫn windowing §5 + ADR-010 ("khoá theo cluster context/profile, **không** theo windowId") — model rẻ sẽ code key theo windowId; sửa câu chữ.
- [MAJOR] Màn Terminal ⇄ UI, dòng `CATALOG_PASSWORD: ░░░░░░░░░░` — mockup **che** giá trị trên màn hình terminal, trong khi chú thích cùng dòng, terminal-ui-mapping §5.1 ("không sửa bytes") và DECISIONS E ("Secret trên màn hình: chỉ cảnh báo") nói ngược lại — hiển thị giá trị base64 fixture nguyên văn + overlay 🔒 ở gutter; implementer nhìn ảnh sẽ cố mask trong xterm.
- [MAJOR] Màn Workloads — cột `Status/Name/Ready/Restarts/CPU/Mem/Node/Age/Actions`; CS-05 design ghi "cột như demo màn Workloads" nhưng `PodRow` (frozen) **không có** CPU/Mem (metrics = P2) và **có** `namespace`, `ip` — chốt cột CS-05 tường minh trong doc UI của CS-05: `Status · Name · Ready · Restarts · Node · IP · Age` (namespace là cột khi chọn "all namespaces"); CPU/Mem đánh dấu "P2".
- [MAJOR] Toàn demo — không có màn/trạng thái **loading, empty (không kubeconfig / 0 context / 0 pod), error theo `IpcError.kind`, 403 list, disconnected/reconnecting/stale, AI disabled**; chỉ có 1 ví dụ D6 (`Patch (no RBAC)`) — không vẽ lại ở demo; chốt bằng **ma trận trạng thái** trong `ui-shell.md` (xem §4) và mỗi doc UI per-change trích ma trận đó. Riêng CS-05 cần loading/empty/error ngay.
- [MAJOR] Overview — stat cards Nodes/Pods/Deployments/Events cần list **cluster-scoped**; user chỉ có quyền namespace sẽ nhận 403; biểu đồ CPU/Mem cần metrics (P2) — mỗi card cần trạng thái "no permission (verb/resource)" theo D6 và "metrics unavailable"; ghi phase cho từng card.
- [MAJOR] Overview/Topology/Terminal hover card — nút "Ask AI ✦" hiện vô điều kiện — khi AI off (#18) nút phải **disabled + tooltip "AI đang tắt — Enable AI…"** (D6: không ẩn âm thầm); chốt trong ui-shell.
- [MINOR] Workloads toolbar "128 objects · trang 1/9 (limit 500)" — số trang không khớp (128 < 500) và trộn pagination với virtualization — sửa fixture; chốt trong ui-shell: virtual scroll + "load more"/continue token, không đánh số trang.
- [MINOR] Workloads Events tab có `OOMKilling` trong khi AI trả lời "không có event OOM" — fixture tự mâu thuẫn, sửa để demo AI không dạy sai.
- [MINOR] Nav items là `<div class="nav-item">`, 0 thuộc tính `aria-*`/`role`/`tabindex`; shortcut `g o`, `g w`… chỉ là nhãn — chấp nhận ở mockup, nhưng thêm dòng banner "markup không phải tham chiếu a11y — dùng Base UI"; quyết định a11y chốt ở ui-shell (§4).
- [MINOR] Mỗi màn chưa gắn phase — thêm badge `P1/P2/P3` cạnh tiêu đề (Overview/Workloads/Editor/Settings = P1; Topology/CLI bar = P2; Terminal ⇄ UI = P2–P3; AI = P3; Windows = P1–P3) để chặn scope creep khi implementer copy cả màn.
- [MINOR] Palette (`Ctrl K`) chứa item `:pods checkout` trong khi CLI bar cũng mở bằng `:` — hai bề mặt cùng prefix `:` — chốt 1 quy tắc ở ui-shell (đề xuất: palette nhận `:` = chuyển sang CLI mode, cùng parser).
- [MINOR] Diff/Editor — `🗑 Delete…` không vẽ dialog Destructive (gõ tên + blast radius + dry-run, D5) — thêm 1 mockup dialog trước CS-12.

---

## 2. `windowing-panels.md` (Draft v0.2)

**Verdict: CHANGES REQUIRED** — mô hình khái niệm (session sống trong Rust, single writer, fleet window read-only, deep link chỉ điều hướng, keybinding passthrough) tốt và nhất quán với ADR-010/D10. Nhưng (a) tên event dùng dấu `.` mà Tauri 2 không chấp nhận, (b) window mới không có capability IPC, (c) phạm vi P1 không map vào CS nào trong khi CS-10 sẽ hiện thực W5 — làm chặn CS-06/CS-10.

- [BLOCKER — chặn CS-06] §3 "Routing event" `k8x://watch.batch`, `k8x://window.*` (kế thừa ARCHITECTURE §5.1/§5.3) — Tauri 2 **từ chối** tên event chứa `.` (`EventName::new`: "only alphanumeric, '-', '/', ':', '_' permitted for event names" — đã kiểm tra source `tauri/src/event`); event thật duy nhất hiện có là `app-ready` (tauri-specta, kebab-case) — chốt quy ước trong ipc-contract (đề xuất `k8x://watch-batch` hoặc `watch:batch`) và sửa §3 + ARCHITECTURE §5 trong cùng PR với ipc-contract.
- [BLOCKER — chặn mọi window thứ 2 (P2/P3), và CS-14 nếu đóng gói multi-window] §3/§7 "Window không có quyền riêng" — thực tế `capabilities/default.json` có `"windows": ["main"]`; window label khác **không có permission IPC nào** — chốt **sơ đồ label** (`main`, `cw-<n>` cluster window, `pop-<n>` floating, `fleet-<n>`) và capability dùng pattern label (Tauri 2 capability `windows` nhận glob — cần verify trong spike) — thay đổi Zone A, Claude + security-reviewer; ghi vào §3 + §7.
- [BLOCKER — chặn CS-10] §8 P1 (activity/tab model, 4 zone, layout.json, Sessions panel, idle timeout, passthrough) **không có CS nào trong TASKS.md CS-05..14**; CS-10 lại ghi "SessionManager" → nếu CS-10 hiện thực W5 (đóng tab không giết session) mà chưa có Sessions panel/idle timeout thì vi phạm W7 (session prod vô hình) — chọn 1: (a) thêm CS "shell: activity model + zones + command registry + layout.json" trước CS-10, Sessions panel đi **cùng** CS-10; hoặc (b) P1 đóng tab terminal = **stop session có confirm** cho đến khi Sessions panel tồn tại. Ghi quy tắc "W5 không được ship trước W7".
- [MAJOR] Vòng đời app thiếu: **đóng window cuối cùng** thì app thoát hay ở lại tray? §3 "Đóng window: không tắt core… tray icon" — nếu ở lại tray với exec prod sống, trên GNOME không có tray mặc định → session vô hình (W7) — chốt: Windows/Linux đóng window cuối = thoát app sau confirm "N session đang sống (M prod) sẽ bị dừng"; macOS giữ theo convention nhưng vẫn hiển thị badge Dock; tray là P3 và optional.
- [MAJOR] §4.3 "Startup restore… session còn sống" — sau restart không có session nào sống (v1 không persist), nên câu này chỉ đúng khi mở lại window trong cùng phiên — tách 2 trường hợp: *restore lúc khởi động* (layout + tab, terminal = shell mới + banner "phiên trước đã kết thúc") và *reopen window trong phiên* (re-attach).
- [MAJOR] Thiếu trạng thái khi **cluster của window/session mất kết nối**: exec WebSocket đứt không resume được, port-forward đứt, log stream reconnect — định nghĩa trạng thái session `live | reconnecting | ended(reason)` (log/pf tự reconnect có backoff; exec = ended, nút "Reopen"); banner hiển thị `disconnected/reconnecting` + dữ liệu `stale since…`. Trích ma trận ui-shell §4.
- [MAJOR] §4.4 idle timeout — "idle" chưa định nghĩa (không input? không output? `kubectl logs -f` trong terminal luôn có output) và "terminal prod" không rõ với **local shell** (không thuộc cluster nào) — định nghĩa: idle = không có input của user; áp timeout prod cho *pod exec* + *port-forward* theo cluster env; local shell không timeout (chỉ hiện trong Sessions panel).
- [MAJOR] §4.1 passthrough — danh sách `commandsToSkipShell` mặc định có "command palette", nhưng demo palette là `Ctrl+K` = readline kill-line; `Ctrl+B`/`Ctrl+J` toggle zone không vào skip list → khi terminal focus user không có phím nào để toggle zone ("Ctrl+Shift+…" chưa được định nghĩa); `Ctrl+Alt+B` trùng AltGr trên Windows (bàn phím EU) — liệt kê đầy đủ binding mặc định + `when` + biến thể macOS (Cmd) trong ui-shell; skip list chỉ chứa phím có modifier Shift hoặc Cmd.
- [MAJOR] §2/§5 nguồn sự thật zone/tab ở Rust `WindowManager` → mỗi lần kéo tab là 1 round-trip IPC; `layout.json` thuộc `k8x-config` = **Zone A** (zones.toml `crates/k8x-config/*`) — ghi rõ: UI cập nhật optimistic + Rust xác nhận/rollback; phần ghi `layout.json` là việc Zone A (Claude), model rẻ chỉ làm UI.
- [MAJOR] §3 "Tạo window: command `window.open`" — tạo `WebviewWindow` từ command **sync** có thể deadlock trên Windows (hành vi đã biết của Tauri) — ghi: mọi command tạo window là `async`; thêm vào checklist spike.
- [MAJOR] §3 `emit_to` theo label được dùng như ranh giới dữ liệu cluster — `listen()` toàn cục (target Any) trong bindings tauri-specta mặc định không lọc theo window — không coi routing là ranh giới bảo mật: payload luôn mang `clusterId`, UI chỉ nghe qua `getCurrentWebviewWindow().listen` (biến thể `events.x(window)` trong bindings) + drop event sai `clusterId`; contract test như §9 đã nêu.
- [MAJOR] §6 deep link `k8x://win/...` — cần `tauri-plugin-deep-link` (**dependency mới**, O6) + capability (Zone A); và deep link tới cluster chưa connect sẽ kích hoạt **exec credential plugin** (aws/gcloud/SSO) từ một link bên ngoài — ghi: deep link không được tự `connect`; hiện prompt "Connect to <ctx>?"; liệt kê dep cần duyệt. Prefix `k8x://` trùng prefix event — dễ nhầm; tách tên.
- [MAJOR] §8 vs PLAN §6 — PLAN P2 ghi "`layout.json` hai chiều" và "command palette" ở P2, doc này đặt layout.json + passthrough (giả định có palette) ở P1; D2 yêu cầu palette phủ mọi action — chốt palette + command registry ở P1 (PLAN §6.1 "keyboard palette") và sửa PLAN P2 cho khớp.
- [MINOR] §2 Fleet window — banner "Multi-cluster" nên mang accent prod nếu **bất kỳ** cluster thành viên là prod (D4) — thêm 1 câu.
- [MINOR] §3 "tray icon" — cần feature `tray-icon` của tauri + `libappindicator` trên Linux — ghi vào danh sách dep/feature P3.
- [MINOR] §3 `tauri::ipc::Channel` "backpressure theo credit" (ARCHITECTURE §5.1) — Channel không có credit sẵn — chốt command ack trong ipc-contract (§5).
- [MINOR] W6 "mọi window luôn hiện cluster banner" — chưa định nghĩa banner khi **chưa connect** (trạng thái hiện tại của scaffold: "no cluster connected") — banner trạng thái `No cluster` là hợp lệ; ghi vào ui-shell.

---

## 3. `terminal-ui-mapping.md` (Draft v0.2)

**Verdict: CHANGES REQUIRED** — pipeline (argv → Intent, không scrape output để điều hướng, detector cách ly) đúng ADR-009 và khớp DECISIONS #15–#17. Phải sửa vì: (a) mâu thuẫn với policy sàn "Send secrets to LLM: Locked", (b) dữ liệu OSC từ PTY được coi là tin cậy, (c) xác định cluster của lệnh kubectl chưa có (D4). Các phần P2–P4 không chặn CS-05..09, nhưng 2 BLOCKER dưới đây ràng buộc thiết kế **CS-10**.

- [BLOCKER — chặn CS-10 (thiết kế session kinds)] §2 quyết định 2 "app tự tiêm script khi spawn PTY" — không phân biệt **local shell** (portable-pty) với **pod exec** (WebSocket, ADR-007); tiêm script vào shell trong pod là ghi vào container của cluster — ghi bất biến: shell integration + mapping **chỉ** cho local shell; pod exec không bao giờ được tiêm; tiêm qua args/env (`--rcfile`, `ZDOTDIR`, `-NoProfile -Command`), **không** sửa rc file trong home của user. CS-10 phải mô hình hoá `SessionKind::{LocalShell, PodExec}` ngay từ đầu.
- [BLOCKER — chặn CS-10 (ring buffer/grid ở Rust) và P2] §2 + §5 — OSC 133/OSC 7/OSC 8 và (P4) "OSC event argv JSON" của shim đều đi qua cùng PTY; bất kỳ process nào (`kubectl logs`, `cat` file, `kubectl exec` vào pod độc hại) đều in được chuỗi OSC giả → ranh giới lệnh/argv/exit code giả, chip trỏ intent do kẻ tấn công chọn, link OSC 8 tới URL ngoài — ghi: dữ liệu OSC = **untrusted**; OSC 633/133 dùng **nonce per session** (cách VS Code làm) và bỏ mark không có nonce; chip/link chỉ **Navigate/Inspect** — không bao giờ prefill/thực thi Mutate; URL OSC 8 ngoài cần confirm; shim P4 ký OSC bằng nonce. CS-10 phải để chỗ cho nonce khi spawn shell.
- [BLOCKER — mâu thuẫn ratified (Settings "Send secrets to LLM: Locked", ARCHITECTURE §8 "mask mặc định mọi bề mặt … LLM", ADR-005)] §3 "Ask AI on selection … kèm cảnh báo nếu chạm zone" + §5.2 "loại khỏi AI context (trừ khi user xác nhận tường minh)" + "không tắt được bằng config **thường**" — doc cho phép gửi zone secret lên LLM sau 1 confirm, policy sàn nói không bao giờ — chốt: vùng chọn chạm sensitive zone → phần sensitive **bị redact trước khi gửi**, không có override trong v1; xoá chữ "thường" (implementer sẽ đi tìm "config đặc biệt").
- [MAJOR — D4] Toàn doc — không nói lệnh kubectl trong terminal chạy với **context nào**: shell kế thừa `KUBECONFIG`/current-context của user, có thể khác cluster đang bind của window (staging window chạy `kubectl --context prod …`), và `kubectl config use-context` **ghi vào kubeconfig của user** — chốt: CliParser resolve context theo thứ tự `--context` › `--kubeconfig`/`KUBECONFIG` (từ env PTY lúc spawn) › current-context; chip hiển thị cluster resolve được + accent prod; nếu khác cluster của window → chip "Open in <ctx> window"; không resolve được → không chip. Đặt env `KUBECONFIG` của PTY tường minh lúc spawn (ghi rõ app có đọc kubeconfig user — phạm vi runtime, không áp dụng cho agent dev).
- [MAJOR] §3 hàng `kubectl apply -f` + demo "⚠ Mutating — mở Diff (dry-run)" xuất hiện **sau** khi lệnh đã chạy (`configured (exit 0)`) — diff sau khi apply là vô nghĩa; không có shim thì không thể chặn trước — đổi thành: sau apply → chip "Verify rollout" + "Diff vs live trước đó" (nếu có snapshot cache); "dry-run trước" chỉ khả thi qua CLI bar `:` hoặc shim P4. Đọc file `-f` cần cwd (OSC 7) — cũng untrusted.
- [MAJOR] §3 `port-forward` "stop từ UI được" mâu thuẫn §5.1 "không giết process" — chọn: UI chỉ **hiển thị** badge cho pf chạy trong terminal (stop = gửi focus về terminal); pf do k8x tạo (mirror/Inspector) mới stop được.
- [MAJOR] §4 timeline "Detected" + §5.6 audit — argv hiển thị/persist nguyên văn; argv chứa bí mật (`create secret --from-literal=password=…`, `--token=…`, `-p`) — áp redaction helper `k8x-core` cho argv trước khi hiển thị/persist (Zone A `*redact*`); timeline không persist trong v1 hoặc persist bản đã redact.
- [MAJOR] §2 quyết định 4 "khớp tên trong reflector store" nhưng gọi là "**discovery cache**" — discovery chỉ biết resource *types*; tên object chỉ có khi đang có watcher cho (cluster, GVR, ns) (demand-driven, LRU — ARCHITECTURE §3) — sửa thuật ngữ; ghi rõ: không có watcher → không link (không tự mở watcher chỉ để linkify).
- [MAJOR] §2/§6 — Rust (`alacritty_terminal`) và xterm.js là **2 emulator độc lập**; khi resize/reflow, toạ độ grid của hai bên lệch → link range gửi theo toạ độ Rust sẽ trỏ sai ô — gửi range theo **mốc OSC 133 + nội dung dòng** (xterm `registerMarker`) hoặc chỉ gửi *tập tên* từ Rust để xterm tự tìm trong buffer; thêm tiêu chí vào spike decorations (#15).
- [MAJOR] §7 "crate `k8x-term` … `PtyManager` (có)" — sai: không có crate `k8x-term`/`k8x-intent`, không có `PtyManager`, `portable-pty`, `alacritty_terminal` trong workspace — sửa "(có)" → "(CS-10)"; liệt kê dep mới cần duyệt (O6): `portable-pty` (CS-10), `alacritty_terminal` (P2), xterm addons.
- [MINOR] Y6 "cùng executor/policy như CLI bar" — chỉ đúng cho intent do **chip** kích hoạt; lệnh kubectl user gõ không đi qua policy k8x — thêm 1 câu để không ai hiểu là k8x chặn kubectl.
- [MINOR] §5.2 SensitiveDetector theo pattern (`kind: Secret`, `token:`) bỏ sót `-o jsonpath=… | base64 -d` (plaintext không có marker) — ghi giới hạn này + coi argv chứa `secret`/`jsonpath` vào secret là sensitive theo argv.
- [MINOR] §4 "Ctrl+click mở Inspector" (demo) vs §4 "Click = mở Inspector" — chốt một (đề xuất Ctrl/Cmd+click, đồng nhất với link xterm/VS Code).

---

## 4. Quyết định cần chốt cho `ui-shell.md`

**Layout & window**
- Vùng: titlebar (cluster banner + ns picker + palette trigger + AI pill) · activity rail/left sidebar · main (tab strip) · bottom panel · right sidebar (aux) · statusbar. Kích thước tối thiểu theo `tauri.conf.json` (`minWidth 1100`, `minHeight 700`); pop-out window có min size riêng.
- Phase per zone: P1 = main + bottom + right (Move-to qua context menu/command), DnD giữa zone = P1 nếu rẻ, nếu không P2; left zone nhận tab = P2.
- Activity model: `{id, kind, target, zone, pinned, sessionId?}`; `kind` enum đóng: `overview|workloads|inspector|yaml|diff|logs|terminal|sessions|settings|topology|ai`. Quy tắc mở trùng (focus tab cũ vs tab mới), giới hạn số tab.
- Banner (D4): nội dung bắt buộc (context, cluster env, server version, trạng thái kết nối); các trạng thái `No cluster | Connecting | Connected | Reconnecting | Disconnected | Multi-cluster`.
- **Phân loại prod:** `cluster.profiles.<ctx>.environment` (`prod|staging|dev|unknown`); mặc định heuristic fail-safe (tên khớp `prod|prd|live` → prod); `unknown` hiển thị chip "unclassified". Accent không tắt được (D4).
- Đóng window cuối / tray / restore (theo §2 review): hành vi theo OS + confirm khi còn session.

**Navigation & activities**
- Danh sách màn P1 và phase badge; route/deep-link nội bộ của view (`workloads?ns=&sel=`) — dùng chung grammar với CLI bar.
- Quy tắc namespace: "all namespaces" vs ns cụ thể; namespace mặc định = `ClusterDto.defaultNamespace`.
- Bảng resource: cột P1 cho Pods (`Status · Name · Ready · Restarts · Node · IP · Age`), virtual scroll + continue token (không đánh số trang), density compact mặc định (#9), sort/filter client vs server.

**Ma trận trạng thái (bắt buộc cho mọi view/doc per-change)**
- `loading` (skeleton, không spinner toàn màn) · `empty` (không có kubeconfig / 0 context / 0 object — mỗi loại 1 message + bước tiếp theo, D7) · `error` theo từng `IpcError.kind` (`auth`, `config`, `k8s`, `notFound`, `invalid`) với template *gì hỏng + vì sao + làm gì* · `forbidden` (403: hiển thị verb/resource thiếu, D6) · `disconnected/reconnecting/stale since…` (giữ dữ liệu cũ, mờ + nhãn) · `feature-off` (AI tắt #18: nút disabled + tooltip "Enable AI…") · `metrics-unavailable` (P2).
- Session states: `live | reconnecting | ended(reason) | detached`.

**Keybindings & when-clause**
- Grammar `when`: context keys tối thiểu `terminalFocus`, `inputFocus`, `editorFocus` (Monaco), `tableFocus`, `paletteOpen`, `clusterConnected`, `clusterEnv == 'prod'`, `activeActivityKind`, `aiEnabled`; toán tử `!`, `&&`, `||`, `==`.
- Bảng binding mặc định có cột Windows/Linux + macOS (Cmd): palette (`Ctrl+Shift+P`/`Cmd+Shift+P` luôn; `Ctrl+K` chỉ khi `!terminalFocus`), CLI bar `:` chỉ khi `!inputFocus && !terminalFocus && !editorFocus`, chord `g o/g w/g t/g a` chỉ khi `tableFocus || !inputFocus`, toggle zone (`Ctrl+B/J` khi `!terminalFocus`, biến thể `Ctrl+Shift+…` luôn), tránh `Ctrl+Alt+*` (AltGr).
- `terminal.commandsToSkipShell` default list cụ thể (chỉ phím có Shift/Cmd).
- Command registry (C2): ID dạng `domain.verb` camelCase (`workbench.popOut`, `workload.restart`, `settings.openJSON`) — **namespace riêng**, không phải tên IPC command; ID ổn định, có `title`, `category`, `risk`, `when`, `cliEquivalent` (C8).
- Palette: một input, prefix `:` chuyển sang CLI mode (cùng `CliParser`), `>` command, mặc định resource search.

**A11y & bảo mật render**
- Base UI primitives; nav = `button`/`a` + roving tabindex; focus ring token; axe trong CI (D3); `prefers-reduced-motion`.
- Mọi chuỗi từ cluster/LLM render dạng **text** (cấm `dangerouslySetInnerHTML`; markdown của AI qua renderer không cho raw HTML; không ảnh remote — giữ CSP `img-src 'self' data: blob:`); strip ANSI/bidi control trong log/event message ngoài terminal.
- Secret: giá trị mask mặc định, `reveal` là command có audit; không có setting tắt mask toàn cục.

## 5. Quyết định cần chốt cho `ipc-contract.md`

**Đặt tên (3 namespace tách bạch)**
- **IPC command** = tên fn Rust snake_case `domain_verb[_object]` (`cluster_list_contexts`, `cluster_connect`, `resource_list_pods`) — đây là chuỗi `invoke`; TS gọi qua `commands.clusterListContexts()` do tauri-specta sinh. **Cấm** `invoke("cluster.connect")` và cấm import `@tauri-apps/api` ngoài `ui/src/lib/api.ts` (DECISIONS #14). Sửa ARCHITECTURE §5.1/§5.2 + CS-05 proposal (đang ghi `cluster.list_contexts`) cho khớp.
- **Command registry ID** (UI, C2) = `domain.verb` camelCase — map tới 1 hoặc nhiều IPC command; không bao giờ dùng làm tên `invoke`.
- **Event** = ký tự hợp lệ Tauri 2 (`[A-Za-z0-9-/:_]`, **không `.`**); chốt 1 dạng, ví dụ `k8x://watch-batch`, `k8x://cluster-changed`; xác nhận cơ chế đặt tên event của tauri-specta (mặc định kebab theo tên struct như `app-ready`) hoặc override bằng attribute nếu bản rc.26 hỗ trợ — spike nhỏ.

**Versioning & tiến hoá**
- Bỏ envelope `{v,...}` của ARCHITECTURE §5.1 (CS-05 frozen không có `v`): chỉ thay đổi **additive** (field mới `Option`, variant mới); breaking = command mới `_v2`; command name đã ship là frozen (C2). CI drift `bindings.ts` là trọng tài.
- UI xử lý union `IpcError` có nhánh default (variant mới không làm vỡ UI).

**Kiểu & casing**
- Struct: `#[serde(rename_all = "camelCase")]`. Enum tag: chốt **một** quy ước — hiện lệch: `IpcError` tag camelCase (`"k8s"`, `"notFound"`) vs `Risk` kebab (`"read-only"`). Đề xuất camelCase cho mọi enum wire mới; `Risk` giữ kebab vì đã có test → ghi ngoại lệ tường minh.
- `ClusterId` (newtype trong `k8x-core`, chưa derive specta) — wire là `string` (specta transparent) hay newtype branded TS; CS-05 frozen dùng `String` → chốt "`clusterId: string` = context name" và thêm derive sau, không đổi wire.
- Thời gian: wire dùng RFC3339 `createdAt` (additive vào `PodRow` ở CS-06); `ageSecs` (frozen) giữ nhưng UI tính age từ `createdAt` khi có, để bảng live không bị stale.
- `PodRow` thiếu `uid`/`resourceVersion` — cần cho patch theo UID trong `watch-batch` (ARCHITECTURE §4.2) → thêm additive ở CS-06.
- Nơi đặt wire types: `IpcError`/`ClusterDto` đang nằm trong `k8x-app` (không test được — tauri#14580). **Lỗi spec CS-05:** test `ipc_error_serializes_tagged` đặt ở `k8x-core/tests/wire.rs` nhưng `IpcError` ở `k8x-app` → không compile. Chốt: wire DTO + `IpcError` ở crate không link tauri (`k8x-core::wire` hoặc module trong `k8x-kube`), `k8x-app` chỉ re-export. Cần sửa CS-05 design trước khi implement bước 3.
- `IpcError` lộ trình variant: `auth`, `config`, `k8s{code,reason,hint}`, `notFound`, `invalid{field?}` (CS-05) + dự kiến `policyDenied`, `forbidden{verb,resource}` (D6), `cancelled`, `timeout`, `unsupported`. Không bao giờ mang body request/token (rule).

**Catalog theo CS (khung)**
- CS-05 (frozen): `cluster_list_contexts`, `cluster_connect`, `cluster_disconnect`, `cluster_list`, `resource_list_pods`.
- CS-06: `resource_watch_pods`/`resource_unwatch` (trả `subscriptionId`) + event `watch-batch {clusterId, gvr, subscriptionId, deltas[]}`; giữ `app_info`/`app-ready`.
- CS-07: `config_get/config_set/config_source_of/config_schema` + event `config-changed` (Zone A phía k8x-config).
- CS-08: `resource_get`, `resource_describe`, `resource_events`. CS-09: `resource_dry_run`, `resource_apply` (SSA, fieldManager `k8x`), `resource_diff`. CS-12: `resource_delete`, `workload_scale`, `workload_restart`, `auth_can_i` (SSAR batch).
- CS-04/10/11 stream: `logs_start(target, opts, channel) -> SessionInfo`, `exec_start(kind: localShell|podExec, …, channel)`, `session_attach(sessionId, channel)`, `session_input`, `session_resize`, `session_detach`, `session_stop`, `session_list`, `portforward_start/stop` (bind `127.0.0.1` bắt buộc). Session payload có `sessionId, kind, clusterId?, state, inputOwner?`.
- **Channel backpressure:** `tauri::ipc::Channel` không có credit sẵn → chốt `session_ack(sessionId, bytes)` + cửa sổ credit (vd 256 KB), Rust dừng đọc khi hết credit; log stream drop-oldest theo `logs.bufferLines`.
- Window (P2/P3, chưa implement): `window_open {cluster?}` (**async**), `window_layout_get/set`, event `window-state`; payload sự kiện luôn có `clusterId`; UI nghe theo window hiện tại (`events.x(getCurrentWebviewWindow())`), không dùng listen toàn cục cho dữ liệu cluster.
- Giới hạn biên: độ dài chuỗi (context ≤ 253, label selector ≤ 4 KB), validate rỗng → `invalid{field}`; `cluster_id` không tồn tại → `notFound` (không tự connect — CS-05 threat model).
- Secret: không có command nào trả `Secret.data` thô trong P1; `secret_reveal(resourceId, key)` (P1, audit) trả từng key.

---

## 6. Tóm tắt hành động

| # | Việc | Ai | Trước CS |
|---|---|---|---|
| 1 | Chốt quy ước tên event (không `.`) + sửa ARCHITECTURE §5 | Claude (ipc-contract) | CS-06 |
| 2 | Chuyển `IpcError`/DTO ra crate không link tauri; sửa CS-05 design (test placement + tên command) | Claude | CS-05 bước 3 |
| 3 | Thêm CS "shell: activity model + zones + command registry + layout.json" hoặc quy tắc "W5 không ship trước W7" | Claude (task-planner) | CS-10 |
| 4 | `SessionKind{LocalShell,PodExec}` + nonce OSC + không tiêm vào pod | Claude (CS-10 design) | CS-10 |
| 5 | Sửa 5 lệch quyết định trong demo (D4 toggle, AI default, budget, layout per window, mask terminal) + `scrMap` | owner của demo | trước `ui-shell.md` |
| 6 | Capability theo label pattern (Zone A) | Claude + security-reviewer | pop-out (P2) |
