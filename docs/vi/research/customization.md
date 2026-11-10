# Nghiên cứu: Mô hình tuỳ chỉnh & plugin (VS Code-style) cho k8x

> **Trạng thái:** Research v0.1 · **Ngày:** 2026-11-09 · **Phạm vi:** thiết kế khả năng tuỳ chỉnh cao cho k8x — config JSON kiểu VS Code + plugin cộng đồng
> **Liên quan:** [PLAN.md](../PLAN.md) ADR-008 · [PRINCIPLES.md](../PRINCIPLES.md) §A (C1–C7) · [ui-ux.md](./ui-ux.md)
> **Nguồn chính:** tài liệu chính thức VS Code/Zed/Headlamp truy cập trực tiếp 2026-11-09 (link ở §8)

---

## 1. Yêu cầu (từ người dùng, đã chốt)

1. App **tuỳ chỉnh cao như VS Code**: giao diện/hành vi sửa được qua **file config JSON của user**.
2. **Plugin do cộng đồng phát triển** mở rộng được chức năng.
3. (Ràng buộc sẵn có của k8x: Tauri 2 — Rust backend + WebView React; plugin không được vượt RBAC user; không phá policy engine.)

---

## 2. Khảo sát các mô hình tham chiếu

### 2.1 VS Code — chuẩn mực "JSON config + contribution points"

*(nguồn: code.visualstudio.com/api/references/contribution-points, fetch 2026-11-09)*

**Config JSON phía user** (tất cả là file JSON người dùng sửa trực tiếp, Settings UI chỉ là view trên cùng file):
- `settings.json` — mọi hành vi/giao diện; **schema JSON Schema** sinh IntelliSense ngay trong editor; hỗ trợ `markdownDescription`, `enumDescriptions`, `deprecationMessage`, link chéo giữa setting (`` `#files.autoSave#` ``).
- **Scope phân tầng:** `application` → `machine` → `machine-overridable` → `window` → `resource` → `language-overridable` (bảng override chi tiết theo workspace/folder/remote).
- `keybindings.json` — command + key + **`when` clause** (biểu thức ngữ cảnh, có per-platform `key`/`mac`).
- Themes (JSON), snippets (JSON), `workbench.colorCustomizations` / `editor.tokenColorCustomizations` cho tuỳ chỉnh màu ad-hoc.

**Contribution points phía extension** — khai báo **JSON thuần** trong `package.json` → `contributes`:
- UI: `commands`, `menus`, `submenus`, `views`, `viewsContainers`, `viewsWelcome`, `walkthroughs`, `customEditors`.
- Cấu hình: `configuration` (extension tự khai báo setting của mình bằng JSON Schema — **kèm scope, order, default**), `configurationDefaults` (override default của setting khác), `colors` (themable color mới, có default theo light/dark/highContrast).
- Ngôn ngữ/editor: `grammars`, `languages`, `snippets`, `jsonValidation`, `keybindings`, `themes`, `iconThemes`, `productIconThemes`.
- AI (2025–2026): `chatAgents` (`.agent.md` frontmatter), `chatInstructions`, `chatPromptFiles`, `chatSkills` (SKILL.md theo agentskills.io), `languageModelTools`, `languageModelChatProviders`.

**Runtime:** extension JS chạy trong **extension host** (process riêng, activation events kích hoạt theo nhu cầu); UI tuỳ ý qua **webview** (iframe + postMessage); Marketplace phân phối; `proposed API` cho tính năng thử nghiệm; Workspace Trust gate quyền extension theo mức tin cậy thư mục.

**Bài học cho k8x:**
- *JSON là nguồn sự thật, UI settings chỉ là projection* → user power và casual dùng chung một hệ.
- *Mọi thứ extension khai báo đều qua manifest JSON* (contribution points) — code chỉ cần cho hành vi động; phần lớn nhu cầu mở rộng là khai báo.
- *Scope + `when` clause* là hai cơ chế nhỏ nhưng tạo ra sức mạnh tuỳ chỉnh cực lớn.
- *Stability:* command ID, setting ID, contribution schema ổn định + `deprecationMessage` thay vì xoá.

### 2.2 Zed — extension = Git repo + manifest TOML + **WASM**

*(nguồn: zed.dev/docs/extensions/developing-extensions, fetch 2026-11-09)*

