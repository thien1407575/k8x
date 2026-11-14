# k8x — Nhật ký quyết định

> **Ngày chốt:** 2026-11-09 · **Người duyệt:** @thien1407575 (owner duy nhất — maintainer + security owner)
>
> Tổng hợp câu hỏi mở từ PLAN §17, research §9–10, design §10, DEV-WORKFLOW §10, ARCHITECTURE §11.
> Đổi một quyết định = PR sửa file này + cập nhật `docs/agent/` tương ứng trong cùng PR.
> Trạng thái: ✅ chốt · 🔁 chốt có điều chỉnh so với đề xuất ban đầu · ⏳ chốt ở phase sau · ⏭ bỏ qua

## A. Chặn scaffolding P0

| # | Câu hỏi | Quyết định | Ghi chú |
|---|---|---|---|
| 1 | GUI | ✅ **Tauri 2** | ADR-001. Pin **2.12.5** (scaffold P0 nâng từ 2.11.x). Bug upstream Windows tauri#14580: test exe link `tauri` không load → `k8x-app` đặt `autotests = false`, test logic ở crate domain |
| 2 | License | ✅ **Apache-2.0** (đổi từ MIT ngay) | Đổi khi repo còn 1 người giữ bản quyền → không cần xin đồng ý contributor. Đã thay `LICENSE`, `README` |
| 3 | MSRV + provider layer | 🔁 **MSRV 1.97** (khai báo `rust-version` trong workspace), toolchain dev pin `1.99.1` (`rust-toolchain.toml`). ~~**`rig-core` chưa khóa** — P0 chỉ định nghĩa trait `LlmProvider` trong `k8x-agent`; chọn rig (ứng viên chính) hay lib khác ở spike đầu P3~~ → **phần provider bị thay bởi #33** (không còn `LlmProvider`/rig; MSRV giữ nguyên) | Không có lợi ích gì khi khóa sớm 1 lib AI đổi API nhanh |
| 4 | Type-gen IPC | ✅ Spike P0 **PASS** → **tauri-specta** `=2.0.0-rc.26` (+ specta rc.26, specta-typescript 0.0.13); fallback **ts-rs** | Tiêu chí spike đạt: chạy với Tauri 2.12.5, sinh type cho command + event (`just gen-types` → `ui/src/lib/bindings.ts`; CI kiểm tra drift). Bản pre-release → pin cứng, nâng lên stable 2.0 bằng PR riêng |
| 5 | Tên config dir | ✅ **`k8x`** | |
| 6 | Security owner | ✅ **@thien1407575** | Làm 1 mình: GitHub không cho tác giả tự approve PR → branch protection **chưa bắt buộc human approval**; thay bằng required checks — **branch protection khớp theo tên job, không theo tên workflow**: `rust`, `ui` (workflow `ci`), `guard`, `gitleaks`, `osv-scanner` (workflow `security`), `claude-review` (job bị skip vẫn tính là pass). Bật "Require review from Code Owners" khi có người thứ 2 |
| 7 | Team & deadline | ⏭ Bỏ qua | Roadmap PLAN vẫn giả định 3–4 người; đánh giá lại tốc độ sau P0 |

## B. Trước P1/P2 (UI + terminal)

| # | Câu hỏi | Quyết định | Ghi chú |
|---|---|---|---|
| 8 | UI primitives | ✅ **Base UI** | ADR-007 |
| 9 | Density mặc định | ✅ **compact**, có toggle comfortable | |
| 10 | Monaco lazy-load ~1–3MB | ✅ Có | |
| 11 | Inline editor nhỏ (label/annotation) | 🔁 **Input/textarea thường + validate** theo quy tắc key/value K8s — **không** thêm CodeMirror | Tránh 2 editor engine (bundle, keybinding lệch, bảo trì). Monaco chỉ cho YAML |
| 12 | Workspace config | ✅ **`.k8x/` trong repo manifest** | |
| 13 | Settings Sync v1 | ✅ Không — chỉ export/import | |
| 14 | Web/in-cluster mode | ✅ Ngoài năm đầu | Vẫn giữ adapter layer tách `ui/` khỏi Tauri API |
| 15 | Chip trong terminal | ✅ **xterm.js decorations** (cần spike) | Fallback DOM overlay nếu spike fail |
| 16 | Mirror `-f`/`-w` | ✅ Mặc định **OFF + suggest** | |
| 17 | CLI detect ở P2 | ✅ `kubectl`, alias `k`, `oc` (+ `kubecolor` nếu rẻ) | |

