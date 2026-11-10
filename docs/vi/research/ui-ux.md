# Nghiên cứu: Phương pháp & framework phát triển UI/UX

> **Trạng thái:** Research v0.1 · **Ngày:** 2026-11-09 · **Phạm vi:** lớp trình bày của `k8x` (desktop IDE quản lý Kubernetes)
> **⚠ Cập nhật sau khảo sát:** các câu hỏi §9 đã được chốt bởi [`DECISIONS.md`](../DECISIONS.md): Base UI (#8), density compact (#9), chấp nhận Monaco lazy-load (#10), **inline editor = input thường + validate, KHÔNG CodeMirror (#11 — khác khuyến nghị §9.3)**, không web mode năm đầu nhưng giữ adapter layer (#14).
> **Liên quan:** [PLAN.md](../PLAN.md) §3 ADR-001, §10, §11 · [AI frameworks research](./ai-frameworks.md)

---

## 1. Mục tiêu nghiên cứu

1. Chọn **shell desktop** và **bộ thư viện UI** cho Win/macOS/Linux.
2. Chọn giải pháp cho 5 bề mặt khó: **bảng resource lớn**, **editor YAML**, **terminal**, **topology/graph**, **metrics time-series**.
3. Chọn cách dựng **UI cho AI agent** (chat, reasoning, tool call, approval) mà không phải tự chế.
4. Định nghĩa **nguyên tắc UX đặc thù cho công cụ vận hành Kubernetes**.
5. Định nghĩa **quy trình design → code → test** và **ngân sách hiệu năng**.

---

## 2. Nguyên tắc UX cho công cụ vận hành K8s

### 2.1 Bài học từ Kubernetes Dashboard (tài liệu design chính thức)

Tài liệu `navigation-and-scale.md` của Dashboard ghi rõ các quyết định vẫn còn đúng:

- **Điều hướng theo use-case**, không "dump API" — menu theo nhóm công việc (Workloads / Services / Config / Storage / Cluster), bên cạnh vẫn có đường vào raw resource.
- **Bỏ card, dùng bảng (tabularized list)** — card gây ra hàng loạt vấn đề: sort thế nào, paginate thế nào, so sánh resource, bulk action. Bảng giải quyết được tất cả.
- **Action bar thay vì floating action button** — FAB không hợp form factor desktop; action bar scale theo resource và theo quyền.
- **Scale theo số lượng object**: card chỉ hợp O(20), bảng phải hiển thị được *bất kỳ* số lượng nào → bắt buộc virtualization + pagination.
- **Detail view phải hiển thị quan hệ**: ReplicaSet do Deployment nào quản lý, Service trỏ Pod nào...

### 2.2 Bài học từ OpenShift Topology View

- Trừu tượng hoá Kubernetes thành **application/component**, cho drill-down xuống resource thật khi cần.
- Node graph phải thể hiện **trạng thái sức khoẻ real-time + tiến trình khi đang chuyển trạng thái**, và là **điểm kích hoạt action** (không chỉ để ngắm).

### 2.3 Bài học từ Headlamp (2025 highlights)

- Mô hình **"activities" + task bar**: logs, exec session, detail view là thứ *pin lại và quay lại được*, không phải view một lần rồi mất. Đây là thay đổi UX quan trọng nhất của Headlamp 2025.
- **Projects**: nhóm namespace thành góc nhìn app/team, xây trên label/namespace/RBAC native, và **optional** — vẫn làm việc ở mức resource lẻ khi cần.
- **AI Assistant đặt ngay trong màn hình đang có vấn đề**, không phải tab riêng.

### 2.4 Bài học từ thiết kế dashboard observability (Grafana patterns)

- **Mỗi panel phải trả lời một câu hỏi**; không trả lời được thì xoá.
- **Phân tầng thông tin theo hàng**: Row 1 STATUS ("có gì đang hỏng?") → Row 2 bốn tín hiệu vàng (latency, traffic, errors, saturation) → Row 3 tài nguyên → Row 4 phụ thuộc → Row 5 chi tiết.
- Chọn đúng loại panel: stat cho 1 giá trị + màu trạng thái; time series cho xu hướng; table cho breakdown nhiều chiều; state timeline cho thay đổi trạng thái; heatmap cho phân phối.

### 2.5 Nguyên tắc đề xuất cho k8x

| # | Nguyên tắc | Hệ quả thiết kế |
|---|---|---|
| 1 | **Mật độ cao nhưng có phân cấp** | Compact density mặc định, toggle comfortable; hàng ~28–32px; typography 12–13px cho bảng |
| 2 | **Keyboard-first, chuột vẫn đầy đủ** | Command palette (cmdk), alias kiểu k9s (`:pod`, `:deploy`), mọi action có shortcut |
| 3 | **Không bao giờ chỉ mã hoá bằng màu** | Status = màu **+ icon + chữ** (WCAG, và cho người mù màu) |
| 4 | **Luôn biết đang ở cluster/namespace nào** | Banner cluster cố định + màu riêng cho prod; context switcher rõ ràng |
| 5 | **Thao tác phá huỷ phải có ma sát** | Confirm dialog, gõ tên resource, hiển thị **blast radius** + dry-run diff |
| 6 | **UI phản ánh đúng RBAC** | Action bị disable + tooltip giải thích lý do (dựa trên `SelfSubjectAccessReview`) |
| 7 | **Trạng thái lỗi phải actionable** | "403: thiếu quyền `pods/delete` trong ns `prod`" thay vì "Error" |
| 8 | **Progressive disclosure** | Summary → detail → YAML thô; không đổ YAML vào mặt user |
| 9 | **Real-time nhưng không gây giật** | Highlight row vừa đổi, debounce, tôn trọng `prefers-reduced-motion` |
| 10 | **Mọi thứ có thể pin thành activity** | Logs/exec/editor/diff/graph là tab/activity sống lại được |
| 11 | **Không responsive kiểu web** | Đây là app desktop kích thước cố định → thiết kế theo min window size (ví dụ 1100×700), không theo breakpoint mobile |
| 12 | **Panel ẩn bằng CSS, không unmount** | Giữ scroll position/form state/resize khi toggle panel |

---

## 3. Khảo sát framework & thư viện

### 3.1 Shell desktop

Theo PLAN ADR-001 (đề xuất Tauri, chờ chốt chính thức — PLAN §17 câu 1): **Tauri 2** (~2.11.x). Ghi chú từ benchmark hệ sinh thái GUI Rust 2026:

| Framework | Clean build | Binary (strip) | Dep tree | AccessKit | Ghi chú |
|---|---|---|---|---|---|
| iced 0.14 | 22s | 8.5 MiB | 140 crate | ❌ | Nhẹ nhất; panic trên software Vulkan/lavapipe (trong môi trường benchmark) |
| egui 0.35 | 27s | 10.5 MiB | 156 | ✅ | Nhanh ra prototype, "phong cách tool" |
| xilem 0.4 | 28s | 9.7 MiB | 143 | ✅ | Còn non, API đang hoàn thiện |
| **tauri 2.11.5** | 36s | **6.4 MiB** | 204 | ❌ (webview lo) | **Toolchain/đóng gói hoàn thiện nhất** |
| dioxus 0.7.9 | 40s | 4.9 MiB | 279 | ❌ | React-like; desktop vẫn webview (Blitz native đang tiến hoá) |
| slint 1.17.1 | 42s | 13.2 MiB | 302 | ✅ | DSL riêng, license cần cân nhắc |
| gpui 0.2.2 | n/a¹ | n/a¹ | 391 | ✅ | Hiệu năng cao nhất (Zed), pre-1.0, Windows/Linux còn non |

¹ gpui không nằm trong cùng loạt đo clean-build/binary (nguồn: bảng so sánh dep-tree riêng của cùng nghiên cứu).

**Kết luận:** với yêu cầu **Win + macOS + Linux ổn định ngay**, Tauri thắng. GPUI chỉ nên xem lại khi cần hiệu năng biên tập nặng và chấp nhận rủi ro nền tảng.

### 3.2 Component library & styling

- **shadcn/ui** = lớp design-system copy-into-repo trên primitives headless. Từ **7/2026, Base UI là mặc định** (`@base-ui-components/react`); **Radix vẫn được hỗ trợ đầy đủ** qua `shadcn init -b radix`.
  - Khác biệt API cần nhớ: Base UI dùng **`render` prop**, **không có `asChild`**; `checked` là boolean strict (indeterminate là tham số riêng); Select dùng `Popup`/`Positioner` thay vì `Content`/`Viewport`.
  - shadcn/ui dùng **compound sub-component + `data-slot` + `cva`** → dễ tuỳ biến, không phải override style từ ngoài.
- **Tailwind CSS v4**: cấu hình **bằng CSS** (`@theme inline`, `@custom-variant dark`), màu **OKLCH**, semantic token (`--background`, `--foreground`, `--destructive`, `--ring`...).
- **Base UI vs Radix vs React Aria:** Base UI/Radix = headless + accessible theo WAI-ARIA, test với screen reader thật; React Aria mạnh về a11y nhưng nặng và collection-based (benchmark **do chính TanStack thực hiện** — nguồn có thiên hướng — cho thấy RAC mount 100k item chậm hơn hẳn: 175ms so với ~6ms của TanStack Virtual).
- **Bộ đi kèm phổ biến:** Lucide (icon), Sonner (toast), React Hook Form + Zod (form), cmdk (command palette), Floating UI (positioning), React Flow (node graph), Recharts (chart mặc định của shadcn).

**Đề xuất k8x:** `shadcn/ui` + **Base UI** + Tailwind v4 + OKLCH token, **copy component vào repo** (sở hữu code, tuỳ biến density/theme không bị giới hạn bởi npm package).

### 3.3 Bảng dữ liệu lớn (bề mặt quan trọng nhất)

Benchmark công khai 2026:

**(a) 100k hàng, Chromium, Apple Silicon (ReUI bench, 9/2026)**

| Target | First paint | Ready | Scroll p50 | Scroll p95 | Filter | JS bytes |
|---|---|---|---|---|---|---|
| AG Grid Community 36.1 | **48 ms** | 303 ms | 8.3 ms | 9.8 ms | 76 ms | 1,319 KB |
| TanStack Table 8 + Virtual 3 | 292 ms | **291 ms** | 8.3 ms | 12 ms | 130 ms | **267 KB** |

→ AG Grid paint shell trước rồi điền row (lợi thế cold load 100k); TanStack nhẹ hơn **~5 lần** về JS.

**(b) Stress tới 1M hàng (hckhanh/benchmark-table-libraries)**

| Library | JS heap @1M | Ghi chú |
|---|---|---|
| Glide Data Grid | ~232 MB | Canvas renderer, thiết kế cho hàng triệu row |
| React Data Grid (Adazzle) | ~247 MB | Excel-like, virtualized |
| AG Grid Community | ~694 MB | Đủ tính năng, scroll repaint nặng |
| TanStack Table + Virtual | ~3 GB | DOM-based; mỗi row một object model |
| MUI X DataGrid Community | — | **Bản MIT giới hạn 100 row/page** |
| Material React Table | treo trang | Không virtualize thật |

**(c) Benchmark TanStack Virtual (nguồn: TanStack tự đo):** ở 10k item các thư viện ngang nhau; ở 100k TanStack chậm hơn virtua/virtuoso một chút (14.2ms vs ~10.5ms mount) và tốn thêm ~3 MB vì giữ `VirtualItem` mỗi phần tử.

**Đề xuất k8x:**

1. **Mặc định: TanStack Table (headless) + TanStack Virtual.** Lý do: bundle nhỏ, toàn quyền control markup/density/a11y, đủ cho dải thực tế của K8s (đa số view < 5k object; namespace-scoped hiếm khi > 50k).
2. **Bắt buộc kèm phía server:** `labelSelector`/`fieldSelector`, pagination (`limit`/`continue`), và **chỉ watch view đang mở** — virtualization không thay thế được pagination (khuyến cáo chính thức của TanStack).
3. **Ngưỡng thoát hiểm:** nếu profile cho thấy view > 100k row bị nghẽn (cluster cực lớn, `all namespaces` trên Events/Pods) → chuyển view đó sang **canvas grid (Glide Data Grid)** hoặc ép pagination cứng. Không dùng AG Grid **Enterprise** (trả phí, $999/license) — Community thì chấp nhận được nhưng nặng bundle.
4. **Chi tiết kỹ thuật hay quên:** container scroll phải có **chiều cao cố định**; render `virtualizer.getVirtualItems()` chứ không phải `table.getRowModel().rows`; row height cố định (~32px) giúp math đơn giản và nhanh; `overscan` vừa phải; giữ reference row/column ổn định để tránh re-render.

### 3.4 Editor YAML/JSON

| Tiêu chí | Monaco | CodeMirror 6 |
|---|---|---|
| Bản chất | VS Code editor tách ra | Rewrite modular, core nhỏ |
| Bundle | ~1 MB+ core, tới ~7 MB nếu bật đủ feature (cần worker) → **bắt buộc lazy-load** | ~50 KB + language package |
| JSON/YAML schema validation | **Có sẵn JSON language service**; YAML qua `monaco-yaml` (completion, hover, validate, format, document symbols, anchors, JSON refs) | Qua `codemirror-json-schema` (json/json5/yaml, dynamic per-editor schema) |
| Diff editor | **`diffEditor` tích hợp** | Phải tự ghép/extension |
| LSP | Hỗ trợ language client tốt hơn | `@marimo-team/codemirror-languageserver` (fork, đang phát triển) |
| Mobile | ❌ Không hỗ trợ | Tốt hơn |
| Quen thuộc với user | ✅ Phím tắt VS Code | Khác |

**Đề xuất k8x:** **Monaco** cho bề mặt editor chính, vì hai tính năng quyết định: **diff editor tích hợp** (bắt buộc cho luồng dry-run → diff → apply) và **schema validation/completion từ JSON Schema**. Nguồn schema:

1. **OpenAPI v3 của chính cluster** (`/openapi/v3`) → sinh JSON Schema cho từng GVR (đúng version cluster, gồm cả CRD).
2. Fallback: schema store cộng đồng (SchemaStore) cho manifest phổ thông.
3. Cache theo cluster; invalidate khi discovery đổi.

Lưu ý kỹ thuật Monaco trong Vite/Tauri: phải cấu hình `MonacoEnvironment.getWorker` đúng (editor worker + yaml worker), lazy-load chunk Monaco để không phá cold start, và khi cherry-pick feature nhớ import `yaml.contribution.js`.

Có thể chạy **`yaml-language-server`** ở phía Rust và bridge qua LSP nếu muốn một nguồn schema duy nhất cho cả editor lẫn validation phía backend — đánh giá ở P2, MVP dùng `monaco-yaml` trong worker.

### 3.5 Terminal

Hai trường phái (đều có dự án thật 2026):

- **A. xterm.js trong WebView + `portable-pty` ở Rust** — phổ biến nhất (Lumina, v-terminal, tauri-terminal). Ưu: addon đầy đủ (fit, weblinks, unicode11, search), render tốt, community lớn. Nhược: **hai grid** (Alacritty/PTY phía Rust và xterm phía JS) → nếu cần đọc nội dung terminal để làm tính năng (shell state detection, suggestion) thì phải serialize ngược lại.
  - Benchmark thực tế (Lumina, vtebench p90): cursor_motion 58 ms vs Alacritty 9 ms vs VS Code 165 ms → **đủ tốt cho exec vào pod**.
- **B. Rust giữ grid duy nhất (`alacritty_terminal`) + renderer canvas đọc grid qua IPC** (TUICommander). Ưu: một nguồn sự thật, chỉ gửi **damaged rows**, backend phân tích được output. Nhược: tự viết renderer, a11y phải tự lo.

**Đề xuất k8x:** bắt đầu với **A (xterm.js + portable-pty)** vì tốc độ và độ chín. **Nguyên tắc kiến trúc:** giữ **PTY/session state authoritative ở Rust** (session id, scrollback, resize), JS chỉ render → về sau có thể thay renderer sang B mà không đập lại backend. Với `kubectl exec`, dùng WebSocket subresource qua `kube`, không spawn `kubectl`.

### 3.6 Topology / graph & charts

- **Node graph:** `@xyflow/react` (React Flow) — chuẩn cho node editor/graph, phù hợp topology workload (Deployment → ReplicaSet → Pod, Service → Endpoints). Với graph rất lớn (> 1k node) cân nhắc Cytoscape.js (layout + performance) hoặc tự vẽ canvas/WebGL.
- **Time-series metrics:** **uPlot** (rất nhỏ, cực nhanh) hoặc **ECharts**; Recharts (mặc định shadcn) đủ cho chart nhỏ nhưng không tối ưu cho nhiều series/dữ liệu dày.
- **Layout graph tự động:** dagre/elkjs cho hierarchical layout (owner-ref tree là DAG tự nhiên).

### 3.7 UI cho AI agent — **không tự chế**

shadcn/ui có **hai lớp liên quan**: **AI Elements** (tập pattern cho agentic UI: Reasoning, Tool, Plan, Confirmation, Queue...) và **bộ chat components core** được thêm thẳng vào shadcn/ui từ 6/2026 (Message Scroller, Message, Bubble, Input Group...). Hai lớp này khớp đúng các pattern k8x cần:

| Element | Dùng cho k8x |
|---|---|
| `Message Scroller` | Khung scroll chat giữ vị trí khi stream (vấn đề kinh điển: thread nhảy lung tung) |
| `Message` / `Bubble` | Layout một lượt hội thoại |
| `Reasoning` | Hiển thị "suy nghĩ" đang stream, collapse được |
| `Tool` | Một tool call từ input → output (có state `input-available` / `output-available` / `output-error`) |
| `Confirmation` | **Approve/Deny trước khi tool chạy** — khớp exact với approval gate của k8x |
| `Plan` | Kế hoạch nhiều bước của agent |
| `Chain of Thought` / `Trace` | Tóm tắt các bước agent đã làm |
| `Queue` / `Task` / `Subagent` | Todo list của agent, subagent (nếu sau này cần) |
| `Terminal` | Command agent chạy + output stream |
| `Stack Trace` | Tool call fail kèm stack |
| `Sources` / `Inline Citation` | Dẫn chứng resource/evidence |
| `Context` | **Thanh hiển thị đã dùng bao nhiêu context window** |
| `Model Selector` / `Prompt Input` / `Suggestion` | Chọn model, nhập prompt có attachment, gợi ý |
| `Checkpoint` | Điểm quay lại trong hội thoại |

**Quyết định wire format quan trọng:** các component này render theo **hình dạng UI message part của Vercel AI SDK** (`text`, `reasoning`, `tool-<name>`, `data`, `file`, `source`). k8x chạy agent **ở Rust**, không có server AI SDK → **giải pháp: phát event từ Rust theo đúng shape message-part đó**, phía TS chỉ map vào component. Nhờ vậy dùng lại toàn bộ AI Elements mà không cần AI SDK server. (shadcn có helper cho cả `AI SDK` và `TanStack AI`; ta viết adapter Tauri riêng.)

### 3.8 State, data, form, i18n, a11y, motion

| Mối quan tâm | Chọn | Ghi chú |
|---|---|---|
| Server/async state | **TanStack Query** | Cache theo `queryKey` = (cluster, GVR, ns, selector); invalidation khi có watch event |
| Realtime state | Custom store (Zustand) nhận event Tauri | Watch delta → patch cache, không refetch |
| UI state nhỏ | Zustand | Tránh Redux boilerplate |
| Table state | TanStack Table state + **URL/deep-link** | View chia sẻ được: `k8x://cluster/ns/pods?filter=...` |
| Form | React Hook Form + **Zod v4** | Lưu ý Zod v4 khác import/API so với v3 — không trộn |
| Command palette | **cmdk** | Alias kiểu k9s, fuzzy match resource + action |
| i18n | i18next hoặc Lingui | EN + VI trước; chuỗi lỗi cũng phải dịch |
| a11y | Base UI/Radix (WAI-ARIA) + `axe-core` trong CI + test keyboard-only | Mục tiêu WCAG 2.2 AA |
| Motion | CSS transition / Motion, tôn trọng `prefers-reduced-motion` | Không animation dài trong bảng realtime |
| Icons | Lucide | Đồng bộ với shadcn |
| Theme | OKLCH token, light/dark/**high-contrast**, **density mode** | High-contrast + compact là nhu cầu thật của ops |

---

## 4. Design system & token cho k8x

### 4.1 Semantic status (bắt buộc có icon + text)

| Token | Nghĩa K8s | Màu gợi ý (dark) |
|---|---|---|
| `--status-ok` | Running/Ready/Succeeded/Available | xanh lá |
| `--status-warn` | Pending/Degraded/Progressing/Evicted | vàng |
| `--status-error` | CrashLoopBackOff/Failed/ImagePullBackOff/NotReady | đỏ |
| `--status-unknown` | Unknown/Terminating/Completed(≠Succeeded) | xám |
| `--status-info` | Creating/Updating/Scheduled | xanh dương |
| `--prod-accent` | Đánh dấu cluster production | viền/ribbon riêng |

### 4.2 Layout khung IDE

```
┌──────────────────────────────────────────────────────────────────┐
│ TitleBar · ClusterBanner(prod) · ContextSwitcher · GlobalSearch  │
├───────────┬──────────────────────────────────────┬───────────────┤
│ Sidebar   │  Editor / Detail / Graph area        │  Inspector    │
│ (nav use- │  (tabs = activities: YAML, Diff,     │  (context,    │
│  case +   │   Logs, Terminal, Topology)          │   events,     │
│  resource │                                      │   AI panel)   │
│  tree)    │                                      │               │
├───────────┴──────────────────────────────────────┴───────────────┤
│ BottomPanel (logs/terminal/events) · StatusBar(RBAC, latency, AI)│
└──────────────────────────────────────────────────────────────────┘
```

- AI panel là **một activity có thể pin/dock** (theo mô hình Headlamp), không phải modal chặn.
- Min window: 1100×700; sidebar và inspector collapse được; panel ẩn bằng CSS (`hidden` class) để giữ state.

---

## 5. Quy trình phát triển UI/UX đề xuất

1. **Design principles** (mục 2.5) → viết vào repo, dùng làm tiêu chí review PR UI.
2. **Design tokens + theme** (OKLCH, density, status) trước khi làm component.
3. **Copy shadcn/ui (Base UI) vào repo**, tuỳ biến density/typography cho ops; không import từ npm làm component chính.
4. **Storybook 9** cho mọi component + **Chromatic** (visual regression) — bắt buộc với component có nhiều trạng thái (status chip, table row, tool call card).
5. **Prototype với dữ liệu giả nhưng thật về hình dạng**: dựng `k8x-mock` (fixture từ cluster thật đã ẩn danh) có sẵn tình huống lỗi (CrashLoop, PVC pending, RBAC 403, cluster unreachable). Thiết kế trên dữ liệu đẹp là sai lầm phổ biến nhất.
6. **3 màn hình wireframe trước**: Cluster Overview → Resource List + Detail → AI Panel.
7. **Usability test 5 người dùng thật** (SRE/dev) với task cụ thể: "tìm tại sao deployment X không ready", "scale lên 5 và verify", "xem log 3 pod cùng lúc".
8. **AI-assisted UI có kiểm soát:** dùng **shadcn registry MCP / v0 / Figma MCP** để sinh component nhanh, nhưng **code phải nằm trong repo và qua review + a11y check**. Không để tool sinh style hard-code (`bg-white`, `text-gray-900`) phá design token.
9. **Performance budget gate trong CI** (mục 6).

---

## 6. Ngân sách hiệu năng & kiểm thử UI

| Chỉ số | Ngân sách | Đo bằng |
|---|---|---|
| JS bundle core (gz, chưa tính Monaco) | ≤ 400 KB | Vite build + size-limit |
| Monaco | lazy chunk riêng, không vào critical path | bundle analyzer |
| Cold start app | ≤ 2s (Win), ≤ 1.5s (macOS) | tauri + instrumentation |
| Scroll bảng 10k row | 60fps, p95 frame ≤ 16ms | Playwright + rAF delta |
| Filter/typing latency | ≤ 130ms | Playwright bench (ngang benchmark TanStack ở 100k) |
| Watch delta → paint | ≤ 500ms (p95) | trace trong app |
| LCP-like cho detail view | ≤ 300ms từ click | Playwright |
| a11y | 0 violation nghiêm trọng (axe), keyboard-only hoàn thành 5 task chính | axe-core CI + test thủ công |
| Visual regression | 0 diff ngoài chủ đích | Chromatic |

**Công cụ test:** Vitest + Testing Library (unit), Storybook/Chromatic (visual), Playwright (component + E2E trên web build), `tauri-driver` (E2E desktop: **Linux + Windows, không hỗ trợ macOS** → macOS test bằng smoke thủ công + Playwright trên web build).

---

## 7. So sánh nhanh với sản phẩm hiện có (định vị UX)

| Sản phẩm | Mô hình | k8x nên học / nên tránh |
|---|---|---|
| Headlamp | Web + desktop, plugin JS, activities/taskbar, Projects | ✅ Học: activities, Projects, RBAC-aware UI, plugin architecture. Tránh: phụ thuộc React plugin runtime nặng |
| Freelens | Electron desktop, extension catalog | ✅ Học: cluster picker, UX logs/terminal. Tránh: Electron footprint |
| k9s | TUI keyboard-first, alias, XRay, skin | ✅ Học: alias, keybinding, XRay relationship, skin/theming. Tránh: chỉ terminal |
| Lens Desktop | Commercial, polished IDE-like | ✅ Học: chuẩn mực "IDE cho K8s". Tránh: license/lock-in |
| Kubernetes Dashboard (archived) | Web, single-cluster | ✅ Học: tài liệu design navigation-and-scale. Tránh: single-cluster, card-based |
| OpenShift Console | Topology view | ✅ Học: topology + drill-down + action trên node |
| Grafana | Observability dashboards | ✅ Học: phân tầng thông tin, chọn đúng loại panel |

---

## 8. Khuyến nghị chốt (đề xuất ADR-007)

| Hạng mục | Quyết định đề xuất |
|---|---|
| Shell | **Tauri 2** (WebView2 / WKWebView / WebKitGTK) |
| Framework UI | **React 19 + TypeScript strict + Vite** |
| Component | **shadcn/ui trên Base UI**, copy vào repo |
| Styling | **Tailwind v4** (CSS-first config, OKLCH token, density + high-contrast theme) |
| Bảng | **TanStack Table + TanStack Virtual** + server-side selector/pagination; canvas grid là escape hatch |
| Editor | **Monaco + monaco-yaml**, schema sinh từ OpenAPI v3 của cluster; diff editor cho dry-run |
| Terminal | **xterm.js + portable-pty** (local) / kube WebSocket exec (pod); state authoritative ở Rust |
| Graph | **React Flow** (+ dagre/elk layout) |
| Charts | **uPlot** (time series) + Recharts cho chart đơn giản |
| AI UI | **shadcn AI Elements**; wire format theo **AI SDK UI message parts**, adapter Tauri tự viết |
| State | TanStack Query + Zustand; table state deep-link được |
| Form | React Hook Form + Zod v4 |
| Palette/keys | cmdk + hệ alias kiểu k9s |
| a11y | WCAG 2.2 AA, axe trong CI, keyboard-only |
| Test | Vitest, Storybook + Chromatic, Playwright, tauri-driver (Linux/Win) |

---

## 9. Câu hỏi mở

1. Base UI (mặc định mới) hay Radix (ổn định hơn, nhiều ví dụ hơn) cho shadcn? Đề xuất: **Base UI** cho dự án mới, nhưng phải ghi nhớ khác biệt `render` vs `asChild`.
2. Có cần **chế độ web/in-cluster** (như Headlamp) ngay từ đầu không? Nếu có, phải tách `ui/` khỏi Tauri API ngay từ ngày 1 (adapter layer).
3. Monaco hay CodeMirror cho **inline editor nhỏ** (sửa label/annotation trong bảng)? Có thể dùng CodeMirror cho mini-editor để tránh tải Monaco nhiều lần.
4. Mức density mặc định: compact (kiểu k9s/Grafana) hay comfortable (kiểu Lens)?
5. Có làm **theme tuỳ biến + skin import** (như k9s) ngay ở v1 không?
6. Ngân sách bundle có chấp nhận Monaco (~1MB+, lazy) không, hay cần hard-cap nhỏ hơn?

---

## 10. Tham khảo

**Shell / GUI Rust**
- The Rust desktop GUI ecosystem, measured — <https://goldstrikearch.github.io/rust-gui-desktop-ecosystem-state> (empirical results: <https://github.com/GoldStrikeArch/rust-gui-desktop-ecosystem-state/blob/main/report/10-empirical-results.md>)
- Rust GUI frameworks in 2026 — <https://gpui-starter.freeoxide.com/blog/rust-gui-frameworks-comparison-2026>
- Tauri — <https://tauri.app>

**Component library / styling**
- shadcn/ui: Base UI as default (7/2026) — <https://ui.shadcn.com/docs/changelog/2026-07-base-ui-default>
- Base UI about — <https://base-ui.com/react/overview/about>
- shadcn/ui + Tailwind v4 — <https://ui.shadcn.com/docs/tailwind-v4>
- shadcn composition practices (Base UI vs Radix API) — <https://llmbestpractices.com/frontend/shadcn-composition>
- shadcn vs Radix — <https://vercel.com/i/shadcn-vs-radix>
- Tauri UI patterns (Tailwind v4 + OKLCH + desktop conventions) — <https://github.com/Coldmind-AB/cm-tauri-template/blob/main/docs/developer/ui-patterns.md>

**Data grid**
- ReUI data-grid benchmark 100k (9/2026) — <https://github.com/keenthemes/reui/tree/main/bench/data-grid>
- Table libraries benchmark tới 1M rows — <https://github.com/hckhanh/benchmark-table-libraries>
- TanStack Virtual benchmarks — <https://github.com/TanStack/virtual/blob/main/benchmarks/README.md>
- TanStack Table virtualization guide (khuyến cáo pagination) — <https://tanstack.com/table/latest/docs/framework/react/guide/virtualization>
- AG Grid — <https://www.ag-grid.com/react-data-grid>

**Editor**
- Monaco vs CodeMirror vs Ace (8/2026) — <https://www.pistack.xyz/posts/2026-08-22-browser-code-editors-monaco-codemirror-ace-comparison>
- monaco-yaml — <https://github.com/remcohaszing/monaco-yaml>
- codemirror-json-schema — <https://github.com/jsonnext/codemirror-json-schema>
- codemirror-languageserver — <https://github.com/marimo-team/codemirror-languageserver>
- ADR mẫu chọn Monaco (kaged) — <https://kaged.dev/adr/0032-monaco-editor>
- CodeMirror vs Monaco tradeoffs — <https://www.techinterview.org/post/3233475355/build-code-editor-codemirror-monaco-tradeoffs>

**Terminal**
- Tauri + xterm.js + portable-pty — <http://prompts.brightcoding.dev/blog/marc2332tauri-terminal-build-a-terminal-emulator-in-tauri>
- Lumina Terminal (benchmark vs Alacritty/VS Code) — <https://github.com/iewnfod/lumina-terminal>
- TUICommander: vì sao thay xterm.js bằng native canvas grid — <https://tuicommander.com/blog/native-terminal.html>
- OmniPTY (GPUI + alacritty_terminal) — <https://github.com/omnipty-terminal/omnipty>

**AI UI**
- shadcn AI Elements — <http://ui.shadcn.com/docs/ai-elements>
- Message Scroller — <https://ui.shadcn.com/docs/components/aria/message-scroller>
- Chat pattern — <http://ui.shadcn.com/docs/ai-elements/base/chat>
- AI SDK helper — <https://ui.shadcn.com/docs/helpers/ai-sdk>
- Chat components changelog (6/2026) — <https://ui.shadcn.com/docs/changelog/2026-06-chat-components>

**UX Kubernetes**
- Kubernetes Dashboard: UX and navigation that scales — <https://github.com/kubernetes/dashboard/blob/master/docs/design/navigation-and-scale.md>
- From Kubernetes Dashboard to Headlamp (blog K8s, 6/2026) — <https://kubernetes.io/blog/2026-06-01/dashboard-to-headlamp>
- Headlamp architecture — <https://headlamp.dev/docs/latest/development/architecture/>
- OpenShift Topology View (Core77 Design Awards) — <https://designawards.core77.com/Interaction/95599/OpenShift-Topology-View>
- Grafana dashboard design patterns (3/2026) — <https://devopsil.com/articles/2026-03-29-grafana-dashboard-design-patterns>
- Accessibility best practices cho dashboard — <https://doc.arcgis.com/en/dashboards/12.1/reference/accessibility-best-practices.htm>