- Extension là **Git repo** chứa `extension.toml` (id, name, version, `schema_version`, authors, repository).
- Phần procedural viết bằng **Rust compile → `wasm32-wasip2`**, dùng crate `zed_extension_api`, implement trait `Extension` + `register_extension!`.
- Cung cấp: languages, themes (JSON), icon themes, debuggers, snippets, **MCP servers** (extension có thể *là* một MCP server — hội tụ plugin ↔ MCP).
- **Dev extension**: cài từ thư mục local không cần publish ("Install Dev Extension"); bản published bị override, có log riêng (`zed: open log`, `--foreground`).
- Giới hạn WASM có chủ đích: không `std::env::var`, không `cfg` — môi trường phải hỏi qua API (`current_platform`, `Worktree`).

**Bài học:** WASM + capability API là mô hình an toàn nhất cho logic plugin; `schema_version` trong manifest để tiến hoá API; dev-mode cài local là UX bắt buộc cho hệ sinh thái; **MCP server như một loại plugin** rất hợp với k8x (đã có MCP client).

### 2.3 Headlamp — plugin JS "đục" được vào mọi chỗ của UI K8s

*(nguồn: headlamp.dev/docs/latest/development/plugins, fetch 2026-11-09)*

- Plugin JS/React có thể: thêm component vào **app bar, sidebar, resource detail views**; tạo **dashboard/trang tuỳ ý**; **theme & branding** (thay logo); thêm **section + action vào trang resource**; tích hợp hệ thống ngoài (monitoring, CI/CD); nhúng business logic.
- **Desktop Command Capabilities:** lệnh native (ví dụ chạy binary) được bảo vệ bằng *capability grant* chỉ cấp cho **verified plugin** → mô hình cấp quyền tường minh, không ambient.
- **Cluster Registration Providers** (capability-protected): plugin có thể cung cấp cơ chế đăng nhập cluster (ví dụ OIDC nhà cung cấp).
- Phân phối qua **Artifact Hub**; plugin bundled trong app/container hoặc cài thêm; chạy cả desktop lẫn in-cluster; i18n cho plugin.

**Bài học:** với app K8s, plugin UI giá trị nhất là *đục vào resource detail view + action menu + sidebar* — k8x phải thiết kế các "socket" này từ đầu. Capability grant cho hành vi nguy hiểm (thay vì cấm hết) là middle-ground tốt. Artifact Hub là kênh phân phối có sẵn trong hệ sinh thái CNCF.

### 2.4 k9s — thuần khai báo (declarative), không code

- Plugin = **YAML khai báo shell command** với biến thế chỗ (`$NAME`, `$NAMESPACE`...); skin = YAML màu; alias/hotkey/column đều khai báo.
- Không chạy code trong process → đơn giản, an toàn, dễ review; đổi lại trần khả năng thấp.

**Bài học:** tầng khai báo phủ được phần lớn nhu cầu "nối k8x với tool nội bộ" mà **không cần sandbox** — nên có trước cả code plugin.

### 2.5 kubectl / Lens-Freelens (đối chiếu nhanh)

- **kubectl plugin:** executable trên `PATH` tên `kubectl-<x>` — cách ly process tuyệt đối, mọi ngôn ngữ; k8x có thể tôn trọng convention này (gọi được plugin kubectl có sẵn).
- **Lens/Freelens extension:** npm package chạy trong Electron renderer — mạnh nhưng bề mặt tấn công lớn; Freelens có catalog extension chuyển đổi từ OpenLens. Bài học: cần **review + signing** cho plugin có quyền rộng.

### 2.6 Bảng so sánh

| Tiêu chí | VS Code | Zed | Headlamp | k9s |
|---|---|---|---|---|
| Config user | JSON đa tầng + schema | JSON/settings + keymap | JSON + themes | YAML (skin/plugin/alias) |
| Mở rộng khai báo | ✅ contribution points (rất rộng) | ✅ extension.toml + themes | Một phần (registry hooks) | ✅ toàn bộ |
| Code plugin | JS extension host + webview iframe | **WASM (wasm32-wasip2)** | JS bundle trong renderer | ❌ (chỉ shell-out) |
| An toàn | Process riêng + Workspace Trust + proposed API | WASM sandbox + API giới hạn | Capability grants cho verified plugin | Không chạy code |
| Phân phối | Marketplace | Git repo → registry Zed | Artifact Hub + bundled | File local |
| Dev mode local | ✅ F5 | ✅ Install Dev Extension | ✅ headlamp-plugin dev | ✅ sửa file |
| MCP như plugin | ✅ (chatSkills/tools + MCP registry) | ✅ extension cung cấp MCP server | ❌ | ❌ |

---

