# k8x — Tài liệu kiến trúc

> **Trạng thái:** Draft v0.2 · **Ngày:** 2026-11-09 (v0.2: gỡ cycle `k8x-agent`↔`k8x-mcp`, thêm `k8x-intent`/`k8x-term`/`k8x-plugin-host`, đồng bộ DECISIONS #3 + mục E, Channel streaming, layout theo cluster)
> **Cập nhật 2026-11-13 (DECISIONS #33):** k8x **không tự viết agent** — dùng agent có sẵn của user (OpenCode/Claude Code/Codex/Gemini CLI) qua **k8x MCP server** (cluster tools read-only + **app-control tools** điều khiển app đang chạy qua command registry) + **agent skill pack** + **ACP host** (nhúng agent của user vào chat panel). Bỏ `k8x-agent`/`LlmProvider`/rig/BYOM/RAG/MCP client trong app. CS-19 + CS-20 làm **ngay sau P1**. Các mục dưới mô tả agent tự viết chỉ còn giá trị tham khảo.
> **Nguồn quyết định:** [`DECISIONS.md`](./DECISIONS.md) (ưu tiên khi mâu thuẫn) · [`PLAN.md`](./PLAN.md) (ADR-001…010) · [`PRINCIPLES.md`](./PRINCIPLES.md) · [`research/`](./research/)
> **Demo thiết kế UI:** [`design/k8x-ui-demo.html`](./design/k8x-ui-demo.html) (mở bằng browser)
>
> Tài liệu này mô tả **kiến trúc hệ thống ở mức triển khai được** — chi tiết hơn PLAN (PLAN trả lời "quyết định gì, vì sao"; tài liệu này trả lời "cấu trúc thế nào, dữ liệu chảy ra sao").

---

## 1. Tổng quan & ràng buộc

k8x là **một process desktop duy nhất** (Tauri 2): nhân Rust giữ toàn bộ state/trust, WebView (React 19) chỉ trình bày.

> **Ngoại lệ đã biết:** khi client MCP ngoài spawn `k8x mcp serve --stdio`, đó là **process thứ hai** (`k8x-cli`) chạy song song với GUI — có watcher/credential cache riêng và **cùng ghi** SQLite audit + đọc keychain. Yêu cầu: SQLite WAL + `busy_timeout`, audit chỉ append, không giữ lock dài; keychain chỉ đọc. Việc gộp về một process (MCP server chạy trong GUI, stdio proxy mỏng) gắn với `k8x-daemon` (≥ P5).

```mermaid
flowchart LR
  subgraph P["Process k8x (Tauri)"]
    WV["WebView<br/>React UI (không trust)"]
    RS["Rust core<br/>Tokio runtime (trust boundary)"]
    WV <-->|"IPC: commands + events<br/>(serde, versioned)"| RS
  end
  RS -->|"HTTPS/WS (TLS, exec-plugin auth)"| K8S[("K8s API servers<br/>(n cluster)")]
  RS -->|"HTTP streaming"| LLM[("LLM providers<br/>(cloud/local)")]
  RS <-->|"stdio / Streamable HTTP"| MCPS[("MCP servers ngoài")]
  RS <-->|"stdio JSON-RPC (ACP)"| AGT[("Agent ngoài<br/>Claude/Codex/Gemini")]
  RS --> OS[("OS: keychain, PTY,<br/>file config, tray")]
```

**Ràng buộc thiết kế (bất biến):**

| # | Ràng buộc | Nguồn |
|---|---|---|
| R1 | WebView **không** giữ credential, không gọi thẳng API server — mọi thứ qua Rust | Threat model |
| R2 | Dữ liệu cluster/MCP/LLM/IPC = **untrusted**, validate + escape tại biên Rust | PRINCIPLES, ADR-005 |
| R3 | RBAC của user là trần quyền của **mọi** actor (UI, agent, plugin, MCP client) | ADR-005 |
| R4 | Policy/approval/audit nằm **ngoài** LLM; LLM chỉ đề xuất | ADR-005/006 |
| R5 | Xem theo nhu cầu: chỉ watch view đang mở; cache LRU; tôn trọng limit API server | ADR-003 |
| R6 | Mọi action = command ID ổn định; mọi hằng số UI = design token; mọi setting = JSON Schema | ADR-008 (C1–C3) |
| R7 | Core không phụ thuộc Tauri/UI → thay shell được, test headless được qua `k8x-cli` | ADR-001 |

---

## 2. Crate map & chiều phụ thuộc

```mermaid
flowchart BT
  core[k8x-core<br/>domain types, errors, events, redact]
  config[k8x-config<br/>settings engine JSONC]
  store[k8x-store<br/>SQLite, keychain, audit]
  kube[k8x-kube<br/>client, watch, exec, logs, pf, SSA]
  reg[k8x-registry<br/>discovery, OpenAPI, CRD, columns]
  helm[k8x-helm]
  met[k8x-metrics]
  agent[k8x-agent<br/>loop, tools, policy, context]
  mcp[k8x-mcp<br/>server + client mgr]
  acp[k8x-acp]
  intent[k8x-intent<br/>CliParser, Intent, IntentRenderer]
  term[k8x-term<br/>PTY, grid, OSC 133, detectors]
  plug[k8x-plugin-host<br/>(P5): Capability Broker, iframe RPC, wasmtime]
  cli[k8x-cli]
  app[k8x-app<br/>Tauri shell: IPC, tray, updater]

  kube --> core & config & store
  reg --> core & kube
  helm --> core & kube
  met --> core & kube
  intent --> core
  term --> core & intent
  agent --> core & kube & reg & met & store
  mcp --> core & reg & agent
  acp --> agent
  plug --> core & agent & config
  cli --> core & kube & reg & intent & agent & mcp & config
  app --> core & kube & reg & helm & met & intent & term & agent & mcp & acp & plug & config & store
```

Quy tắc: **mũi tên chỉ hướng "phụ thuộc vào"**; không cycle; `k8x-core` không phụ thuộc ai. UI (`ui/`) không phải crate — nói chuyện duy nhất qua IPC của `k8x-app`.

**Gỡ cycle agent ↔ MCP (dependency inversion):** MCP **server** cần tool registry + policy của agent → `k8x-mcp → k8x-agent`. Agent dùng tool từ MCP server ngoài **không** import `k8x-mcp`: `k8x-agent` định nghĩa trait `ToolSource` (list tools + call, trả về schema/risk đã chuẩn hoá); `k8x-mcp::client` implement trait này; `k8x-app`/`k8x-cli` ghép lúc khởi động. Policy/approval/audit vẫn nằm trọn trong `k8x-agent` (Zone A).

| Crate | Trách nhiệm chính | Không làm |
|---|---|---|
| `k8x-core` | `ResourceId/GVR`, `ClusterId`, `Risk`, event model, error taxonomy, redaction helpers | I/O |
| `k8x-config` | Load/merge tầng config (JSONC preserve), schema gen (`schemars`), watch + hot reload, truy vấn "giá trị từ tầng nào" | Hiểu ngữ nghĩa setting cụ thể |
| `k8x-store` | SQLite (settings cache, history, audit append-only), OS keychain (`keyring`) | Business logic |
| `k8x-kube` | Client factory (kubeconfig merge, exec auth, in-cluster), discovery, watcher/reflector per (cluster,GVR,ns), logs/exec/port-forward stream, SSA/diff/dry-run, `SelfSubjectAccessReview` | Tự quyết định UI/agent |
| `k8x-registry` | Cache OpenAPI v3 + CRD + printer columns; sinh JSON Schema cho Monaco; resource alias | Kết nối cluster (dùng `k8x-kube`) |
| `k8x-agent` | Conversation, agent loop (ReAct/plan-execute-verify), tool registry, trait `ToolSource` (nguồn tool ngoài), **policy engine**, approval gate, context builder + compaction, provider qua trait `LlmProvider` nội bộ (lib provider chốt ở spike P3 — DECISIONS #3; `rig-core` là ứng viên) | Tự thực thi ngoài tool; import `k8x-mcp` |
| `k8x-mcp` | MCP server (stdio/HTTP) expose tools của agent; MCP client manager (namespace, health, allowlist) implement `ToolSource` | Policy riêng (dùng của `k8x-agent`) |
| `k8x-acp` | ACP host (spawn agent ngoài) + bridge expose agent nội bộ (crate `agent-client-protocol`) | — |
| `k8x-intent` | `CliParser` (grammar kubectl-subset, `:` bar, deep link) → `Intent`; `IntentRenderer` ("Copy as CLI") (ADR-009) | Thực thi (executor ở app/agent, qua policy) |
| `k8x-term` | `PtyManager`, grid owner (`alacritty_terminal`), shell integration OSC 133, `CommandDetector`, `OutputLinkifier`, `SensitiveDetector` (`src/sensitive/` = Zone A) | Sửa bytes terminal; tiêm phím |
| `k8x-plugin-host` | (P5) Capability Broker (`src/broker/` = Zone A), iframe RPC host API, wasmtime runtime | Bỏ qua policy/RBAC |
| `k8x-app` | Tauri commands/events/Channels, window/tray/deep-link/updater, `WindowManager`/`SessionManager`, ghép `ToolSource` | Logic domain |

---

## 3. Mô hình tiến trình & task nền

Một process; trong Tokio runtime chạy các task dài hạn:

| Task | Số lượng | Vòng đời | Kênh |
|---|---|---|---|
| `ClusterSupervisor` | 1 | suốt phiên app | điều phối N `Connection` |
| `WindowManager` | 1 | suốt phiên app | registry window (windowId ↔ cluster binding, layout), route event theo audience (ADR-010) |
| `SessionManager` | 1 | suốt phiên app | sở hữu PTY/exec, LogStream, PortForward, AgentSession — sống độc lập với window/tab, attach/detach + scrollback ring 4MB (ADR-010/W5) |
| `Connection(cluster)` | 1/cluster đã bật | connect → disconnect | backoff+jitter reconnect, health poll `/version` |
| `Watcher(cluster,GVR,ns)` | theo view mở (LRU, cap K/cluster) | mở view → đóng view | `watcher+reflector` → `Store` → `Coalescer` |
| `Coalescer(cluster)` | 1/cluster | theo Connection | gộp delta theo nhịp 50ms → broadcast IPC event |
| `LogStream / ExecSession / PortForward` | theo phiên | user mở → đóng | bounded channel, backpressure, cap buffer |
| `TermDetector(session)` | 1/terminal session | PTY mở → đóng | VTE parse + OSC 133 + CliParser → events (task cách ly, ADR-009) |
| `AgentSession` | theo hội thoại | chat mở → đóng | stream part events → IPC |
| `McpServer(stdio/HTTP)` | opt-in | `k8x mcp serve` | rmcp transport task |
| `McpClient(server)` | theo config | enable → disable | health + reconnect |
| `ConfigWatcher` | 1 | suốt phiên | notify file → validate → broadcast |
| `AuditSink` | 1 | suốt phiên | mpsc → SQLite append-only |

**Nguyên tắc:**
- Mọi task nhận `CancellationToken`; shutdown sạch theo thứ tự: agent/MCP → watcher → connection → store.
- Kênh **bounded** (mpsc 256–1024); producer chậm → drop-oldest cho telemetry, **không drop** cho audit/approval.
- Không `std::thread` ngoài PTY reader (portable-pty yêu cầu); còn lại async.

---

## 4. Luồng dữ liệu chính

### 4.1 Connect cluster

```mermaid
sequenceDiagram
  participant UI as WebView
  participant APP as k8x-app (IPC)
  participant SUP as ClusterSupervisor
  participant K as k8x-kube
  participant API as K8s API

  UI->>APP: cluster.connect(contextId)
  APP->>SUP: Connect(contextId)
  SUP->>K: build Config (kubeconfig merge, exec-plugin?)
  alt exec credential plugin
    K->>K: spawn plugin (timeout, env whitelist) → ExecCredential
    Note over K: token in-memory, zeroize,<br/>cache theo expirationTimestamp
  end
  K->>API: GET /version (health)
  K->>API: GET /api, /apis (discovery)
  K->>API: GET /openapi/v3 (schema, cache TTL)
  SUP-->>APP: Connected{serverVersion, apiGroups, perms snapshot}
  APP-->>UI: event cluster.connected + payload
```

### 4.2 Watch → UI (đường nóng, tối ưu nhất)

```mermaid
sequenceDiagram
  participant API as K8s API
  participant W as Watcher (kube_runtime)
  participant S as Store in-mem
  participant C as Coalescer
  participant UI as WebView (TanStack Query)

  UI->>W: resource.watch(cluster,gvr,ns,selector) [mở view]
  W->>API: LIST (limit/continue) rồi WATCH (rv, bookmarks)
  API-->>W: Event{Applied/Modified/Deleted}
  W->>S: reflect
  W->>C: ResourceDelta
  Note over C: gộp 50ms/frame,<br/>dedupe theo UID, giữ rv mới nhất
  C-->>UI: event watch.batch(cluster,gvr) [deltas]
  UI->>UI: patch cache theo UID (không refetch)
  Note over W,API: 410 Gone → relist rv="";<br/>429 → backoff tôn trọng Retry-After
  UI->>W: resource.unwatch [đóng view] → LRU evict
```

**Snapshot ban đầu:** UI nhận trang đầu qua `resource.list` (server-side pagination `limit/continue` + selector); watch chỉ bù delta từ `resourceVersion` của list — không double-fetch.

### 4.3 Edit manifest (dry-run → diff → SSA → verify)

```mermaid
sequenceDiagram
  participant UI
  participant APP as k8x-app
  participant K as k8x-kube
  participant API as K8s API

  UI->>APP: resource.dryRun(cluster, gvr, yaml, fieldManager=k8x)
  APP->>K: Patch::Apply + DryRunAll
  K->>API: PATCH ...?dryRun=All&fieldManager=k8x
  API-->>K: object kết quả (+ conflict info)
  APP-->>UI: diff 3-way (live vs edited vs dry-run result)
  UI->>UI: Monaco diffEditor hiển thị; user xác nhận
  UI->>APP: resource.apply(...)
  APP->>K: SSA thật (force=false mặc định)
  API-->>K: 200 + resourceVersion mới
  APP->>K: await_condition / rollout status (timeout)
  APP-->>UI: apply.result{rv, uid, verified: bool}
  APP->>APP: audit.write(actor=user, risk, input_hash)
```

Conflict SSA (field manager khác sở hữu field) → trả về danh sách conflict, UI hỏi "Force apply?" (risk = Destructive, cần confirm).

### 4.4 AI agent (đường ghi)

```mermaid
sequenceDiagram
  participant U as User
  participant UI as Chat panel
  participant A as k8x-agent
  participant P as Policy engine
  participant K as k8x-kube
  participant L as LLM (qua LlmProvider)

  U->>UI: "scale checkout-api lên 3 replicas"
  UI->>A: prompt (session, context refs)
  A->>A: context builder: snapshot chọn lọc + compaction
  A->>L: messages + tools[schema]
  L-->>A: tool_call scale_deployment{...} (risk=Mutating)
  A->>P: evaluate(tool, args, capability, scope)
  P->>K: SelfSubjectAccessReview (RBAC thật của user)
  P-->>A: Allowed + cần approval
  A->>K: dry-run → diff + blast radius
  A-->>UI: part: confirmation{diff, blast, risk}
  U->>UI: Approve
  UI->>A: approval(approved)
  A->>K: execute (SSA)
  A->>K: verify (rollout status, timeout)
  A-->>UI: parts: tool-result + verify + summary
  A->>A: audit.write(actor=agent, tool, decision, result)
```

Mọi tool **đọc** bỏ qua bước approval nếu capability ≥ ReadOnly; tool **ghi** luôn qua P. LLM không bao giờ nói chuyện trực tiếp với K.

### 4.5 MCP hai chiều

- **Server:** `k8x-mcp` đăng ký tool từ **cùng tool registry** của `k8x-agent` (một nguồn schema `schemars`). Request ngoài → auth (token/Origin/Host) → policy (mặc định ReadOnly; destructive cần `--allow-mutations` + scope) → `k8x-kube` → result (đã redact). Actor trong audit = `mcp-client:<id>`.
- **Client:** `mcp.json` → `McpClient` per server; tool namespace `<server>.<tool>`; description của server ngoài = **untrusted** (hiển thị diff khi đổi, re-approve); tool ngoài đi qua **cùng policy engine**.

---

## 5. IPC contract (Tauri)

### 5.1 Nguyên tắc

> **Nguồn chuẩn: [`design/ipc-contract.md`](./design/ipc-contract.md)** (catalog + quy ước đặt tên, review 2026-11-11). Mục này chỉ tóm tắt; bảng §5.2/§5.3 liệt kê **nhóm chức năng**, tên thật theo ipc-contract.

- **Command** (request/response) = tên fn Rust snake_case `domain_verb[_object]` (vd `cluster_list_contexts`) — đó là chuỗi `invoke`; TS gọi qua binding tauri-specta. **Không** envelope `{v, ...}`: chỉ thay đổi additive, breaking = command `_v2`. Input validate bằng serde + giới hạn kích thước tại biên Rust. (ID dạng `domain.verb` chỉ dùng cho command registry phía UI — ui-shell.md.)
- **Event** (push) = tên kebab-case do tauri-specta sinh từ tên struct (vd `watch-batch`, `cluster-changed`) — **không dùng `.`** (Tauri 2 chỉ chấp nhận `[A-Za-z0-9-/:_]`), không prefix `k8x://` (để dành cho deep link). Chỉ cho dữ liệu nhỏ/thưa (watch batch 50ms, trạng thái window/config/audit).
- **Luồng lớn** (terminal bytes, log lines, exec output): `tauri::ipc::Channel` riêng cho từng view đang attach session (backpressure theo credit, tự đóng khi view đóng) — **không** đi qua event bus (windowing-panels §3).
- **Type share 1 nguồn:** Rust struct + `serde` → sinh TS bằng `tauri-specta` (fallback `ts-rs`, DECISIONS #4) trong CI (recipe `just gen-types` — ⏳ thêm sau spike P0); cấm viết type TS tay cho payload IPC.
- Lỗi IPC = error taxonomy `k8x-core` (mã + thông điệp actionable theo D7), không phải string tự do.

### 5.2 Bề mặt command (v1, không đầy đủ)

| Nhóm | Command tiêu biểu |
|---|---|
| cluster | `cluster.list` `cluster.connect` `cluster.disconnect` `cluster.health` `cluster.permissions` |
| resource | `resource.list(limit,continue,selector)` `resource.get` `resource.watch/unwatch` `resource.dryRun` `resource.apply` `resource.patch` `resource.delete` `resource.explain` |
| workload | `workload.scale` `workload.restart` `workload.rollout(status/undo)` `node.cordon/drain` |
| stream | `logs.start/chunk/stop` `exec.start/resize/input/stop` `portforward.start/stop` |
| agent | `agent.chat(prompt)` `agent.approve(id,decision)` `agent.cancel` `agent.session.*` |
| mcp | `mcp.servers.list/enable/disable/test` `mcp.serve.start/stop` |
| config | `config.get(path)` `config.set(path,value)` `config.sourceOf(path)` `config.schema` `theme.apply` `keymap.resolve` |
| cli | `cli.parse(line)` → intent preview · `cli.exec(line,mode)` · `cli.history` (ADR-009) |
| term | `term.openInUi(cmdId)` `term.mirror(cmdId,on)` `term.askAi(sessionId,range)` — events: `term.commandDetected`, `term.links`, `term.sensitive` (ADR-009) |
| plugin | `plugin.list/install/enable/revoke` `plugin.grants.*` |

### 5.3 Event chính

`cluster-changed` · `watch-batch` · `agent-part` (AI SDK UI message part shape — ADR-007) · `agent-approval-request` · `config-changed` · `cli-executed` (đồng bộ state đa cửa sổ) · `audit-written` (cho UI monitor) · `update-available` · `window-state` (đồng bộ layout/binding). Logs/exec/terminal chunk đi qua **Channel**, không phải event.

### 5.4 Terminal ⇄ UI — Unified Intent Layer (ADR-009)

User chạy `kubectl` trong terminal tích hợp → **pipeline phát hiện phía Rust**: PTY bytes → `alacritty_terminal` (Rust là grid owner — ADR-007, xterm.js vẫn render độc lập) → **OSC 133** shell integration (app tiêm cho bash/zsh/fish/pwsh) xác định vùng lệnh + exit code → argv qua **`CliParser` (crate `k8x-intent`)** → **`Intent`** (`Navigate/Inspect/Stream/Mutate/Agent/App`) → chip "Open in UI" mở view từ cache của k8x (**không scrape output để điều hướng** — đúng cả khi output cụt/màu/pipe). Output parsing chỉ để **linkify** tên resource khớp discovery cache. Mirror `-f`/`-w`/port-forward = stream **độc lập** từ watcher của k8x. Sensitive zone (`get secret -o yaml`, token) → chặn AI/timeline/persist; passthrough terminal 100%, detector là task cách ly. Cùng `Intent` còn là đích của: CLI bar `:` (surface phụ), deep link `k8x://`, MCP tool, agent tool, UI click → **một executor + policy + audit duy nhất** (`actor=user:terminal-map`). Chi tiết: [`design/terminal-ui-mapping.md`](./design/terminal-ui-mapping.md).

---

## 6. State management

| Tầng | Nơi giữ | Ghi chú |
|---|---|---|
| Cluster cache | Rust `Store<DynamicObject>` per watcher | nguồn sự thật in-mem; **không** persist mặc định (P4 cân nhắc snapshot SQLite cho khởi động nhanh, phải có TTL + invalidate theo rv) |
| Settings effective | Rust `k8x-config` | UI chỉ nhận bản đã merge + `sourceOf` |
| Server/async state UI | TanStack Query cache, key `(cluster,gvr,ns,selector,page)` | invalidate/patch từ `watch.batch`; không refetch toàn bộ |
| UI state | Zustand (selection, focus — transient); zone/tab arrangement nguồn sự thật ở Rust `WindowManager` | layout persist → `layout.json` **khoá theo cluster context/profile** (`layouts["<context>"]`, `layouts["fleet"]`), không theo `windowId` (2 chiều, debounce 500ms — ADR-010, windowing-panels §5) |
| Sessions (PTY/log/pf/agent) | Rust `SessionManager` — **không thuộc window nào** | đóng window/tab không giết session; window khác re-attach (replay scrollback); bytes đi qua `Channel` per view; single writer |
| Conversation | Rust `AgentSession` (memory), SQLite (history) | UI render part stream, không giữ state agent |
| Audit | SQLite append-only | không sửa/xoá; export CSV/JSON |

---

## 7. Kiến trúc tuỳ chỉnh & plugin (ADR-008)

```mermaid
flowchart TB
  subgraph Config["k8x-config (Rust — nguồn sự thật)"]
    F1[defaults] --> F2[user settings.json JSONC] --> F3[cluster profile] --> F4[workspace .k8x/] --> F5[CLI/env]
  end
  Config -->|effective + sourceOf| APP[k8x-app IPC] --> UI[WebView]
  UI -->|Settings UI ghi ngược| APP -->|range-edit preserve comment| Config

  subgraph PluginHost["k8x-plugin-host (P5)"]
    IF[iframe sandbox<br/>UI plugin JS/TS]
    WA[wasmtime<br/>WASM plugin]
    MCPX[MCP server ngoài]
  end
  IF -->|"RPC postMessage — host API"| BROKER[Capability Broker]
  WA -->|"WASI + grants"| BROKER
  MCPX -->|"rmcp client"| BROKER
  BROKER -->|"policy + RBAC + audit + redact"| CORE[k8x-kube / k8x-agent]
```

- **Socket points** (đăng ký động, có từ P1–P2): detail-tab, table-column, action-menu, sidebar entry, activity/panel, status-badge, dashboard panel, AI prompt.
- **Capability Broker:** mọi lời gọi plugin → kiểm grant (cấp lúc cài, revoke được) → policy engine → RBAC user → redact output → audit `actor=plugin:<id>`.
- Manifest `k8x.plugin.json` chung 3 loại entry (`ui`/`wasm`/`mcp`) + `contributes` khai báo; schema publish để IntelliSense.

---

## 8. Kiến trúc bảo mật (trust boundary)

```mermaid
flowchart LR
  subgraph T0["Trust 0 — ngoài máy"]
    CLOUD[LLM provider] ; MCPSRV[MCP server ngoài] ; APIX[K8s API]
  end
  subgraph T1["Trust 1 — machine, ngoài process"]
    PLUG[Plugin iframe/WASM] ; AGEXT[ACP agent ngoài] ; EXEC[exec credential plugin]
  end
  subgraph T2["Trust 2 — trong process, ngoài core"]
    WV2[WebView UI] ; IPC2[IPC surface]
  end
  subgraph T3["Trust 3 — Rust core"]
    POL[policy engine] ; RED[redaction] ; AUD[audit] ; KC[keychain]
  end
  WV2 --> IPC2 --> T3
  PLUG --> T3
  AGEXT --> T3
  T3 --> APIX & CLOUD & MCPSRV
  EXEC --> T3
```

Quy tắc tại mỗi biên:

| Biên | Kiểm soát |
|---|---|
| WebView → Rust | validate schema + size limit mọi command; WebView không có fs/net/shell capability (Tauri capabilities tối thiểu, CSP không `unsafe-eval`, không remote script) |
| Rust → LLM | redaction trước khi gửi (Secret, token, host thật theo config); context chỉ chứa dữ liệu user chọn/cần; provider bật = lựa chọn tường minh |
| LLM → Rust | output = đề xuất tool call, schema-validate; không bao giờ thực thi text; nội dung model = untrusted |
| MCP ngoài → Rust | allowlist, pin, description-diff re-approve, rate limit, audit; output redact trước khi vào UI/agent |
| Plugin → Rust | capability grant, không ambient authority, quota CPU/mem/time, kill switch |
| exec plugin → OS | timeout, env whitelist theo kubeconfig, không interactive mặc định (`interactiveMode` tôn trọng nhưng cảnh báo) |
| Secret | keychain OS; in-memory zeroize; không ghi SQLite plaintext; mask mặc định mọi bề mặt (UI/log/audit/MCP/LLM); reveal = action có audit |

---

## 9. Error model & telemetry

- **Error taxonomy** (`k8x-core::error`): `K8s{code,reason,status}` · `Auth{Expired,Forbidden,ExecPlugin}` · `Config{SchemaViolation{path,expected},SourceConflict}` · `Agent{PolicyDenied,ApprovalRejected,BudgetExceeded}` · `Mcp{Transport,ToolNotFound,Poisoned}` · `Ipc{Validation}`. Mỗi mã → message template actionable (D7) + i18n key.
- **Retry:** transient (429/5xx/network) → backoff+jitter, tôn trọng `Retry-After`; `410 Gone` → relist; auth expired → chạy lại exec plugin 1 lần.
- **Telemetry:** `tracing` span chuẩn (`cluster`, `gvr`, `ns`, `tool`, `risk`, `status`, `latency_ms`) — không log body/secret. OTel: GenAI semconv (`invoke_agent`, `execute_tool`) + HTTP/kube span; export OTLP **opt-in**. Crash report opt-in (không kèm dữ liệu cluster).

---

## 10. Chiến lược test theo tầng kiến trúc

| Tầng | Cách test |
|---|---|
| `k8x-core/config/store` | Unit thuần; JSONC merge + comment-preserve golden test; redaction property test |
| `k8x-kube/registry` | Integration với **kind** (fixture: RBAC user hạn chế, Secret marker, CRD mẫu); mock API cho 401/403/410/429 |
| `k8x-agent/mcp` | mock `LlmProvider` + cassette (record/replay); golden tool schema; red-team injection fixture; MCP conformance |
| IPC contract | Test 2 đầu: Rust command test + TS type do `specta` sinh (compile-time check); snapshot event shape |
| UI | Vitest + Storybook (mọi trạng thái component), Playwright web build; `tauri-driver` Linux/Win |
| E2E | Kịch bản vàng trên kind: connect → browse → edit/apply → agent approve → verify (kèm evidence E2E tự chụp) |

---

## 11. Câu hỏi thiết kế còn mở

> **Đã chốt hầu hết ngày 2026-11-09 — xem [`DECISIONS.md`](./DECISIONS.md):** (1) type-gen = spike P0 → **tauri-specta**, fallback ts-rs (DECISIONS #4); (2) snapshot cache khởi động = **P4, có TTL**; (3) multi-window = **CÓ** (đảo quyết định cũ "1 window + tab" — DECISIONS mục E 🔁, ADR-010, `WindowManager`/`SessionManager` ở §3); (4) exec = **connection manager theo cluster**; (5) `k8x-daemon` = **≥P5**. Còn chờ kết quả spike P0: tauri-specta và JSONC preserve-comment của `k8x-config`.

---

## 12. Tài liệu thiết kế dẫn xuất

| Doc | Nội dung | Trạng thái |
|---|---|---|
| [`design/k8x-ui-demo.html`](./design/k8x-ui-demo.html) | Mockup interactive 9 màn hình (Overview, Workloads, Diff, AI, Settings, Topology, CLI bar, Terminal ⇄ UI, **Windows & Panels**) | **Draft v0.3 — chờ review** |
| [`design/terminal-ui-mapping.md`](./design/terminal-ui-mapping.md) | K8s CLI trong terminal ⇄ UI: detection pipeline (OSC 133 + CliParser), linkify, mirror, sensitive zones (ADR-009) | **Draft v0.2 — chờ review** |
| [`design/windowing-panels.md`](./design/windowing-panels.md) | Tab dock/detach 4 zone, pop-out floating window, window per cluster xem song song, SessionManager (ADR-010) | **Draft v0.2 — chờ review** |
| `design/ui-shell.md` | Spec layout, navigation, activities, command palette, when-clause grammar | Chưa viết (sau review demo) |
| `design/ipc-contract.md` | Full command/event catalog + payload types | Chưa viết (P0 spike specta) |
| `design/agent-tools.md` | Catalog tool v1 (tên, schema, risk, evidence) | Chưa viết (P3) |
| `design/settings-schema.md` | Cây setting v1 + default + scope | Chưa viết (P1) |
