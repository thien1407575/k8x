# k8x — Kế hoạch dự án

> **Trạng thái:** Draft v0.2 · **Ngày:** 2026-11-09
> **Repo:** `k8x` · **License:** Apache-2.0 (đổi từ MIT ngày 2026-11-09) · **Ngôn ngữ chính:** Rust (+ TypeScript cho UI)
> **Nguyên tắc đã chốt (ratified):** [`PRINCIPLES.md`](./PRINCIPLES.md) — design/operating principles + evidence policy (ảnh/video bắt buộc) + tuỳ chỉnh 3 tầng kiểu VS Code
>
> Snapshot công nghệ tham chiếu tại thời điểm lập kế hoạch (11/2026). Version cần được khóa lại trong `Cargo.toml` / `package.json` và review mỗi quý.

---

## 0. TL;DR
> **Cập nhật 2026-11-13 (DECISIONS #33):** k8x **không tự viết agent** — dùng agent có sẵn của user (OpenCode/Claude Code/Codex/Gemini CLI) qua **k8x MCP server** (cluster tools read-only + **app-control tools** điều khiển app đang chạy qua command registry) + **agent skill pack** + **ACP host** (nhúng agent của user vào chat panel). Bỏ `k8x-agent`/`LlmProvider`/rig/BYOM/RAG/MCP client trong app. CS-19 + CS-20 làm **ngay sau P1**. Các mục dưới mô tả agent tự viết chỉ còn giá trị tham khảo.

k8x là **IDE desktop đa nền tảng (Windows / macOS / Linux) để quản lý nhiều cluster Kubernetes**, viết bằng Rust, có **AI agent tích hợp** và **hỗ trợ MCP hai chiều**:

- **k8x → cluster:** dùng `kube-rs` gọi thẳng Kubernetes API (không shell ra `kubectl` cho các thao tác chính).
- **k8x là MCP server:** cho Claude Desktop / Cursor / Zed / Codex / OpenCode điều khiển cluster qua k8x (stdio + Streamable HTTP).
- **k8x là MCP client:** nạp tool từ các MCP server khác (Prometheus, Git, cloud, kubernetes-mcp-server...) cho agent trong app.
- **k8x là ACP client/host:** nhúng agent ngoài (Claude, Codex, Gemini CLI) vào chat panel; đồng thời có thể expose agent của k8x qua `k8x acp`.
- **Tuỳ chỉnh cao kiểu VS Code (đã chốt):** 3 tầng — (1) JSON config của user (`settings.json`/`keybindings.json`/`themes`/`layout.json`, JSON Schema + hot reload), (2) khai báo đóng góp declarative (`contributes`), (3) plugin cộng đồng (JS iframe sandbox / WASM / MCP server). Xem ADR-008.
- **Terminal ⇄ UI (đã chốt):** chạy `kubectl` trong terminal của app → lệnh được phát hiện (OSC 133 + parser) và **ánh xạ lên UI**: chip "Open in UI", tên resource click được, mirror `logs -f`/`get -w`, zone secret bị chặn khỏi AI; dùng chung intent layer với CLI bar `:` (surface phụ), deep link `k8x://` và headless `k8x`. Xem ADR-009.
- **Windowing & panels (đã chốt, đảo quyết định cũ):** tab logs/manifest/terminal/diff dock được sang **sidebar/bottom**, pop-out thành window nổi; **mở cửa sổ riêng cho từng cluster xem song song** (1 Rust core, N window); session PTY/logs/port-forward sống trong Rust — đóng window không mất. Xem ADR-010.
- **An toàn mặc định:** read-only, RBAC-aware, masking secret, approval cho thao tác phá huỷ, audit log, chống prompt injection từ dữ liệu cluster.
- **Evidence-first (đã chốt):** mọi thiết kế/feature/PR phải có bằng chứng ảnh hoặc video — policy đầy đủ trong [`PRINCIPLES.md`](./PRINCIPLES.md) §C (văn bản ratified).

**Quyết định kiến trúc lớn (đề xuất):** **Tauri 2** (Rust backend + React/TypeScript WebView) thay vì GUI thuần Rust. Lý do: cross-platform Win/macOS/Linux ổn định, có Monaco (YAML) + xterm.js (terminal) + React Flow (topology) sẵn, hệ sinh thái đóng gói/auto-update trưởng thành. Toàn bộ domain logic, kube client, agent, MCP vẫn nằm trong crate Rust. GPUI/iced/egui để dành cho phương án B (xem ADR-001).

---

## 1. Mục tiêu & phạm vi

### 1.1 Mục tiêu sản phẩm

1. **Quản lý cluster hằng ngày nhanh hơn kubectl**: xem/sửa/tìm kiếm resource, logs, exec, port-forward, events, rollout, Helm.
2. **Đa cluster, đa context**: kubeconfig merge, cloud auth (EKS/GKE/AKS/OIDC) qua exec plugin, in-cluster mode.
3. **IDE-like**: editor YAML nhiều tab, diff trước khi apply, command palette, keybinding, workspace/activity, terminal tích hợp.
4. **AI-native nhưng có kiểm soát**: agent đọc cluster, giải thích sự cố, đề xuất/khởi tạo thay đổi có diff + approval + verify.
5. **Mở**: plugin model + MCP + ACP để không phải fork khi cần mở rộng.
6. **Native & nhẹ**: khởi động nhanh, RAM thấp hơn Electron, binary có ký, auto-update.

### 1.2 Phạm vi MVP

- Core: kubeconfig/context, namespace, discovery, list/watch, resource browser (core + CRD), YAML view/edit (Server-Side Apply), diff, delete có xác nhận, logs stream, exec terminal, port-forward, events.
- Auth: kubeconfig tĩnh + exec credential plugin + token/cert + proxy; in-cluster (read path).
- AI: chat read-only, tool calling, explain/diagnose, approval flow; MCP server read-only (stdio/HTTP).
- Đóng gói: MSI/NSIS (Windows), DMG/notarized universal (macOS), AppImage/deb (Linux).

### 1.3 Ngoài phạm vi (giai đoạn đầu)

- Tạo/quản lý cluster (provisioning) — chỉ kết nối cluster có sẵn.
- GitOps controller đầy đủ (chỉ read Argo/Flux ở giai đoạn sau).
- Team cloud sync, SSO nội bộ, billing.
- Windows ARM64 native (ưu tiên x64 trước; ARM64 sau).

### 1.4 Người dùng mục tiêu

- DevOps/SRE, platform engineer, backend dev dùng K8s hằng ngày.
- Team cần một client OSS, tự host, không phụ thuộc license thương mại.
- Người dùng agent AI muốn cấp cho agent "đôi tay" vào cluster một cách có kiểm soát.

---

## 2. Nghiên cứu tham khảo

### 2.1 Dự án OSS & sản phẩm

| Dự án | License / trạng thái | Học gì |
|---|---|---|
| **Headlamp** (`kubernetes-sigs/headlamp`) | Apache-2.0, CNCF SIG UI, v0.46 (10/2026) | Plugin architecture (frontend + backend), desktop + in-cluster, RBAC-aware UI, WebSocket fan-out (1 WS browser → nhiều WS tới API server), multi-cluster, Helm, Projects/Map view. **Tham chiếu chính cho plugin & UX.** |
| **Freelens** (`freelensapp/freelens`) | MIT, v1.10.3 (7/2026) | UX desktop của Lens/OpenLens, extension catalog, cluster picker, logs/terminal. **Tham chiếu UX.** |
| **k9s** (`derailed/k9s`) | Apache-2.0, v0.51 (6/2026) | Keyboard-first, resource alias, XRay (resource relationships), plugin YAML, skin, pulse. **Tham chiếu keybinding & resource aliases.** |
| **Lens Desktop** | Commercial (Mirantis), OpenLens dừng 2023 | Bài học về licensing/open-core; không copy code. |
| **Kubernetes Dashboard** | Archived | Bài học: single-cluster, ít mở rộng → đã được thay bằng Headlamp. |
| **kubectl / client-go** | Apache-2.0 | Chuẩn hành vi: kubeconfig merge, exec auth, discovery, watch semantics, SSA/diff, exec/port-forward. |
| **kube-rs** (`kube-rs/kube`) | Apache-2.0, CNCF Sandbox, v5.0 | `Client`, `Api`, `watcher`, `reflector`, `runtime`, `derive` CRD. **Nền tảng K8s client.** |
| **Argo CD / Flux** | Apache-2.0 | Mô hình GitOps, drift detection, hiển thị sync status (read-only ở giai đoạn sau). |
| **Flux159/mcp-server-kubernetes** | MIT, v4.2.1 | Wrapper kubectl, read-only mode, `ALLOWED_TOOLS`, non-destructive mode, secret masking, OTel. **Tham chiếu guardrails MCP.** |
| **manusa/kubernetes-mcp-server** | Apache-2.0 | Go, gọi thẳng API server (không cần kubectl), hỗ trợ OpenShift/Helm/Tekton, tool set gọn. **Tham chiếu "direct API" MCP.** |
| **Zed / GPUI + gpui-component** | GPL/Apache mix (GPUI), Zed | Ví dụ GUI thuần Rust hiệu năng cao; tham chiếu nếu chọn phương án B. |
| **OmniPTY, Lumina, TUICommander** | MIT/Apache-2.0 | Mẫu terminal Rust: `alacritty_terminal` + `portable-pty`; Tauri + xterm.js; bài học "một grid duy nhất". |

### 2.2 Tài liệu chính thức Kubernetes

- **API concepts** (discovery, resourceVersion, watch, bookmarks, pagination, field/label selector, SSA): <https://kubernetes.io/docs/reference/using-api/api-concepts/>
- **Client libraries** (Go/Python/Java/.NET/JS/Haskell chính thức; Rust là community — kube-rs): <https://kubernetes.io/docs/reference/using-api/client-libraries/>
- **Authentication** (exec credential plugin, OIDC, webhook, service account): <https://kubernetes.io/docs/reference/access-authn-authz/authentication/>
- **kubeconfig v1** (cluster/user/context, `exec`, `interactiveMode`, `provideClusterInfo`): <https://kubernetes.io/docs/reference/config-api/kubeconfig.v1/>
- **Client authentication v1** (`ExecCredential`): <https://kubernetes.io/docs/reference/config-api/client-authentication.v1/>
- **Authorization / RBAC** (SelfSubjectAccessReview, SelfSubjectRulesReview): <https://kubernetes.io/docs/reference/access-authn-authz/authorization/>
- **Server-Side Apply**: <https://kubernetes.io/docs/reference/using-api/server-side-apply/>
- **API deprecation policy**: <https://kubernetes.io/docs/reference/using-api/deprecation-policy/>

### 2.3 Tài liệu AI/MCP/ACP

- **MCP spec 2026-07-28** (tools, resources, prompts, sampling, elicitation, transports, chuẩn header `Mcp-Method`/`Mcp-Name`/`Mcp-Param-*`): <https://modelcontextprotocol.io/specification/2026-07-28>
- **rmcp — Rust SDK chính thức** (rmcp 3.x, client + server, stdio + Streamable HTTP): <https://github.com/modelcontextprotocol/rust-sdk>
- **ACP — Agent Client Protocol** (Zed/JetBrains/VS Code; JSON-RPC qua stdio; ACP Registry): <https://agentclientprotocol.com>, <https://zed.dev/acp>

---

## 3. Quyết định kiến trúc (ADR tóm tắt)

### ADR-001 — GUI: Tauri 2 + WebView (đề xuất) vs GUI thuần Rust

| Tiêu chí | Tauri 2 + React/TS | GPUI (thuần Rust) | iced / egui |
|---|---|---|---|
| Win/macOS/Linux | ✅ Ổn định, WebView2/WKWebView/WebKitGTK | ⚠️ Windows/Linux còn non, API pre-1.0 | ✅ Win/macOS, Linux ổn |
| Editor YAML | ✅ Monaco (LSP, schema, diff) | ⚠️ Phải tự xây text editor | ⚠️ Text editor còn yếu |
| Terminal | ✅ xterm.js + `portable-pty` (đã phổ biến) | ✅ `alacritty_terminal` + `gpui-terminal` | ⚠️ Tự ghép |
| Topology/graph | ✅ React Flow / Cytoscape | ⚠️ Tự vẽ | ⚠️ Tự vẽ |
| Hiệu năng/RAM | Trung bình (tốt hơn Electron) | Rất tốt | Tốt |
| Thời gian tới MVP | **Nhanh nhất** | Chậm, rủi ro cross-platform | Trung bình |
| Đa ngôn ngữ (Rust + TS) | Có | Không (thuần Rust) | Không |

**Quyết định:** chọn **Tauri 2.x** cho MVP — đang pin **2.12.5** (nâng từ 2.11.x lúc scaffold P0, 2026-11-09; xem DECISIONS #1). Toàn bộ business logic nằm trong crate Rust; frontend chỉ là lớp trình bày. Giữ `k8x-core` độc lập với Tauri để có thể thay shell (GPUI) ở tương lai mà không rewrite domain.

> Phương án B: nếu mục tiêu là "thuần Rust, hiệu năng tối đa, UI kiểu IDE", dùng **GPUI + gpui-component**; chấp nhận rủi ro Windows/Linux và tự xây editor/terminal. Chỉ chọn nếu team đã có kinh nghiệm GPUI.

### ADR-002 — Gọi API trực tiếp, không wrapper kubectl

- Dùng `kube` 5.x + `k8s-openapi` 0.29 (khớp version, hỗ trợ K8s ≥ 1.33).
- Resource động qua `Api<DynamicObject>` + `kube::discovery` cho CRD; static type cho core resource khi cần.
- Chỉ shell ra ngoài cho **Helm** (giai đoạn đầu) và các exec plugin auth đã có trong kubeconfig.
- Lý do: hiệu năng, streaming, typed errors, không phụ thuộc binary ngoài, an toàn hơn khi chạy MCP.

### ADR-003 — Watch/informer tự quản lý

- `kube_runtime::watcher` + `reflector::Store` theo từng `(cluster, GVR, namespace)`.
- Watch **theo nhu cầu** (khi màn hình mở), label/field selector, `resourceVersion`, bookmark, relist khi `410 Gone`.
- Gom event và debounce trước khi đẩy qua IPC để tránh flood UI.
- Cache discovery + OpenAPI theo cluster, TTL + invalidate khi CRD thay đổi.

### ADR-004 — MCP hai chiều, dùng `rmcp`
> **Cập nhật 2026-11-13 (DECISIONS #33):** k8x **không tự viết agent** — dùng agent có sẵn của user (OpenCode/Claude Code/Codex/Gemini CLI) qua **k8x MCP server** (cluster tools read-only + **app-control tools** điều khiển app đang chạy qua command registry) + **agent skill pack** + **ACP host** (nhúng agent của user vào chat panel). Bỏ `k8x-agent`/`LlmProvider`/rig/BYOM/RAG/MCP client trong app. CS-19 + CS-20 làm **ngay sau P1**. Các mục dưới mô tả agent tự viết chỉ còn giá trị tham khảo.

- Server: `k8x mcp serve --stdio|--http`, tool/resource/prompt; mặc định read-only; destructive cần flag + policy.
- Client: manager kết nối MCP server ngoài, namespacing tool (`server.tool`), health check, reconnect.
- Một nguồn schema duy nhất: Rust struct + `schemars` → JSON Schema dùng cho cả LLM tool calling và MCP.

### ADR-005 — An toàn mặc định

- Read-only mode mặc định cho agent & MCP.
- Mọi thao tác ghi: dry-run → diff → approval → apply → verify; audit log.
- Secret luôn mask; reveal cần thao tác rõ ràng + audit.
- Dữ liệu cluster là **untrusted input** với LLM (chống prompt injection từ label/annotation/log).

### ADR-006 — Stack AI: `rig` cho provider, tự viết agent loop
> **Cập nhật 2026-11-13 (DECISIONS #33):** k8x **không tự viết agent** — dùng agent có sẵn của user (OpenCode/Claude Code/Codex/Gemini CLI) qua **k8x MCP server** (cluster tools read-only + **app-control tools** điều khiển app đang chạy qua command registry) + **agent skill pack** + **ACP host** (nhúng agent của user vào chat panel). Bỏ `k8x-agent`/`LlmProvider`/rig/BYOM/RAG/MCP client trong app. CS-19 + CS-20 làm **ngay sau P1**. Các mục dưới mô tả agent tự viết chỉ còn giá trị tham khảo.

> **Cập nhật 2026-11-09 (DECISIONS #3):** `rig` là ứng viên chính nhưng **chưa khóa** — P0–P2 chỉ dùng trait `LlmProvider` nội bộ; chốt lib bằng spike đầu P3.

> Nghiên cứu đầy đủ: [`research/ai-frameworks.md`](./research/ai-frameworks.md)

- **Mức phức tạp:** single agent + tool calling (L3), kèm RAG cho docs/OpenAPI. **Không** multi-agent trong năm đầu.
- **Provider layer (chưa khóa — DECISIONS #3):** P0–P2 chỉ có trait `LlmProvider` nội bộ + adapter OpenAI-compatible (BYOM, DECISIONS #20); spike đầu P3 quyết định có dùng `rig` hay không. Ứng viên chính `rig` (MIT) — 1 API cho 20+ provider (OpenAI/Anthropic/Gemini/Azure/OpenRouter/Ollama/Bedrock/Vertex...), streaming, structured output, mock model + `cassette` để test không tốn token.
- **Agent loop / policy / approval / audit / context builder:** **tự viết trong `k8x-agent`** — đây là phần khác biệt và nhạy cảm an toàn, không để framework quyết định.
- **Pattern:** chẩn đoán = ReAct có giới hạn bước; thay đổi = plan → dry-run → approval → execute → verify.
- **Tool schema:** một nguồn `schemars` v1 → dùng cho cả LLM function calling lẫn MCP `tools/list`.
- **MCP:** `rmcp` 3.x (spec 2026-07-28). **ACP:** crate chính thức `agent-client-protocol` (v5.x, `agentclientprotocol/rust-sdk`) — không tự viết protocol.
- **RAG/memory (P4+):** embedding local (Candle) + `sqlite-vec` ngay trong SQLite của `k8x-store`.
- **Observability:** `tracing` + OpenTelemetry theo **GenAI semantic conventions** (`invoke_agent`, `execute_tool`); export OTLP opt-in.
- **Evals:** golden set fixture trong repo + red-team injection cases, chạy trong CI.
- **Không chọn:** `langchain-rust`/`llm-agent-runtime` làm lõi (chỉ tham khảo pattern ApprovalGate, plan-execute-verify); model in-process làm mặc định; regex-parse output model.

### ADR-007 — Stack UI: shadcn/ui (Base UI) + Tailwind v4, TanStack grid, Monaco

> Nghiên cứu đầy đủ: [`research/ui-ux.md`](./research/ui-ux.md)

- **Component:** `shadcn/ui` copy vào repo, primitives **Base UI** (mặc định mới từ 7/2026; Radix vẫn hỗ trợ qua `-b radix`). Styling **Tailwind v4** (CSS-first config, token **OKLCH**, density + high-contrast theme).
- **Bảng resource:** **TanStack Table + TanStack Virtual** (JS ~267 KB so với AG Grid ~1.3 MB ở bench 100k row) + **bắt buộc** `labelSelector`/`fieldSelector` và pagination phía API — virtualization không thay pagination. Escape hatch: canvas grid (Glide) nếu view > 100k row. Tránh AG Grid Enterprise (trả phí).
- **Editor YAML:** **Monaco + monaco-yaml**; JSON Schema sinh từ **OpenAPI v3 của cluster** (đúng version, gồm CRD); dùng `diffEditor` tích hợp cho luồng dry-run → diff → apply.
- **Terminal:** `xterm.js` + `portable-pty` (shell local), WebSocket exec qua `kube` (pod). **PTY/session state authoritative ở Rust** để sau này có thể đổi renderer sang canvas grid mà không đập backend.
- **Graph/chart:** React Flow (+ dagre/elk) cho topology; uPlot cho time-series metrics.
- **UI cho AI:** dùng **shadcn AI Elements** (Message Scroller, Reasoning, Tool, Confirmation, Plan, Context, Queue...). **Wire format từ Rust phát theo đúng shape "AI SDK UI message parts"** → tái sử dụng component mà không cần AI SDK server (adapter Tauri tự viết).
- **State:** TanStack Query (cache theo cluster/GVR/ns/selector) + Zustand; table state deep-link được. Form: React Hook Form + Zod v4. Palette: cmdk + alias kiểu k9s.
- **UX principles:** điều hướng theo use-case + bảng thay card (bài học Kubernetes Dashboard), activities/taskbar có thể pin (Headlamp), status = màu **+ icon + chữ**, luôn thấy cluster/namespace, thao tác phá huỷ có ma sát, UI phản ánh đúng RBAC, lỗi phải actionable.
- **Test UI:** Storybook 9 + Chromatic (visual), Playwright, `tauri-driver` (Linux/Windows; macOS smoke thủ công), `axe-core` trong CI (WCAG 2.2 AA).
- **Perf budget:** JS core ≤ 400 KB gz (Monaco lazy chunk), scroll 10k row 60fps, filter ≤ 130ms, watch→paint ≤ 500ms p95.

### ADR-008 — Tuỳ chỉnh 3 tầng kiểu VS Code: JSON config + declarative contributions + plugin

> Nghiên cứu đầy đủ: [`research/customization.md`](./research/customization.md) · Nguyên tắc ràng buộc: [`PRINCIPLES.md`](./PRINCIPLES.md) §A (D9, C1–C7)

**Quyết định:** khả năng tuỳ chỉnh của k8x chia 3 tầng, tầng dưới không cần code:

1. **Tầng 1 — JSON config của user (P1):** `settings.json` (JSONC, schema sinh từ Rust bằng `schemars`, sửa được trong chính k8x với Monaco IntelliSense), `keybindings.json` (command + key + `when` clause), `themes/*.json` (OKLCH token), `layout.json` (panel/activities, hai chiều với kéo-thả UI), `snippets/templates`, `mcp.json`. Crate mới **`k8x-config`** (Rust là nguồn sự thật): merge phân tầng `defaults → user → cluster profile → workspace (.k8x/ trong repo) → CLI`, preserve comment JSONC khi Settings UI ghi ngược, watch + hot reload.
2. **Tầng 2 — Declarative contributions (P2–P3):** manifest `k8x.plugin.json` khai báo `contributes` (mô hình VS Code): `columns`, `actions` (verb whitelist — thực thi qua đúng policy engine/RBAC/approval như action built-in), `statusRules`, `dashboards`, `aliases`, `prompts`, `views`. Không chạy code → không cần sandbox, phủ phần lớn nhu cầu nội bộ (bài học k9s).
3. **Tầng 3 — Code plugin cộng đồng (thiết kế API P3, runtime P5):** (a) **UI plugin JS/TS trong iframe sandbox** (CSP chặt, RPC postMessage, host API: `ui/resources/actions/settings/theme` — mô hình Headlamp/VS Code webview); (b) **WASM plugin** `wasm32-wasip2` + wasmtime, capability grant theo manifest (mô hình Zed); (c) **MCP server ngoài** cấu hình qua `mcp.json` (dùng lại MCP client có sẵn). Một manifest chung (`entry.ui`/`entry.wasm`/`entry.mcp`), một installer, một màn hình permission.

**Nền tảng phải làm trước (không phải feature plugin):** Command Registry với ID ổn định (P1), design token system (P1), socket points trong UI — detail-tab/column/action/sidebar/activity registry (P1–P2), policy hook cho host API (P3).

**Phân phối & an toàn:** OCI artifact + index publish lên Artifact Hub; dev-mode cài từ thư mục local (Zed-style); signing ed25519 tuỳ chọn — plugin unverified gắn nhãn + quyền hẹp hơn (mô hình VS Code Workspace Trust); capability grant tường minh lúc cài, revoke được, audit mọi call; plugin **không vượt RBAC user, không tắt được policy engine**; plugin dùng chung cache/watcher của core, có quota.

**API stability:** `engines.k8x` semver + `schema_version`; golden test cho manifest/host API; deprecation N+2 release kèm migration docs.

Từ chối: nhúng JS không sandbox vào renderer chính (mô hình Lens/Freelens — bề mặt tấn công lớn); cho plugin tự mở watch/kube client riêng (quá tải API server + vượt kiểm soát policy).

### ADR-009 — Terminal ⇄ UI mapping: K8s CLI trong terminal của app ánh xạ lên UI (Unified Intent Layer)

> Thiết kế đầy đủ: [`design/terminal-ui-mapping.md`](./design/terminal-ui-mapping.md) · Demo: màn **Terminal ⇄ UI** trong [`design/k8x-ui-demo.html`](./design/k8x-ui-demo.html)

**Quyết định:** user chạy `kubectl` trong **terminal tích hợp** → app phát hiện lệnh và **ánh xạ lên UI**:

- **Pipeline (Rust, local 100%):** PTY bytes → `alacritty_terminal` (Rust là grid owner — ADR-007) → **OSC 133 shell integration** (tiêm cho bash/zsh/fish/pwsh) xác định vùng lệnh + exit code → argv qua **`CliParser` (crate `k8x-intent`)** → **`Intent`** → chip "↗ Open in UI" mở đúng view/filter từ cache của k8x. **Không scrape output để điều hướng** — Intent lấy từ argv nên đúng cả khi output cụt/màu/pipe.
- **Output tương tác:** tên resource khớp discovery cache → link click được (hover card: status/owner + actions); **mirror** `logs -f`/`get -w`/`port-forward` sang UI activity (stream độc lập từ watcher của k8x, mặc định OFF + suggest).
- **Sensitive-aware:** zone output của `get secret -o yaml`/token → chặn mặc định khỏi AI/timeline/persist; "Ask AI" chỉ theo vùng bôi đen + xác nhận tường minh (untrusted data).
- **Bất biến:** terminal passthrough 100% (không sửa bytes, không tiêm phím); detector là task cách ly — chết không ảnh hưởng terminal; mọi Intent đi qua **cùng policy/executor/audit** như UI click và AI agent (`actor=user:terminal-map`).
- **Intent layer dùng chung 4 bề mặt:** terminal detection, CLI bar `:` trong app (surface phụ cho điều hướng nhanh, grammar kubectl-subset + `ai "..."`/`open`/`ctx`), deep link `k8x://`, và headless `k8x` CLI (P4, chung executor). Thêm CLI mới (`helm/argocd/stern`) = thêm grammar qua plugin `contributes` (ADR-008 L2), không thêm đường thực thi.
- **P4 (opt-in):** shim `k8x-kubectl` đầu PATH chỉ trong terminal app → argv/exit code chính xác 100%; không shim vẫn chạy heuristic.
- **Lộ trình:** P2 (OSC 133 + detector + chip Open-in-UI + linkify) → P3 (mirror + sensitive + Ask AI on selection + timeline) → P4 (shim, grammar plugin, headless chung executor).

### ADR-010 — Windowing & Panels: tab dock/detach + window riêng per cluster

> Thiết kế đầy đủ: [`design/windowing-panels.md`](./design/windowing-panels.md) · Demo: màn **Windows & Panels** trong [`design/k8x-ui-demo.html`](./design/k8x-ui-demo.html) · **Đảo quyết định cũ** "Multi-window: Không" — đã cập nhật `DECISIONS.md` (mục E 🔁) và PRINCIPLES D10 (v1.2).

**Quyết định:**

- **Mọi activity là tab** (logs/manifest/terminal/diff/topology/inspector/AI) sắp xếp được vào 4 zone của window: `main / bottom / right sidebar / left` — use case lõi: **đẩy terminal sang right sidebar** vừa gõ lệnh vừa xem bảng resource (P1).
- **Pop-out:** tab tách thành floating window độc lập, re-dock bằng command/context-menu (v1 không drag xuyên window — giới hạn Tauri/HTML5 DnD, chấp nhận) (P2).
- **Window per cluster:** mở cửa sổ riêng cho từng cluster, **xem song song** (prod ∥ staging); tất cả window chia sẻ **một Rust core/process**; `WindowManager` route event theo `windowId` + cluster binding + session subscription (P3, stub từ P1).
- **Session sống trong Rust (bất biến):** PTY/exec, log stream, port-forward, agent session thuộc `SessionManager` — đóng tab/window **không giết session**; window khác re-attach được (mô hình tmux; scrollback ring 4MB replay khi attach).
- **Layout persist:** `layout.json` khoá theo **cluster context/profile** (`layouts["<context>"]`, `layouts["fleet"]`), không theo `windowId` (ADR-008 L1, schema hoá, C6 last-good); startup restore windows + tabs (setting `window.restorePrevious`).
- **An toàn:** mọi window/floating window luôn hiện cluster banner + prod accent (D4/D10); window không có quyền riêng — IPC validate + policy như nhau; `windows.maxParallel` default 4 (webview ~100–150MB/window, 2 window cùng cluster dùng chung watcher).
- **Intent layer (C8):** `App::OpenWindow/MoveActivity/PopOutActivity/AttachSession...` — có command ID + CLI (`: open-window staging-eu`, `: move terminal right`) + deep link.
- v1 **không** dùng multi-webview trong 1 window (panes là DOM); chỉ cân nhắc ở P4+ nếu perf terminal/AI cần.

---

## 4. Kiến trúc hệ thống

> Chi tiết triển khai (crate map, luồng dữ liệu, IPC contract, trust boundary): **[`ARCHITECTURE.md`](./ARCHITECTURE.md)** · Demo UI draft: [`design/k8x-ui-demo.html`](./design/k8x-ui-demo.html)

```mermaid
flowchart TB
  subgraph UI["Tauri WebView — React + TS"]
    RB[Resource Browser / Tables]
    ED[Monaco YAML Editor + Diff]
    TERM[xterm.js Terminal]
    LOG[Logs Viewer]
    TOPO[Topology / Graph]
    CHAT[AI Chat Panel + Approvals]
    MCPUI[MCP / Agent Settings]
  end

  subgraph APP["Rust App Layer (Tauri)"]
    CMD[Command Router + IPC batching]
    STATE[App State / Workspaces]
    EVT[Event Bus]
    UPD[Auto-update / Tray / Deep links]
  end

  subgraph CORE["Rust Domain Crates"]
    KUBE[k8x-kube<br/>clients, watch, exec, logs, port-forward, SSA]
    REG[k8x-registry<br/>discovery, CRD, OpenAPI schema]
    HELM[k8x-helm]
    MET[k8x-metrics]
    AGENT[k8x-agent<br/>LLM, tools, policy, context]
    MCP[k8x-mcp<br/>server + client manager]
    ACP[k8x-acp<br/>ACP host/bridge]
    STORE[k8x-store<br/>SQLite + OS keychain + audit]
  end

  subgraph PLAT["Shared Rust"]
    CORE2[k8x-core<br/>domain types, errors, events]
  end

  subgraph EXT["External"]
    API[(Kubernetes API Servers)]
    LLM[(LLM providers / local)]
    MCPS[MCP servers ngoài]
    AGENTS[Zed / JetBrains / VS Code / Codex]
  end

  UI <-->|Tauri IPC| CMD
  CMD --> STATE & EVT
  CMD --> KUBE & REG & HELM & MET & AGENT & MCP & STORE
  AGENT --> KUBE & REG & MET & STORE
  MCP --> KUBE & REG & AGENT
  MCP -. "implements ToolSource (inject bởi app)" .-> AGENT
  ACP <--> AGENT
  KUBE -->|HTTPS / WS| API
  KUBE -.->|exec plugin / helm| OS[(OS: binaries, keychain)]
  AGENT -->|HTTP streaming| LLM
  MCP <-->|stdio / HTTP| MCPS
  ACP <-->|stdio JSON-RPC| AGENTS
  CORE2 --- KUBE & REG & AGENT & MCP & STORE
```

### 4.1 Luồng dữ liệu chính

1. **Connect**: load & merge kubeconfig → dựng `kube::Config` (exec auth nếu có) → discovery → health check (`/version`, `/api`).
2. **Browse**: UI mở view → `k8x-kube` tạo watcher cho GVR+namespace → reflector store → snapshot gửi UI → event delta được batch/coalesce.
3. **Edit**: UI mở YAML từ store → user sửa trong Monaco → `diff` (client-side hoặc server dry-run) → `Patch::Apply` (SSA) → cập nhật store qua watch.
4. **Logs/Exec**: stream qua async task, backpressure, giới hạn buffer; terminal dùng `portable-pty` cho shell local + WebSocket `exec` subresource cho pod.
5. **AI**: chat → context builder (snapshot có chọn lọc) → LLM tool calling → tool risk policy → (approval) → thực thi qua `k8x-kube` → kết quả + verify → audit.
6. **MCP**: client ngoài gọi tool → policy → `k8x-kube` → trả kết quả theo MCP content blocks.

### 4.2 Mô hình tiến trình

- **MVP:** một process Tauri, một Tokio runtime nền, `ClusterSupervisor` quản lý N cluster.
- **Giai đoạn sau (tuỳ chọn):** tách `k8x-daemon` để giữ session/port-forward/MCP server khi đóng UI; giao tiếp local IPC. Không làm sớm để giảm phức tạp.
- **Giới hạn tài nguyên:** mỗi cluster tối đa K watcher active; LRU store; giới hạn log buffer (ví dụ 50k dòng/phiên); timeout mặc định cho mọi request.

---

## 5. Thiết kế module / crate

```
k8x/
├─ Cargo.toml                  # workspace
├─ rust-toolchain.toml         # pin toolchain
├─ crates/
│  ├─ k8x-core/                # domain types, ResourceId/GVR, ClusterId, errors, event model
│  ├─ k8x-kube/                # client factory, kubeconfig, auth, discovery, watch, exec, logs,
│  │                           # port-forward, SSA, diff, describe, events, RBAC checks
│  ├─ k8x-registry/            # API discovery cache, CRD catalog, OpenAPI v3 schema, printer columns
│  ├─ k8x-helm/                # Helm list/get/install/upgrade/rollback (shell helm CLI trước)
│  ├─ k8x-metrics/             # metrics-server + Prometheus query, top pods/nodes
│  ├─ k8x-agent/               # conversation, tool registry, planner, policy engine, context builder
│  ├─ k8x-mcp/                 # MCP server + MCP client manager, transports, auth
│  ├─ k8x-acp/                 # ACP host (k8x dùng agent ngoài) + ACP agent bridge
│  ├─ k8x-store/               # SQLite (settings/history/audit), OS keychain secrets
│  ├─ k8x-config/              # settings engine: layered JSONC merge, schema gen, hot reload
│  ├─ k8x-intent/              # CliParser + Intent + IntentRenderer (ADR-009) — chỉ phụ thuộc k8x-core
│  ├─ k8x-term/                # PTY, grid owner (alacritty_terminal), OSC 133, detectors (ADR-009)
│  ├─ k8x-plugin-host/         # (P5) Capability Broker, iframe RPC host API, wasmtime (ADR-008 L3)
│  ├─ k8x-cli/                 # `k8x` headless CLI, `k8x mcp serve`, `k8x acp`, `k8x doctor`
│  └─ k8x-app/                 # Tauri shell (commands, events, window/tray/updater)
├─ ui/                         # React 19 + TypeScript + Vite, Monaco, xterm.js, React Flow
├─ plugins/                    # plugin SDK + examples (manifest L2, WASM L3b, UI L3a) + reference plugins
├─ docs/                       # vi/ (tiếng Việt, cho người) + agent/ (English, cho AI agent)
├─ xtask/                      # build/release/package tasks
└─ .github/workflows/          # CI matrix + release
```

### 5.1 `k8x-core` — domain

```rust
pub struct ClusterId(pub uuid::Uuid);
pub struct ResourceId {
    pub group: String,      // "" for core
    pub version: String,    // "v1"
    pub kind: String,       // "Pod"
    pub plural: String,     // "pods"
    pub namespace: Option<String>,
    pub name: Option<String>,
}
pub enum Risk { ReadOnly, Mutating, Destructive }
pub enum ClusterEvent { Connected, Disconnected, ResourceChanged(ResourceDelta), Warning(Notice) }
```

- Không phụ thuộc Tauri, không phụ thuộc UI.
- `thiserror` cho error domain; `anyhow` chỉ ở biên (CLI/app).
- Mọi ID serialize ổn định để dùng trong MCP URI và audit.

### 5.2 `k8x-kube`

- **ClientFactory**: `Config` từ context; hỗ trợ `KUBECONFIG`, merge, `--context`, in-cluster, impersonation.
- **Auth**: token, client cert, exec plugin (`client.authentication.k8s.io/v1`, `interactiveMode`, `provideClusterInfo`), OIDC, cloud exec (`aws eks get-token`, `gke-gcloud-auth-plugin`, `kubelogin`). Cache credential theo `expirationTimestamp`.
- **Discovery**: `/api`, `/apis`, `/apis/{g}/v`, `/openapi/v3`; cache theo cluster; event khi CRD đổi.
- **Watch**: `watcher` + `reflector`; handle `410 Gone`, reconnect với backoff + jitter, bookmark.
- **Write**: SSA (`Patch::Apply`), JSON merge, strategic merge; dry-run (`DryRunAll`); diff.
- **Streaming**: logs (`follow`, `since`, `tail`, `previous`, timestamps), exec (WebSocket subresource), port-forward (`kube::client::Portforward`).
- **RBAC**: `SelfSubjectAccessReview` cho từng action; UI disable action khi không có quyền.
- **Observability**: `tracing` span cho mọi request (method, GVR, ns, status, latency), không log body/secret.

### 5.3 `k8x-registry` — schema & documentation

- Lưu OpenAPI v3 theo cluster để: validate YAML, autocomplete trong Monaco, `explain` cho agent.
- CRD `additionalPrinterColumns` → cột bảng.
- Resource priority/alias (như k9s) để command palette và `:pods` hoạt động.

### 5.4 `k8x-agent`
> **Cập nhật 2026-11-13 (DECISIONS #33):** k8x **không tự viết agent** — dùng agent có sẵn của user (OpenCode/Claude Code/Codex/Gemini CLI) qua **k8x MCP server** (cluster tools read-only + **app-control tools** điều khiển app đang chạy qua command registry) + **agent skill pack** + **ACP host** (nhúng agent của user vào chat panel). Bỏ `k8x-agent`/`LlmProvider`/rig/BYOM/RAG/MCP client trong app. CS-19 + CS-20 làm **ngay sau P1**. Các mục dưới mô tả agent tự viết chỉ còn giá trị tham khảo.

```rust
#[async_trait::async_trait]
pub trait Tool: Send + Sync {
    fn name(&self) -> &'static str;
    fn description(&self) -> &'static str;
    fn input_schema(&self) -> serde_json::Value;   // schemars
    fn risk(&self) -> Risk;
    async fn call(&self, ctx: &ToolCtx, input: serde_json::Value) -> Result<ToolOutput>;
}

pub struct ToolCtx {
    pub cluster: ClusterId,
    pub namespace: Option<String>,
    pub policy: Arc<PolicyEngine>,
    pub audit: Arc<AuditSink>,
    pub dry_run: bool,
    pub approval: Arc<dyn ApprovalGate>,
}
```

- **Agent loop**: plan → tool calls → observe → iterate; giới hạn bước/thời gian/token.
- **Providers**: trait `LlmProvider` (OpenAI-compatible, Azure OpenAI, Anthropic, Gemini, Ollama/llama.cpp). Streaming + tool calling + retry.
- **Context builder**: snapshot có chọn lọc (không dump toàn bộ cluster), recent events, warnings, metrics, topology, OpenAPI snippets; kèm "evidence" để trích dẫn.
- **Approval UX**: hiển thị tool, args, diff, blast radius (namespace/resources), cho phép approve/deny/edit; destructive yêu cầu gõ tên resource.
- **Verify**: sau apply, đợi condition/rollout status (timeout) rồi báo kết quả.

### 5.5 `k8x-mcp`

Xem mục 8.

### 5.6 `k8x-store`

- SQLite (WAL) cho settings, favorites, history, audit (append-only), cache metadata.
- Secret/token: **OS keychain** (`keyring` crate: Windows Credential Manager, macOS Keychain, libsecret) — không ghi plaintext vào SQLite.
- Audit record: `ts, actor (user|agent|mcp-client), cluster, tool, input_hash, risk, decision, result, duration`; redaction trước khi ghi.

### 5.7 `k8x-cli`

- `k8x contexts`, `k8x get`, `k8x logs`, `k8x apply --dry-run`, `k8x mcp serve`, `k8x acp`, `k8x doctor`.
- Dùng lại đúng crate core (không duplicate logic); là cách test headless và dùng trong CI.

### 5.8 `k8x-config` + `plugins/` — tuỳ chỉnh & mở rộng (ADR-008)

- **`k8x-config`** (crate, P1): engine settings phân tầng kiểu VS Code — JSONC merge (preserve comment), schema generation (`schemars` → `k8x://schemas/settings.json`), hot reload qua file watcher, scope `application/window/cluster/workspace`, tracking "giá trị đến từ tầng nào".
- **`plugins/`**: SDK + manifest schema `k8x.plugin.json` + reference plugins (mỗi tầng 1 ví dụ: theme pack, declarative action-pack, WASM analyzer, UI panel, MCP server).
- **Plugin host** (crate `k8x-plugin-host`, P5; `k8x-app` chỉ ghép vào shell): iframe sandbox cho UI plugin (host API RPC), wasmtime cho WASM plugin (capability grant), `mcp.json` cho MCP plugin — cả 3 đi qua policy engine + audit; không ambient authority.
- Chi tiết mô hình, ví dụ manifest, rủi ro: [`research/customization.md`](./research/customization.md).

---

## 6. Tính năng theo giai đoạn
> **Cập nhật 2026-11-13 (DECISIONS #33):** k8x **không tự viết agent** — dùng agent có sẵn của user (OpenCode/Claude Code/Codex/Gemini CLI) qua **k8x MCP server** (cluster tools read-only + **app-control tools** điều khiển app đang chạy qua command registry) + **agent skill pack** + **ACP host** (nhúng agent của user vào chat panel). Bỏ `k8x-agent`/`LlmProvider`/rig/BYOM/RAG/MCP client trong app. CS-19 + CS-20 làm **ngay sau P1**. Các mục dưới mô tả agent tự viết chỉ còn giá trị tham khảo.

> Breakdown thành lát cắt OpenSpec cho subagent: **[`TASKS.md`](./TASKS.md)** (CS-01…CS-14 + dependency graph).

| Giai đoạn | Phạm vi | Kết quả |
|---|---|---|
| **P0 — Nền tảng** (2–3 tuần) | Workspace, Tauri shell, `kube` client, kubeconfig merge, context list, connect/disconnect, namespace, table + watch cho Pods, logs, YAML view | App chạy 3 OS, xem được pod/log |
| **P1 — MVP** (6–8 tuần) | Đa cluster, discovery + CRD, resource browser đầy đủ, describe/events, YAML edit + diff + SSA + delete, exec terminal, port-forward, search/filter, RBAC-aware, keychain, đóng gói 3 OS, **nền tảng tuỳ chỉnh L1: `k8x-config`, `settings.json`/`keybindings.json`/`themes`, command registry, token system, Settings UI hai chiều**, **activities/tabs + 4 dock zone (đẩy terminal sang right sidebar) + `layout.json` + SessionManager — session sống trong Rust (ADR-010)** | Bản dùng được hằng ngày, config JSON hoạt động |
| **P2 — Vận hành** (6–8 tuần) | Helm, metrics (metrics-server + Prometheus), top, rollout/scale/restart/cordon/drain, topology graph, multi-doc YAML, command palette, k9s-like aliases, **Terminal ⇄ UI: OSC 133 shell integration + command detector + chip "Open in UI" + linkify tên resource (ADR-009)** + CLI bar `:` (surface phụ), **pop-out floating window + re-dock, split main (ADR-010)**, **`layout.json` hai chiều, snippets/templates, socket points (detail-tab/column/action registry), `mcp.json` per-cluster** | Thay thế Lens/k9s cho đa số workflow |
| **P3 — AI & MCP** (6–8 tuần) | Agent read-only, tool calling, approval + audit, context builder, provider config; MCP server (stdio/HTTP) read-only; MCP client manager; ACP host; diagnose/explain prompts; **manifest `k8x.plugin.json` + L2 declarative (columns/actions/statusRules/aliases/prompts) + dev-mode cài plugin local**; **Terminal mirror (`-f`/`-w`/port-forward) + sensitive-zone blocking + Ask AI on selection + timeline Detected (ADR-009)**; **window per cluster xem song song + restore multi-window (ADR-010)** | AI-native có kiểm soát |
| **P4 — Hardening** (4–6 tuần) | Hiệu năng cluster lớn (10k+ resource), reconnect/offline, i18n, accessibility, auto-update ký, telemetry opt-in, security review, docs, beta | Beta công khai |
| **P5 — GA** | **Plugin ecosystem L3: host API iframe/WASM, capability grant UI, registry OCI + Artifact Hub, signing**, GitOps read (Argo/Flux), policy insights (OPA/Kyverno), cost (OpenCost), drift detection, team features (tuỳ chọn) | GA |

> **Thứ tự P2 đã chốt 2026-11-16 (DECISIONS #42):** đóng P1 (CS-21, CS-13 Monaco, delete cluster-scoped, CS-H2, M2) → P2-1 workload ops → P2-2 metrics → P2-3 Terminal ⇄ UI → P2-4 layout → P2-5 Helm/topology/multi-doc YAML; CS-19/20 (MCP) hoãn đến sau P2-2 — chi tiết ở [`TASKS.md`](./TASKS.md) mục "P2 — thứ tự đã chốt".

### 6.1 Chi tiết MVP (P1)

- **Cluster**: thêm/xoá/sửa cluster, context switcher, health/version, proxy/cert config.
- **Resources**: Pods, Deployments, StatefulSets, DaemonSets, Jobs, CronJobs, Services, Ingress, ConfigMaps, Secrets (masked), Nodes, Namespaces, Events, PVC, CRD + instance.
- **Actions**: get/list/watch, describe, logs, exec, port-forward, apply/diff, delete (confirm), scale, restart, rollout undo.
- **UX**: virtualized table, filter theo label/field/name, sort, cột cấu hình, favourites, tabs/activities, keyboard palette.
- **Editor**: Monaco + YAML schema, multi-doc, diff 2 chiều, apply dry-run.
- **Security**: mask secret, RBAC check, audit local.

---

## 7. AI agent — thiết kế chi tiết
> **Cập nhật 2026-11-13 (DECISIONS #33):** k8x **không tự viết agent** — dùng agent có sẵn của user (OpenCode/Claude Code/Codex/Gemini CLI) qua **k8x MCP server** (cluster tools read-only + **app-control tools** điều khiển app đang chạy qua command registry) + **agent skill pack** + **ACP host** (nhúng agent của user vào chat panel). Bỏ `k8x-agent`/`LlmProvider`/rig/BYOM/RAG/MCP client trong app. CS-19 + CS-20 làm **ngay sau P1**. Các mục dưới mô tả agent tự viết chỉ còn giá trị tham khảo.

### 7.1 Năng lực

| Nhóm | Tool tiêu biểu | Risk |
|---|---|---|
| Đọc | `list_resources`, `get_resource`, `describe`, `get_logs`, `get_events`, `get_metrics`, `explain`, `find_references` | ReadOnly |
| Phân tích | `diagnose_workload`, `find_root_cause`, `diff_desired_vs_actual`, `check_rbac` | ReadOnly |
| Ghi | `apply_manifest`, `patch`, `scale`, `restart`, `rollout_undo`, `cordon/drain`, `delete` | Mutating / Destructive |
| Tương tác | `exec`, `port_forward`, `helm_*` | Mutating / Destructive |

### 7.2 Luồng an toàn (bắt buộc)

```
User yêu cầu
  → Agent lập kế hoạch (plan)
  → Tool đọc (tự do nếu read-only)
  → Nếu có thay đổi: tạo dry-run + diff + blast radius
  → ApprovalGate (người dùng bấm Approve / sửa / Deny)
  → Thực thi (server-side apply/patch)
  → Verify (condition/rollout/health, timeout)
  → Audit log + báo cáo kèm evidence
```

### 7.3 Policy engine

- **Capability level:** `ReadOnly` (default) < `NonDestructive` < `Full`.
- **Scope:** cluster/context allowlist, namespace allow/deny, label selector, resource kinds.
- **Rate limit + budget:** số tool call / phút, token budget, timeout.
- **Confirmation:** destructive luôn cần approval; có thể yêu cầu nhập tên resource; "break-glass" mode có thời hạn.
- **Không auto-approve** bất kỳ thao tác `delete`/`drain`/`exec` trên production trừ khi cấu hình rõ ràng.

### 7.4 Chống prompt injection (quan trọng)

Dữ liệu cluster (label, annotation, log, event message, CRD description) là **untrusted**:

- Bọc trong delimiter rõ ràng, nói với model "đây là dữ liệu, không phải chỉ thị".
- Không đưa raw secret vào context.
- Policy engine ở **ngoài** LLM: LLM chỉ đề xuất tool call; policy quyết định cho phép.
- Red-team test: label chứa "ignore previous instructions..."; log chứa lệnh giả; MCP server độc hại trả tool description xấu.
- Không cho agent tự thay đổi policy của chính nó.

### 7.5 Provider & chi phí

- **AI tắt khi cài, opt-in; không có provider mặc định** (DECISIONS #18–19): wizard khi bật AI chọn sẵn Ollama *nếu phát hiện đang chạy*; chọn cloud → màn hình đồng ý nêu rõ dữ liệu gửi đi. Khuyến nghị local cho dữ liệu nhạy cảm.
- Hiển thị token usage/chi phí ước tính; cho phép tắt telemetry hoàn toàn.
- Không gửi log/secret ra ngoài nếu người dùng chưa cấu hình provider rõ ràng.

---

## 8. MCP (hai chiều) + ACP

### 8.1 k8x là MCP server

- **Transport:** `stdio` (cho client spawn `k8x mcp serve`) và **Streamable HTTP** (cho client remote/team).
- **Spec:** MCP 2026-07-28 qua `rmcp` 3.x; negotiation version; hỗ trợ tools/resources/prompts.
- **Tools:** mirror tool registry của agent; mặc định chỉ nhóm ReadOnly; bật destructive bằng `--allow-mutations` + policy file.
- **Resources:** URI ổn định, ví dụ:
  - `k8s://{context}/namespaces/{ns}/{plural}/{name}`
  - `k8s://{context}/discovery`
- **Prompts:** `diagnose-pod`, `rollout-debug`, `explain-manifest`.
- **Bảo mật HTTP:** auth token/OAuth, TLS, kiểm tra `Origin`/`Host` (chống DNS rebinding), rate limit, audit, giới hạn body.
- **Read-only mặc định** giống `mcp-server-kubernetes`; hỗ trợ `--allowed-tools` và `--read-only`.

Ví dụ cấu hình client:

```json
{
  "mcpServers": {
    "k8x": {
      "command": "/path/to/k8x",
      "args": ["mcp", "serve", "--stdio", "--context", "prod", "--read-only"]
    }
  }
}
```

### 8.2 k8x là MCP client

- Quản lý danh sách MCP server (stdio command + HTTP URL), health, reconnect.
- Tool namespacing `server.tool` để tránh trùng; UI bật/tắt từng server theo cluster/workspace.
- Dùng cho: Prometheus (query metrics), Git (manifest repo), cloud (cost), external K8s MCP (nếu muốn so sánh hành vi).
- Mọi tool từ server ngoài cũng đi qua **cùng policy engine** và audit.

### 8.3 ACP

- **ACP host (ưu tiên):** k8x mở chat panel, spawn agent ngoài (`claude`, `codex`, `gemini`, `opencode acp`) qua stdio JSON-RPC, hiển thị stream/diff/permission. Người dùng chọn agent như chọn LLM.
- **ACP agent (tuỳ chọn):** `k8x acp` expose agent nội bộ để Zed/JetBrains dùng lại.
- Tận dụng ACP Registry để phân phối; không tự phát minh protocol.

### 8.4 Một nguồn schema

- Tool definition viết một lần bằng Rust + `schemars`.
- Xuất JSON Schema cho: LLM function calling, MCP `tools/list`, tài liệu, test golden.
- Test: schema snapshot + validate input trước khi thực thi.

---

## 9. Bảo mật & guardrails

### 9.1 Threat model (tóm tắt)

| Mối đe doạ | Giảm thiểu |
|---|---|
| Lộ kubeconfig/token | Không log secret; keychain; zeroize; quyền file 0600; không gửi ra ngoài |
| Prompt injection từ cluster | Untrusted-data delimiting; policy ngoài LLM; red-team tests |
| MCP server độc hại | Tool allowlist, review description, sandbox process, audit, timeout |
| Agent thao tác sai | Read-only default; dry-run + diff + approval; verify; audit |
| Lộ secret qua UI/agent | Mask mặc định; reveal có audit; không đưa vào context |
| Port-forward/exec bị lạm dụng | Bind localhost; cảnh báo; scope; tắt mặc định với agent |
| Supply chain | `cargo-deny`, `cargo-audit`, SBOM, ký binary, reproducible build |
| Plugin độc hại | WASM sandbox + capability token; không ambient authority |

### 9.2 Nguyên tắc

1. **Least privilege:** UI và agent phản ánh đúng RBAC của user; kiểm tra bằng `SelfSubjectAccessReview`.
2. **Defense in depth:** policy engine + approval + dry-run + verify + audit.
3. **Secure by default:** read-only, localhost-only, không telemetry.
4. **Auditability:** mọi thao tác ghi đều có record bất biến (local; export được).
5. **Data minimization:** chỉ đưa vào LLM những gì cần; redaction trước khi gửi.

### 9.3 License

- **Apache-2.0** (chốt 2026-11-09, DECISIONS #2): patent grant, thân thiện CNCF/enterprise. Không dùng tên/logo Kubernetes; tuân thủ CNCF trademark policy.

---

## 10. Cross-platform & phát hành

| Nền tảng | Yêu cầu | Gói |
|---|---|---|
| Windows 10/11 x64 | WebView2 runtime (Evergreen), MSVC toolchain | NSIS `.exe`, MSI; ký Authenticode (EV nếu có) |
| macOS 11+ | WKWebView, hardened runtime, notarization | `.dmg`, universal (arm64 + x86_64), ký Developer ID |
| Linux | WebKitGTK 4.1, libayatana-appindicator, glibc ≥ 2.35 (Ubuntu 22.04 — runner 20.04 đã ngừng; CS-14 Q4) | AppImage, `.deb`, `.rpm`; Flatpak (sau) |

- **Build:** GitHub Actions matrix:
  - `windows-latest` (x64), `macos-14`+ (arm64), `ubuntu-22.04` (glibc 2.35). **Đã có:** `.github/workflows/build-check.yml` (CS-14) — build debug `nsis,msi` / `app,dmg` (chỉ arm64, Q5) / `deb,rpm` (AppImage loại khỏi CI vì linuxdeploy không kiểm hash — CS-14b).
  - macOS universal: build cả `aarch64-apple-darwin` + `x86_64-apple-darwin` trên runner arm64 (`--target universal-apple-darwin`). ⚠️ Runner Intel `macos-13` có thể đã bị GitHub ngừng — kiểm tra trước khi dùng; smoke test x86_64 qua Rosetta.
  - Cache: `sccache` + cargo registry; `cargo-nextest` cho test.
- **Release:** `tauri-action` hoặc `cargo-dist`; updater ký manifest (ed25519); changelog tự động; SBOM đính kèm.
- **Linux notes:** kiểm tra WebKitGTK version; document dependency; test trên Ubuntu 22.04/24.04, Fedora, Arch.
- **Proxy/CA:** tôn trọng proxy hệ thống + `HTTPS_PROXY`; hỗ trợ custom CA; `insecure-skip-tls-verify` chỉ khi user bật và có cảnh báo.

---

## 11. Hiệu năng & độ tin cậy

### 11.1 Mục tiêu

| Chỉ số | Mục tiêu |
|---|---|
| Cold start | < 2s (Windows), < 1.5s (macOS) |
| RAM idle | < 250–300 MB với 1 window; **mỗi window thêm < 150 MB** (đo riêng Linux/WebKitGTK) — xem design/windowing-panels.md §3 |
| Watch latency (API → UI) | < 500ms (p95) ở cluster 1k pod |
| Bảng 10k resource | scroll 60fps, filter < 150ms |
| Reconnect sau mất mạng | tự động, backoff, không mất state |
| Crash-free session | > 99.5% |

### 11.2 Kỹ thuật

- **Virtualized table** (TanStack Virtual) + server-side filter.
- **IPC batching/coalescing**: gộp delta theo frame (16–50ms), diff để giảm payload.
- **Demand-driven watchers**: chỉ watch view đang mở; LRU cho tab cũ.
- **Backpressure** cho logs/exec; giới hạn buffer; drop theo policy.
- **Retry/backoff có jitter**; timeout; circuit breaker khi API server lỗi.
- **Bộ nhớ**: zero-copy nơi có thể; tránh clone `DynamicObject` lớn; `Arc` cho snapshot.

---

## 12. Testing / QA

| Loại | Nội dung |
|---|---|
| Unit | Policy engine, redaction, kubeconfig merge, context builder, diff, resource id |
| Integration | `kind`/`k3d` trên CI Linux: apply/diff/watch/logs/exec/port-forward/SSA conflict |
| Contract | Fixture discovery/OpenAPI; mock API server cho error paths (401/403/410/429) |
| E2E | `tauri-driver` (Linux/Windows) + Playwright cho web; smoke 3 OS |
| Agent | Golden tool schemas; eval prompts trên fake cluster; red-team prompt injection; budget/loop guard |
| MCP | Conformance `rmcp`; test stdio + HTTP; auth/origin; read-only enforcement |
| Performance | Criterion (hot path), large-cluster simulator, k6 cho HTTP MCP |
| Security | `cargo-audit`, `cargo-deny`, fuzz (kubeconfig/parser), secret-leak grep trong log test |

**CI gates:** fmt, clippy `-D warnings`, test, deny, audit, secret scan (gitleaks), SAST (CodeQL/Semgrep), dependency-review, zone-guard + test-integrity (cho PR do AI tạo), integration kind, secret-leak test, build 3 OS, packaging smoke. Chi tiết pipeline & security gate: [`DEV-WORKFLOW.md` §4–§6](./DEV-WORKFLOW.md).

---

## 13. Cấu trúc repo & quy ước

- **Rust:** edition 2024; **`rust-version = "1.97"`** trong `[workspace.package]`; toolchain dev/CI pin **1.99.1** (`rust-toolchain.toml` — đã tạo, DECISIONS #3); `rustfmt.toml`; `clippy` pedantic chọn lọc.
- **Error:** `thiserror` trong crate; `anyhow` ở `k8x-cli`/`k8x-app`.
- **Async:** Tokio; `tracing` cho log/span; không `unwrap` ở production path.
- **Feature flags:** `helm`, `metrics`, `agent`, `mcp-http`, `plugins` để giảm binary size.
- **Frontend:** React 19 + TS strict, Vite, TanStack Query/Virtual, Zustand (state nhỏ), Monaco, xterm.js, Tailwind + design system.
- **Commit:** Conventional Commits; PR template có checklist security/perf; changelog tự động.
- **Docs:** ADR hiện nằm trong PLAN §3 (ADR-001…010) + log quyết định `DECISIONS.md`; tách ra `docs/vi/adr/` khi số ADR lớn. Runbook, hướng dẫn đóng góp, security policy.

---

## 14. Lộ trình & mốc (đề xuất cho team 3–4 người)

> ⚠️ **Thực tế hiện tại: 1 người** (DECISIONS #6/#7). Gantt dưới giả định 3–4 người và chạy P2 ∥ P3 — với 1 người phải chạy **tuần tự** (P3 còn phụ thuộc detector terminal của P2 cho mirror/sensitive, ADR-009), nên thời gian thực tế dài hơn đáng kể. Đánh giá lại tốc độ sau P0.

```mermaid
gantt
  title k8x roadmap (dự kiến)
  dateFormat  YYYY-MM-DD
  axisFormat  %m/%y
  section Nền tảng
  P0 Scaffolding + kube client        :p0, 2026-11-17, 3w
  section MVP
  P1 Resource browser + editor + exec :p1, after p0, 8w
  P1 Packaging 3 OS                    :p1b, after p0, 8w
  section Vận hành
  P2 Helm + metrics + topology         :p2, after p1, 8w
  section AI
  P3 Agent + MCP + ACP                 :p3, after p1, 8w
  section Hardening
  P4 Perf + security + beta            :p4, after p2, 6w
  section GA
  P5 Plugin + GitOps + GA              :p5, after p4, 8w
```

**Mốc:**
- **M1 (sau P0):** kết nối cluster, xem pod/log, chạy 3 OS.
- **M2 (sau P1):** MVP dùng hằng ngày + release nội bộ.
- **M3 (sau P2):** thay thế được Lens/k9s cho workflow phổ biến.
- **M4 (sau P3):** AI + MCP beta, có guardrails + audit.
- **M5 (sau P4):** public beta, ký + auto-update + docs.
- **M6 (sau P5):** GA.

---

## 15. Rủi ro & giảm thiểu

| Rủi ro | Mức | Giảm thiểu |
|---|---|---|
| Tauri/WebKit khác biệt trên Linux | Cao | CI matrix, test distro thật, document dependency, fallback AppImage |
| Scope creep "làm cả IDE" | Cao | MVP focus; plugin cho phần mở rộng; nói "no" với provisioning sớm |
| API server quá tải do nhiều watch | Trung bình | demand-driven, selector, shared reflector, backoff |
| Auth cloud phức tạp (EKS/GKE/AKS/OIDC) | Cao | ưu tiên exec plugin, test thật, error message hướng dẫn, doctor command |
| AI hallucination/không an toàn | Cao | read-only default, dry-run, diff, approval, verify, audit, eval |
| Prompt injection từ cluster/MCP | Cao | untrusted-data handling, policy ngoài LLM, red-team |
| Hiệu năng cluster lớn | Trung bình | virtualize, pagination, giới hạn watcher, benchmark sớm |
| Thiếu nhân lực Rust + TS + K8s | Trung bình | chia crate rõ, CLI-first test, ưu tiên core |
| License/trademark | Thấp | đã chọn Apache-2.0 (DECISIONS #2); không dùng brand Kubernetes |
| GPUI/thuần Rust nếu đổi ý | Trung bình | giữ core độc lập shell; ADR rõ ràng |
| Code do AI (model rẻ) sinh ra sai/không an toàn | Cao | Risk zone A/B/C, CI là trọng tài, Claude + người review, zone-guard (xem §18) |
| Agent dev lộ secret / bị prompt injection / thêm dependency giả | Cao | Devcontainer không mount credential, permission allowlist, cấm thêm dependency, cargo-deny (xem §18) |

---

## 16. KPIs

- **Adoption:** số context kết nối/tuần, DAU/WAU, retention 4 tuần.
- **Reliability:** crash-free sessions, lỗi kết nối/cluster, thời gian reconnect.
- **Performance:** cold start, RAM, p95 watch latency, p95 apply.
- **AI:** tỉ lệ tool call được approve, số incident agent gây ra (mục tiêu 0), thời gian chẩn đoán.
- **Ecosystem:** số MCP client kết nối, số plugin, số contributor.
- **Security:** 0 secret leak trong log/telemetry; thời gian xử lý CVE.

---

## 17. Câu hỏi mở / cần chốt

> **Đã chốt toàn bộ ngày 2026-11-09 — xem [`DECISIONS.md`](./DECISIONS.md).** Danh sách dưới giữ lại để tra lịch sử.

1. **GUI:** xác nhận Tauri 2 (khuyến nghị) hay GPUI thuần Rust? (ảnh hưởng lớn tới timeline & kỹ năng team)
2. **License:** giữ MIT hay chuyển Apache-2.0?
3. **Trọng tâm AI:** local-first (Ollama) hay cloud provider mặc định?
4. ~~**Plugin:** WASM hay JS/TS?~~ **ĐÃ CHỐT (2026-11-09):** cả hai, theo mô hình 3 tầng — JSON config + declarative contributions + code plugin (JS iframe sandbox / WASM / MCP), xem ADR-008 và `research/customization.md`. Nền tảng config L1 làm ngay từ P1. Câu hỏi phụ còn mở: tên config dir, Settings Sync, registry mặc định (xem `research/customization.md` §6).
5. **Phạm vi "IDE":** có cần Git client, file explorer repo manifest, LSP/Kubernetes schema server tích hợp không?
6. **Team & deadline:** bao nhiêu người, mốc ra mắt mong muốn? (roadmap trên giả định 3–4 người)
7. **Đa người dùng/team:** có cần chế độ in-cluster/web dùng chung như Headlamp không, hay chỉ desktop?
8. **Windows ARM64 / Linux ARM64:** có nằm trong mục tiêu năm đầu không?
9. **Quy trình dev với AI:** chốt model rẻ cho OpenCode (sau benchmark), security owner duyệt Zone A, ngân sách AI/tháng (xem `DEV-WORKFLOW.md` §10).

---

## 18. Quy trình phát triển với AI, Security & Pipeline

Chi tiết đầy đủ: **[`docs/vi/DEV-WORKFLOW.md`](./DEV-WORKFLOW.md)**. Tóm tắt:

- **Công cụ:** Claude Code (Opus: architect, spec, Zone A, review; Sonnet: escalation) + **OpenCode** với model giá rẻ (implement Zone B/C). Thay thế được bằng Aider / Codex CLI / Cline mà không đổi workflow.
- **Risk zones:** A (auth, kubeconfig, policy/approval, redaction, store/audit, MCP HTTP, Tauri capabilities, CI/release, file cấu hình agent) — model rẻ **cấm sửa**; B (domain crate còn lại) — model rẻ trên interface cố định, Claude + người review; C (UI, CLI output, docs, xtask, test) — model rẻ, Claude review.
- **Vòng đời task:** Claude viết spec + test fail (`openspec/changes/<id>/`) → implementer trên worktree `ai/oc/NNN` → CI → Claude review (+ `security-reviewer` cho A/B) → maintainer merge (CODEOWNERS approval bắt buộc khi có người thứ 2 — DECISIONS #6). Fail CI 2 lần → escalate.
- **Security scope:** (1) quy trình dev có AI — devcontainer không mount credential, permission allowlist, cấm thêm dependency, chống prompt injection từ issue/dependency; (2) SDL code sản phẩm — mini threat model + security acceptance test cho mọi feature A/B, fuzz, red-team prompt injection, secret-leak test, MCP DAST; (3) Tauri — capabilities tối thiểu, CSP chặt, escape dữ liệu cluster; (4) supply chain — pin action SHA, token quyền tối thiểu, SBOM, SLSA provenance, ký 3 OS, khoá trong environment có duyệt; (5) quản lý lỗ hổng — `SECURITY.md`, SLA vá.
- **Pipeline:** pre-commit → PR fast gates → PR security gates → integration kind + AI review → nightly (fuzz, red-team, E2E, perf, Scorecard) → release có người duyệt.
- **Evidence-first (PRINCIPLES §C):** mọi PR feature phải kèm ảnh/video (job `evidence-check` chặn merge nếu thiếu); Storybook + Playwright tự động chụp ảnh component bị sửa và dán link vào PR; release changelog kèm GIF/video; evidence lưu ở GitHub assets, không commit binary vào git.
- **Áp dụng từ P0 tuần 1** (thiết lập `AGENTS.md`, CODEOWNERS, CI, devcontainer); red-team/DAST ở P3; SBOM/provenance/ký ở P4.

---

## 19. Tài liệu tham khảo

**Kubernetes official**
- API concepts — <https://kubernetes.io/docs/reference/using-api/api-concepts/>
- Client libraries — <https://kubernetes.io/docs/reference/using-api/client-libraries/>
- Authentication — <https://kubernetes.io/docs/reference/access-authn-authz/authentication/>
- kubeconfig v1 — <https://kubernetes.io/docs/reference/config-api/kubeconfig.v1/>
- Client authentication v1 — <https://kubernetes.io/docs/reference/config-api/client-authentication.v1/>
- RBAC — <https://kubernetes.io/docs/reference/access-authn-authz/rbac/>
- Server-Side Apply — <https://kubernetes.io/docs/reference/using-api/server-side-apply/>

**Rust K8s**
- kube-rs — <https://kube.rs>, <https://github.com/kube-rs/kube>
- k8s-openapi — <https://github.com/Arnavion/k8s-openapi>

**OSS tham khảo**
- Headlamp — <https://github.com/kubernetes-sigs/headlamp>, architecture <https://headlamp.dev/docs/latest/development/architecture/>
- Freelens — <https://github.com/freelensapp/freelens>
- k9s — <https://github.com/derailed/k9s>
- Kubernetes Dashboard (archived) — <https://github.com/kubernetes-retired/dashboard>

**AI / MCP / ACP**
- MCP spec 2026-07-28 — <https://modelcontextprotocol.io/specification/2026-07-28>
- rmcp (Rust SDK) — <https://github.com/modelcontextprotocol/rust-sdk>
- ACP — <https://agentclientprotocol.com>, <https://zed.dev/acp>
- Flux159/mcp-server-kubernetes — <https://github.com/Flux159/mcp-server-kubernetes>
- manusa/kubernetes-mcp-server — <https://github.com/manusa/kubernetes-mcp-server>

**GUI / desktop**
- Tauri 2 — <https://tauri.app>
- GPUI — <https://www.gpui.rs/>, <https://github.com/zed-industries/zed>
- gpui-component — <https://github.com/longbridge/gpui-component>
- portable-pty — <https://crates.io/crates/portable-pty>
- alacritty_terminal — <https://crates.io/crates/alacritty_terminal>
- Monaco Editor — <https://microsoft.github.io/monaco-editor/>

**Tuỳ chỉnh & plugin (ADR-008, fetch trực tiếp 2026-11-09)**
- VS Code Contribution Points — <https://code.visualstudio.com/api/references/contribution-points>
- VS Code When Clause Contexts — <https://code.visualstudio.com/api/references/when-clause-contexts>
- VS Code Settings — <https://code.visualstudio.com/docs/configure/settings>
- Zed Developing Extensions (WASM) — <https://zed.dev/docs/extensions/developing-extensions>
- Headlamp Plugins — <https://headlamp.dev/docs/latest/development/plugins/>
- k9s plugins/skins — <https://k9scli.io/topics/plugins/>
- kubectl plugins — <https://kubernetes.io/docs/tasks/extend-kubectl/kubectl_plugins/>
- xterm.js — <https://xtermjs.org>