## 3. Mô hình đề xuất cho k8x: **3 tầng tuỳ chỉnh**

```mermaid
flowchart TB
  subgraph L1["Tầng 1 — JSON config của user (không code)"]
    S[settings.json] --- K[keybindings.json] --- T[themes/*.json] --- LY[layout.json] --- SN[snippets/templates]
  end
  subgraph L2["Tầng 2 — Khai báo đóng góp (không code, đóng gói được)"]
    M[k8x.plugin.json → contributes:<br/>views · detailTabs · actions · dashboards ·<br/>statusRules · aliases · prompts · columns]
  end
  subgraph L3["Tầng 3 — Code plugin (cộng đồng)"]
    W[3a. UI plugin JS/TS<br/>iframe sandbox + postMessage RPC]
    A[3b. WASM plugin<br/>wasm32-wasip2 + wasmtime, capability grant]
    P[3c. MCP server ngoài<br/>tool cho AI agent + UI binding khai báo]
  end
  L1 --> CORE[k8x core<br/>Command Registry · Token System · Policy Engine]
  L2 --> CORE
  L3 --> CORE
```

Nguyên tắc xuyên suốt (đã chốt trong PRINCIPLES §A): **C1 token, C2 command registry, C3 schema-first, C5 plugin ≤ RBAC user, C6 config sai không hỏng app, C7 thứ tự ưu tiên rõ ràng.**

### 3.1 Tầng 1 — JSON config (làm từ P1)

| File | Nội dung | Ghi chú thiết kế |
|---|---|---|
| `settings.json` (JSONC) | Hành vi + giao diện + AI policy + cluster defaults | **JSONC** (cho phép comment như VS Code); schema `k8x://schemas/settings.json` sinh từ Rust (`schemars`) → IntelliSense khi sửa **ngay trong k8x** (Monaco) lẫn VS Code ngoài |
| `keybindings.json` | `[{key, command, when}]` | `when` = biểu thức ngữ cảnh (focus, resourceKind, clusterLabel, panel...) — subset grammar kiểu VS Code |
| `themes/*.json` | Map design token (OKLCH) + density + font | Kèm 2 theme chuẩn (dark/light) làm reference |
| `layout.json` | Panel arrangement, activities được pin, cột per-resource | **Hai chiều:** kéo thả trong UI ghi ngược vào file (VS Code-style) |
| `snippets/`, `templates/` | Manifest template cho "New resource" | Body có biến `${namespace}`, `${name}` |
| `mcp.json` | MCP servers (stdio/HTTP) theo user hoặc theo cluster | Trùng format cộng đồng đang dùng (`command/args/env`, `url`) để copy-paste được từ Claude/Cursor config |

**Phân tầng & nguồn sự thật (C7):**

```
defaults (compile-time)
  → user:      ~/.config/k8x/            (Linux)
               ~/Library/Application Support/k8x/  (macOS)
               %APPDATA%/k8x/            (Windows)
  → cluster:   <user>/profiles/<context>.json     (per-cluster override)
  → workspace: <repo>/.k8x/settings.json          (manifest repo, share qua git)
  → CLI flags / env (transient)
```

- Rust là **nguồn sự thật**: crate `k8x-config` merge các tầng (JSONC-preserving: sửa từ Settings UI không mất comment của user — dùng thư viện kiểu `jsonc-parser`/edit-in-place, đây là **rủi ro kỹ thuật cần prototype ở P1**), watch file → hot reload → broadcast qua IPC.
- Settings UI hiển thị **giá trị đến từ tầng nào** + nút reset về default (như VS Code gear menu).
- Setting khai báo kèm `scope` (học VS Code): `application` / `window` / `cluster` / `workspace`; và `deprecationMessage` khi đổi tên setting.

### 3.2 Tầng 2 — Declarative contributions (làm từ P2)

Manifest `k8x.plugin.json` (một mình nó, không cần code, đã là "plugin"):

```jsonc
{
  "id": "acme.cost-badge",
  "version": "1.2.0",
  "engines": { "k8x": "^0.5" },
  "contributes": {
    "columns": [{
      "resource": "apps/v1/Deployment",
      "id": "cost", "title": "Cost/mo",
      "from": "annotation:cost.acme/monthly"     // nguồn: field/annotation/label/jsonpath
    }],
    "actions": [{
      "id": "acme.openGrafana",
      "title": "Open in Grafana",
      "when": "resourceKind == 'Pod'",
      "run": { "verb": "openUrl",
               "url": "https://grafana.acme/d/pod?ns=${namespace}&pod=${name}" }
    }],
    "statusRules": [{
      "resource": "batch/v1/Job",
      "when": ".status.failed > 2", "status": "error", "reason": "Too many failures"
    }],
    "dashboards": [{ "title": "Fleet overview", "panels": [ /* query + panel type */ ] }],
    "aliases": [{ "alias": "cost", "resource": "acme/v1/CostReport" }],
    "prompts": [{ "id": "cost-review", "title": "Review cluster cost", "template": "..." }]
  }
}
```