## C. Trước P3 (AI)

| # | Câu hỏi | Quyết định | Ghi chú |
|---|---|---|---|
| 18 | AI khi cài | ✅ **Tắt, opt-in** | |
| 19 | Provider mặc định | 🔁 **Không có provider mặc định** — wizard khi bật AI: chọn sẵn Ollama *nếu phát hiện đang chạy*; chọn cloud → màn hình đồng ý nêu rõ dữ liệu gửi đi | Model local nhỏ tool-calling kém → mặc định Ollama dễ gây trải nghiệm đầu tiên tệ |
| 20 | BYOM OpenAI-compatible | ⛔ **Bỏ — thay bởi #33** (model do agent của user chọn; k8x không gọi LLM) | 1 adapter phủ Ollama / vLLM / LM Studio / OpenRouter |
| 21 | Token budget/phiên chẩn đoán | 🔁 **150k mặc định, co theo context window của model**, chỉnh được trong settings | |
| 22 | Agent chạy theo lịch/trigger | ✅ Không ở v1 — chỉ chat | |

## D. Vận hành dev

| # | Câu hỏi | Quyết định | Ghi chú |
|---|---|---|---|
| 23 | Model rẻ benchmark | 🔁 `grok-code-fast`, `deepseek-v3.x`, `qwen3-coder` **+ Claude Haiku 5.5 làm mốc đối chứng** | Chọn theo chi phí / PR merge được trên 5–10 task thật (DEV-WORKFLOW §8) |
| 24 | Ngân sách AI/tháng | ⏭ Bỏ qua | Khuyến nghị vẫn đặt hard limit trên OpenRouter key + Anthropic Console |
| 25 | CI agent auto-fix | ✅ Chỉ comment | |
| 26 | Signed commits maintainer | 🔁 **Bắt buộc ngay**, ký bằng SSH key | `git config gpg.format ssh` + `user.signingkey` + `commit.gpgsign true`; đăng ký key "Signing" trên GitHub; bật "Require signed commits" trong branch protection |
| 27 | Plugin registry | ⏳ OCI lưu trữ + Artifact Hub discovery — làm ở P5 | |
| 28 | Gate thiết kế trước khi code (2026-11-11) | ✅ Mọi change còn phải code cần `feature.md` (+ `ui-ux.md` nếu chạm `ui/`) do OpenCode viết, **Claude review & tự duyệt** (`design-review.md`: `VERDICT: APPROVED` + `Reviewed-Commit`) rồi mới build code | Tránh code UI khi design chưa duyệt; doc nền `ui-shell.md` + `ipc-contract.md` viết trước. Chi tiết: `docs/agent/01-workflow.md` §Design gate, DEV-WORKFLOW §3.0 |
| 29 | k8x có ghi kubeconfig / `current-context` không? (2026-11-11) | ✅ **Không bao giờ sửa kubeconfig / `current-context` của user.** Mỗi activity/terminal gắn context riêng lúc mở; `kubectl config use-context` trong terminal chỉ được *phản ánh* (hiện lên UI, không thành state của app, không ghi đi đâu). File kubeconfig tạm per-session chứa credential (vd kubie-style cho terminal) **cần sửa đổi #29 qua Zone A + security-reviewer duyệt**, và phải: quyền chỉ owner (0600/ACL), thư mục riêng của app, xoá khi kết thúc session và khi khôi phục sau crash, không bao giờ log | UX-R1 UXR-1/2 (kubectx#12, Lens#8101: đổi context toàn cục gây thao tác nhầm cluster). Cơ chế pin context cho terminal chốt ở CS-10 (Zone A, security-reviewer) → xem #35 |
| 30 | Metrics pod ở phase nào? (2026-11-11) | 🔁 **Tách:** requests/limits/QoS/OOMKilled (kube API) vào **P1 CS-08**; usage hiện tại qua **metrics-server** kéo lên **P1 (CS-17)**; Prometheus (lịch sử, throttling) giữ **P2**. Mọi con số có nhãn nguồn + thời điểm, không trộn nguồn trong 1 số, thiếu dữ liệu hiện "—" + lý do | Maintainer: hiển thị resource pod ở Freelens (trộn kube API + Prometheus) không rõ ràng; kiểm tra trạng thái pod là việc hằng ngày. UX-R1 UXR-30. Thay đổi PLAN §6 (metrics P2 → một phần P1) |
| 31 | `http-body` trực tiếp + `unsafe` trong test? (2026-11-13) | ✅ **Duyệt** `http-body = "1.0"` làm dependency trực tiếp của `k8x-kube` (đã có sẵn trong `Cargo.lock` qua kube-client — không thêm crate mới) để đọc body lỗi 4xx/5xx có trần qua `Client::send` (CS-H1c 6A). **Cho phép `unsafe` chỉ trong file test** (vd `unsafe impl GlobalAlloc` đếm allocation để đo khuếch đại bộ nhớ), mỗi khối kèm `// SAFETY:`; code production vẫn **cấm** `unsafe` | Security review CS-17/CS-13a: kube `handle_api_errors` đọc body lỗi không trần trước khi `request_stream` trả về; test khuếch đại cần đo allocation thật. Maintainer duyệt 2026-11-13 |
| 32 | Evidence GUI trước bản demo? (2026-11-13) | ✅ **Tạm miễn** EVD thủ công (ảnh/video app thật) cho tới **bản demo đầu tiên**: merge vào `ai/cc/p1-integration` không cần EVD GUI; evidence tự động (log `just check`/`ui-check`/`guard`/`it` trên kind) vẫn bắt buộc. EVD GUI ghi `deferred (pre-demo)` và được gom chụp/quay trước demo / trước mọi PR lên `main` | Maintainer: "tạm thời sẽ không cần evd cho tới khi có bản demo đầu tiên". EVD cần người ngồi desktop, đang dồn ở mọi CS và không chặn việc tích hợp |
| 33 | AI trong k8x: tự viết agent hay dùng agent của user? (2026-11-13) | ✅ **Không tự viết agent trong app.** k8x dùng **agent có sẵn của user** (OpenCode, Claude Code, Codex, Gemini CLI…) và cung cấp: (1) **k8x MCP server** — nhóm *cluster tools* (get/list/describe/logs/events/usage/discovery; **read-only mặc định**, context pin per session; tool ghi về sau phải được **duyệt trong UI k8x** qua MCP elicitation; audit; output đánh dấu dữ liệu cluster là untrusted) và nhóm **app-control tools — cho agent điều khiển app**: mở activity/view, chọn context/namespace/pod, áp filter, mở logs/inspector/YAML, điều hướng, đọc "user đang nhìn gì" (resource), đi qua **command registry** (CS-16) của **instance app đang chạy**; app-control không bao giờ vượt quyền thao tác của user và hành động phá huỷ vẫn cần approval trong UI; transport: HTTP **chỉ localhost + token** gắn instance (stdio là bridge nối vào instance đó); (2) **agent skill pack** (runbook chẩn đoán CrashLoop/OOMKilled/Pending/ImagePull… + kỹ năng điều khiển app, dùng tool k8x MCP; `k8x skill install` cho Claude Code/OpenCode); (3) **giữ ACP host** để nhúng agent của user vào chat panel. **Bỏ/hoãn:** crate `k8x-agent` (agent loop, `LlmProvider`, rig spike), BYOM #20, RAG trong app, MCP client trong app (agent của user tự nối MCP khác). **Lộ trình:** CS-19 (MCP server: cluster tools read-only) + CS-20 (app-control tools + skill pack) **ngay sau P1, trước P2** | Maintainer 2026-11-13: "thay vì cố gắng build ai agent trong app thì sử dụng luôn các ai agent có sẵn của user … chỉ thêm cho nó mcp và ai agent skill", "giữ ACP host, MCP lên ngay sau P1", "cho phép ai agent điều khiển app thông qua skill và mcp". Agent ngoài tiến hoá nhanh hơn; bỏ giữ API key LLM/provider (giảm bề mặt bảo mật). Sửa ADR-004 (bỏ phần MCP client trong app), ADR-006 (bỏ), DECISIONS #3 (phần provider), #20 (bỏ) |
| 34 | Agent điều khiển app: phạm vi cluster + giao diện điều khiển (2026-11-13) | ✅ **Agent không được đổi cluster/context.** Mỗi agent (phiên MCP app-control / ACP) **gắn với đúng 1 window** của k8x và dùng **kube context của window đó**; chỉ user mới đổi context (picker / `Ctrl+Shift+K` / `:ctx`). Command registry (CS-16a): descriptor có `agentAllowed: boolean`; `workbench.switchContext` = `false` ⇒ source `agent` nhận `agentForbidden` trước cả khi đọc args (audit `args: null`). MCP cluster tools (CS-19) không nhận tham số context/cluster/kubeconfig — context lấy từ window đã gắn; window đổi context hay đóng thì phiên agent phải gắn lại (không tự đi theo). 📝 **Hướng CS-20 (chốt khi plan CS-20):** agent điều khiển app qua **chính giao diện lệnh kiểu kubectl trong terminal/CLI bar** mà user dùng (`get po -n x`, `describe pod y`, `logs y`, `:deploy`…) — cùng parser/grammar với CLI bar + `:` jump, ánh xạ vào registry (`cliEquivalent`), nên agent và user đi chung một đường, cùng guard; cờ `--context`/`--kubeconfig`/`--cluster` bị từ chối với agent | Maintainer 2026-11-13: "không cho switch cluster, mỗi agent gắn với 1 window và ăn kube context trên đó"; "việc điều khiển app tao nghĩ có thể thông qua tính năng tương tác ui/ux của kubectl trong terminal". Tránh agent nhảy sang cluster prod ngoài tầm mắt user; mỗi window là một ranh giới tin cậy. Bổ sung #33 |
| 35 | Terminal (CS-10) giữ pin context thế nào mà không vi phạm #29? (2026-11-13) | ✅ **Giữ pin context cho terminal, best-effort** (maintainer: "không bỏ pin context trong terminal"). Cơ chế: **overlay kubeconfig KHÔNG chứa credential**. Khi mở terminal, backend tạo 1 file overlay (JSON, từ struct riêng không có field clusters/users) chỉ có `current-context` + 1 entry `contexts[]` **cùng tên** context đang pin; cluster/user/extensions **copy nguyên văn** từ context cùng tên trong config gốc (IPC chỉ mang tên context + namespace; chỉ namespace được khác) — không bao giờ ghép cluster X với user Y. Shell chạy với `KUBECONFIG=<overlay><sep><danh sách kubeconfig gốc, hoặc đường dẫn mặc định đã resolve nếu user không đặt KUBECONFIG>` (`;` Windows, `:` Unix, chỉ đặt trên env của pty). Overlay chỉ hứng thay đổi `current-context`, sửa context đang pin và entry mới; **lệnh `kubectl config` nhắm vào entry định nghĩa trong file của user sẽ sửa file đó y như kubectl thường** (k8x tự nó không bao giờ ghi file đó). Pin là **best-effort** cho tool dùng client-go (kubectl/helm/k9s) trong shell giữ nguyên env: mất pin (overlay bị xoá, `unset current-context`, rc/direnv đổi KUBECONFIG, WSL) phải được **phát hiện và hiện trên UI**, không bao giờ quảng cáo là đảm bảo. Lưu trữ: thư mục local per-user của app (không Roaming; Linux ưu tiên `XDG_RUNTIME_DIR`), thư mục con per-instance + lock sống; chỉ dọn thư mục của instance đã chết; file tạo `create_new` + 0600 (Windows: ACL kế thừa của profile, có test), xoá khi session kết thúc; không log nội dung; đọc lại overlay chỉ lấy `current-context` + namespace (có trần kích thước), không thành state của app/window/agent (#29, #34). App không bao giờ copy credential vào overlay; user tự gõ `set-credentials` thì credential nằm trong overlay tới khi xoá. **File kubeconfig tạm chứa credential do k8x tạo vẫn bị cấm** trừ khi sửa #29. CS-11 port-forward dùng tham số `--context`/`--namespace`, không dùng overlay. Yêu cầu bắt buộc cho CS-10: `docs/vi/design/terminal-context-pin.md` | #29; UXR-1/2; security-reviewer 2026-11-13 (kubectl v1.37 kiểm thực tế). Ghi/xoá overlay ở module kubeconfig (Zone A) — security-reviewer bắt buộc khi merge CS-10 |
| 36 | Chất lượng UI: áp dụng pbakaus/impeccable thế nào? Icon dùng gì? (2026-11-13) | ✅ **Lấy nguyên tắc, không lấy tooling.** Nguyên tắc chọn lọc được viết lại theo k8x trong `docs/vi/design/ui-quality.md` + checklist cho agent `docs/agent/ui-quality-checklist.md` (designer/reviewer qwen kiểm mục `[doc]`, Claude kiểm `[code/EVD]`). **Không** cài/vendor skill, hooks, `npx impeccable`, binary hay catalog mạng (vi phạm "không dependency" + mô hình approval). **Icon: không dùng emoji/unicode glyph** (✦, 🔒, ⚠ …) — dùng inline SVG component viết bằng JSX trong repo, `aria-hidden`, kèm text label, không thư viện icon. 4 lỗ hổng UI hiện có (text nội dung không copy được, reduced-motion xoá phản hồi trạng thái, thiếu token `k8x-light`, scrollbar/selection/caret chưa theme) sửa ở change `cs-ui-q1` | Research `docs/vi/research/2026-11-13-impeccable.md`; security-reviewer APPROVE 2026-11-13 |
| 37 | Exec vào pod (CS-10b): bật feature `ws` của `kube`? Cổng agent cho terminal/exec? (2026-11-14) | ✅ **Duyệt** `kube` features `["runtime", "ws"]` (API exec của kube-rs chỉ có sau `ws`) — kéo thêm crate vào `Cargo.lock` (tokio-tungstenite/tungstenite và phụ thuộc của chúng); `cargo deny check` phải xanh, PR cần nhãn `integrity-ack`. Exec chỉ dùng connection của window (`state.connections[clusterId]`), không bao giờ current-context của kubeconfig; argv cố định (`sh`/`bash`), không bao giờ ghép chuỗi shell từ text user/cluster; không log URL/token exec. Exec có registry riêng `pod_exec_*`, trần **8 session/window, 16/process** (tách khỏi shell local); không confirm riêng cho cluster prod; container ephemeral không có trong picker. **Cổng A1 (bắt buộc trước CS-19/20):** `terminal_*` và `pod_exec_*` không bao giờ reachable từ MCP/ACP/agent hay webview không phải first-party — allow-list capability/app manifest tường minh + test | Maintainer 2026-11-14: "ok bật ws". Planner CS-10b (2fa9330): không có cách exec an toàn hơn mà không thêm dep; Q2–Q5 chốt theo mặc định của spec owner |

## E. Defer (chốt theo đề xuất)

| Chủ đề | Quyết định |
|---|---|
| ARM64 (Windows/Linux) | Không trong năm đầu |
| Git client / file explorer | Sau P2 |
| `k8x-daemon` | ≥ P5 |
| Multi-window | 🔁 **CÓ (đổi 2026-11-09, theo yêu cầu maintainer)** — tab dock/detach + **cửa sổ riêng per cluster xem song song**; 1 Rust core/process, N webview window; session (PTY/logs/pf/agent) sống trong Rust, đóng window không mất session. P1: dock zones (terminal đẩy sang sidebar); P2: pop-out; P3: window per cluster. Xem [`design/windowing-panels.md`](./design/windowing-panels.md) + PLAN ADR-010 |
| Exec | Connection manager theo cluster |
| Snapshot cache khởi động | P4, có TTL |
| Shim `k8x-kubectl` | Quyết sau khi đo |
| Secret hiển thị trên màn hình | Chỉ cảnh báo |
| Import skin kiểu k9s | Không ở v1 |
| SDK plugin | TypeScript trước |