- **Verb whitelist** cho actions (`openUrl`, `scale`, `restart`, `portForward`, `execTemplate`, `applyTemplate`...) — core thực thi qua đúng policy engine + RBAC + approval như action built-in → an toàn by construction.
- `when` clause dùng chung grammar với keybindings.
- Phủ được phần lớn use-case nội bộ kiểu k9s plugin/Headlamp hooks **mà không cần sandbox**.

### 3.3 Tầng 3 — Code plugin (P5, thiết kế API từ P3)

| Loại | Runtime | Dùng cho | Cách ly |
|---|---|---|---|
| **3a. UI plugin (JS/TS)** | ES bundle trong **iframe sandbox** (CSP chặt, không same-origin), RPC `postMessage` | Panel/detail tab/dashboard tuỳ ý, chart riêng | Host API tường minh: `ui.registerPanel`, `resources.list/watch` (qua cache k8x), `actions.request` (đi qua policy+approval), `settings`, `theme tokens`. Không DOM access vào app chính, không fetch tự do |
| **3b. WASM plugin** | `wasm32-wasip2` + wasmtime trong Rust (mô hình Zed) | Logic: analyzer, linter manifest, cost calculator, **tool provider cho AI agent** | WASI + capability grant theo manifest (`k8s:read:<gvr>`, `net:allow:<host>`, `fs:none` mặc định); timeout + memory cap |
| **3c. MCP server** | Process ngoài, cấu hình qua `mcp.json` | Mọi thứ MCP ecosystem có sẵn (Prometheus, Git, cloud, k8s servers...) | Đúng cơ chế MCP client đã thiết kế (PLAN §8.2): allowlist, audit, policy engine, tool poisoning protection |

- **Chuẩn hoá trên 3 manifest chung** (`k8x.plugin.json` với `entry.ui` / `entry.wasm` / `entry.mcp`) → một registry, một installer, một màn hình permission.
- **Capability grant lúc cài** (mô hình Headlamp Desktop Commands + mobile-style permission): dialog liệt kê quyền ("đọc Pod mọi namespace", "gọi action exec", "network tới api.acme.com") — user duyệt từng mục; grant lưu trong store, **revoke được**, mọi call audit.
- **Phân phối:** OCI artifact (GHCR/ACR bất kỳ) + index công khai publish lên **Artifact Hub** (kênh CNCF có sẵn, Headlamp đang dùng); in-app "Extensions" browser; **dev mode cài từ thư mục local** (Zed-style, bắt buộc có để bootstrap hệ sinh thái).
- **Signing (tuỳ chọn, khuyến nghị):** ed25519; plugin không ký vẫn cài được nhưng gắn nhãn "unverified" + quyền mặc định hẹp hơn (học Workspace Trust của VS Code).
- **Plugin API versioning:** `engines.k8x` semver; API surface có golden test; deprecation N+2 release + codemod/docs; `schema_version` trong manifest như Zed.
- **Tôn trọng hệ sinh thái có sẵn:** command `k8x plugin kubectl-<x>` bridge sang kubectl plugin convention; plugin có thể khai báo MCP server kèm theo (như Zed extension).

### 3.4 Nền tảng phải có trước (không phải "plugin feature", là kiến trúc)

1. **Command Registry** (C2) — P1: mọi action đăng ký ID ổn định + `when` context.
2. **Design token system** (C1) — P1: CSS variables OKLCH sinh từ `themes/*.json`.
3. **`k8x-config` engine** — P1: layered merge, JSONC preserve, schema generation, hot reload.
4. **Socket points trong UI** — P1/P2: detail-tab registry, column registry, action-menu registry, sidebar registry, panel/activity registry (Headlamp chứng minh đây là các điểm đục giá trị nhất).
5. **Policy hook cho host API** — P3: mọi lời gọi plugin đi qua cùng policy engine với AI agent.

---

## 4. Rủi ro & giảm thiểu

| Rủi ro | Giảm thiểu |
|---|---|
| JSONC preserve khi Settings UI ghi ngược (mất comment của user) | Prototype `k8x-config` ngay P1; nếu không đạt → fallback: UI chỉ sinh patch tối thiểu (range edit) |
| Plugin UI (iframe) leak dữ liệu qua RPC | Host API trả dữ liệu đã redact theo policy; không có `rawGet`; audit call |
| Marketplace trở thành vector supply-chain | Không auto-install; signing + verified label; quyền mặc định hẹp cho plugin unverified; pin version |
| `when` grammar phình to khó maintain | Bắt đầu subset nhỏ (equality, in, focus, has-permission), version hoá grammar |
| API vỡ giữa các release | Golden test cho manifest schema + host API; `engines.k8x` check lúc load, từ chối rõ ràng |
| Performance: nhiều watcher do plugin | Plugin dùng **chung cache/watcher của core** (không tự mở watch); quota per plugin |

## 5. Việc cần làm ngay (gắn roadmap)

- **P1:** `k8x-config` + `settings.json`/`keybindings.json`/`themes` + command registry + token system + Settings UI (JSON hai chiều).
- **P1 (bổ sung theo ADR-010):** `layout.json` persist (dock zones + Move-to-zone).
- **P2:** layout.json hai chiều (sửa tay ↔ kéo-thả UI), snippets/templates, socket points (detail tab/column/action registry), `mcp.json` per-cluster.
- **P3:** manifest schema `k8x.plugin.json` + L2 declarative (columns/actions/statusRules/aliases/prompts) + dev-mode cài plugin local; **thiết kế** host API L3 (ADR-008).
- **P5:** runtime host API iframe/WASM (`k8x-plugin-host`), capability grant UI, registry OCI + Artifact Hub index, signing (DECISIONS #27).

## 6. Câu hỏi mở

> **Đã chốt 2026-11-09 ([`DECISIONS.md`](../DECISIONS.md)):** (1) config dir = **`k8x`** (#5); (2) workspace scope = **`.k8x/` trong repo manifest** (#12); (3) Settings Sync v1 = **không, chỉ export/import** (#13); (4) registry = **OCI + Artifact Hub, làm ở P5** (#27); (5) SDK plugin = **TypeScript trước** (E).

## 7. Ghi chú bằng chứng (evidence, theo PRINCIPLES §C)

Tài liệu này dựa trên **tài liệu chính thức truy cập trực tiếp ngày 2026-11-09** (không qua nguồn thứ cấp): trang contribution-points của VS Code, trang developing-extensions của Zed, trang plugins của Headlamp. Ảnh chụp các trang nguồn sẽ đính kèm PR của tài liệu này theo rule E2 (design doc phải có diagram — đã có 1 mermaid; mockup Settings UI/Extensions browser sẽ bổ sung khi wireframe P1, EVD-PLAN-008-*).

## 8. Tham khảo

**VS Code (fetch 2026-11-09)**
- Contribution Points (danh sách đầy đủ + configuration schema + scope) — <https://code.visualstudio.com/api/references/contribution-points>
- Extension Manifest — <https://code.visualstudio.com/api/references/extension-manifest>
- When Clause Contexts — <https://code.visualstudio.com/api/references/when-clause-contexts>
- Extension Host — <https://code.visualstudio.com/api/advanced-topics/extension-host>
- Webview guide — <https://code.visualstudio.com/api/extension-guides/webview>
- Settings (user docs, các tầng settings.json) — <https://code.visualstudio.com/docs/configure/settings>
- AI contribution points (chatSkills/chatAgents/languageModelTools) — trong trang Contribution Points

**Zed (fetch 2026-11-09)**
- Developing Extensions (`extension.toml`, WASM `wasm32-wasip2`, `zed_extension_api`, MCP servers, dev extension) — <https://zed.dev/docs/extensions/developing-extensions>

**Headlamp (fetch 2026-11-09)**
- Plugins overview (khả năng, Artifact Hub, Desktop Command Capabilities, Cluster Registration Providers) — <https://headlamp.dev/docs/latest/development/plugins/>
- Plugin architecture — <https://headlamp.dev/docs/latest/development/architecture>

**Khác**
- k9s plugins/skins/aliases — <https://k9scli.io/topics/plugins/>, <https://k9scli.io/topics/skins/>
- kubectl plugin convention — <https://kubernetes.io/docs/tasks/extend-kubectl/kubectl_plugins/>
- Freelens extensions catalog — <https://github.com/freelensapp/freelens/wiki/Extensions>
