# Design: Terminal tích hợp — output của K8s CLI ánh xạ lên UI

> **Trạng thái:** Draft v0.2 (viết lại theo yêu cầu thật: *mapping output từ k8s CLI trong terminal của app*) · **Ngày:** 2026-11-09
> **Liên quan:** [PLAN.md](../PLAN.md) ADR-007 (Rust giữ PTY/grid) + ADR-009 (intent layer) · [ARCHITECTURE.md](../ARCHITECTURE.md) §5.4 · Demo: [`k8x-ui-demo.html`](./k8x-ui-demo.html) màn **Terminal ⇄ UI**

---

## 1. Yêu cầu (đã đính chính)

User chạy `kubectl` (và sau này `helm`, `stern`, `argocd`...) trong **terminal tích hợp của app**. App phải:

| # | Yêu cầu |
|---|---|
| Y1 | **Hiểu lệnh đang chạy** (argv + exit code) và ánh xạ sang UI: chip "↗ Open in Workloads/Inspector/Logs…" đúng view, đúng ns/selector |
| Y2 | **Output tương tác:** tên resource trong output **click được** → mở inspector/tab UI (dùng discovery cache, không cần API call thêm) |
| Y3 | **Mirror stream:** `get -w`, `logs -f`, `port-forward` → đề nghị mirror sang UI activity (watch table / log viewer / pf badge) chạy **song song, độc lập** với terminal |
| Y4 | **Bảo vệ dữ liệu nhạy cảm:** zone output của `get secret -o yaml`, token... → đánh dấu sensitive, **chặn mặc định** khỏi AI/timeline/persist |
| Y5 | **Không phá terminal:** passthrough 100%, không thêm latency cảm nhận được; mapping layer chết → terminal vẫn chạy |
| Y6 | Tái dùng **intent layer** (ADR-009): argv kubectl → cùng `CliParser` → `Intent` → cùng executor/policy như CLI bar `:` và UI click |

Ngoài phạm vi v1: sửa/che bytes trên màn hình terminal (breaks TUI — chỉ cảnh báo), auto-thực thi bất kỳ thứ gì thay user.

---

## 2. Cơ chế — pipeline phát hiện (Rust side)

```mermaid
flowchart LR
  PTY[PTY bytes<br/>portable-pty] --> VTE["alacritty_terminal<br/>(Rust là grid owner — ADR-007)"]
  VTE --> OSC["OSC 133 marks<br/>(shell integration tiêm khi mở terminal)"]
  VTE --> GRID[Grid lines + zones]
  OSC --> CD[CommandDetector<br/>command line, exit code]
  CD --> CP["CliParser (k8x-intent)<br/>kubectl get pods -n x → Intent"]
  GRID --> OL["OutputLinkifier<br/>header columns + token match<br/>discovery cache → link ranges"]
  CP --> EV1["event: term.commandDetected<br/>{cmd, intent, risk}"]
  OL --> EV2["event: term.links {ranges}"]
  VTE --> SD["SensitiveDetector<br/>Secret/token/KEY patterns"]
  SD --> EV3["event: term.sensitive {zone}"]
  EV1 & EV2 & EV3 --> UI["xterm.js: link provider +<br/>decorations chips + hover card"]
```

**Các quyết định chính:**

1. **Rust đọc song song stream bytes** qua `alacritty_terminal` (đã là nguyên tắc ADR-007: PTY/session state authoritative ở Rust). xterm.js vẫn là renderer duy nhất ở v1 — hai consumer của cùng byte stream, không sửa bytes.
2. **Shell integration OSC 133** (chuẩn VS Code/Windows Terminal đang dùng): app tự tiêm script cho bash/zsh/fish/pwsh khi spawn PTY → đánh dấu command start/end + exit code tin cậy. Fallback heuristic (prompt regex) nếu shell lạ.
3. **Không scrape output để điều hướng.** Intent từ **argv** mới là nguồn dẫn đường: `kubectl get pods -n checkout` → `Intent::Navigate(pods, ns=checkout)` → UI mở view từ **cache/API của chính k8x**. Output parsing chỉ dùng cho **linkify tên resource** (Y2) — nên vẫn đúng khi output bị pipe/màu/cụt.
4. **Linkify bằng discovery cache:** cột 1 của bảng output (`NAME`) khớp tên object đã có trong reflector store → sinh range; hover/click hỏi Rust metadata. Không khớp → không link (không đoán mò).
5. **Chế độ fidelity cao (P4, opt-in):** shim `k8x-kubectl` đứng đầu PATH **chỉ trong terminal của app** — passthrough kubectl thật, phát thêm OSC event (argv JSON, exit code, resourceVersion) → detection chính xác 100%, kể cả lệnh complex/alias. Không shim → heuristic, degrade gracefully.

---

## 3. Bảng ánh xạ hành vi

| Lệnh trong terminal | Phản ứng UI |
|---|---|
| `kubectl get pods -n checkout -l app=x` | Chip cuối dòng lệnh: **↗ Open in Workloads** (mở view + filter chips tương ứng); tên pod trong output = link → Inspector 📌 |
| `kubectl get pods -w` | Chip **⇆ Mirror watch** — bật → activity bảng watch riêng (nguồn từ watcher của k8x), terminal vẫn stream |
| `kubectl describe deploy/x` | Chip → Inspector deploy/x; section Events/Conditions trong output link sang tab UI tương ứng |
| `kubectl logs x -f --tail=500` | Chip **📌 Mirror → Logs activity** (search/filter/pause phía UI, cùng pod) |
| `kubectl exec -it x -- sh` | Chip → pod Inspector + activity Terminal này được pin 📌 |
| `kubectl port-forward svc/x 8080:80` | Badge ⇄ :8080 ở statusbar — **quản lý chung** (stop từ UI được, hết lệnh terminal thì badge hết) |
| `kubectl apply -f infra/app.yaml` | Chip **Diff** — mở Diff tab với file đó (dry-run SSA) + sau apply: verify rollout |
| `kubectl delete pod x` | Ghi timeline (risk Destructive, exit code) — **không** can thiệp; chip "Xem audit + events liên quan" |
| `kubectl get secret x -o yaml` | ⚠ zone **sensitive**: icon khoá, chặn "Ask AI"/copy vào timeline, không persist; hover: "structured copy đã redact" |
| `kubectl config use-context y` | Chip **đề nghị** chuyển cluster pill (user click mới chuyển — không auto) |
| Lệnh không nhận ra / CLI khác | Im lặng (không chip); P4+: grammar `helm/argocd/stern` qua plugin `contributes.cliGrammars` (ADR-008 L2) |

**Ask AI on selection:** bôi đen output → nút "✦ Ask AI" — chỉ vùng chọn được gửi, kèm cảnh báo nếu SensitiveDetector chạm zone; nội dung = untrusted (anti-injection, như mọi dữ liệu cluster).

---

## 4. UX chi tiết

- **Chip lệnh:** decoration mép phải dòng kết thúc lệnh (mô hình command decoration của VS Code terminal), gồm: icon verb + risk màu (none/xanh, Mutating/vàng, Destructive/đỏ, sensitive/khoá) + menu khi click (Open in UI · Mirror · Copy as k8x-intent · Ask AI).
- **Hover card trên link:** kind · ns · status (từ cache) · owner · actions nhanh (Open/Logs/Describe). Click = mở Inspector pin được (D8).
- **Terminal activity có sub-tab "Detected":** timeline lệnh của phiên (argv, exit, intent, actions) — mỗi entry là cánh cửa quay lại UI; zone sensitive chỉ hiện argv, không preview.
- **Mirror = độc lập:** UI mirror dùng watcher/log stream **của k8x** (không đọc terminal) → tắt terminal pane vẫn còn activity; mirror mặc định **OFF**, đề nghị 1 lần rồi nhớ theo verb (settings `terminal.mirror.suggest`).
- **Cấu hình (ADR-008 L1):** `terminal.shellIntegration: auto|off`, `terminal.detect.clis: ["kubectl","k","oc"]`, `terminal.mirror.*`, `terminal.linkify: on|off`, `terminal.sensitiveWarnings: on`.

---

## 5. An toàn (bất biến)

1. **Read-only trên terminal:** không sửa bytes, không tiêm phím, không giết process. Chỉ đọc + phát event.
2. **Secret-aware:** SensitiveDetector (pattern: `kind: Secret`, `token:`, `BEGIN ... PRIVATE KEY`, `password=`...) đánh dấu zone → loại khỏi: AI context (trừ khi user xác nhận tường minh), timeline preview, log app, persist SQLite. **Chính sách này không tắt được bằng config thường** (chỉ nới ở mức "hiện cảnh báo hay không").
3. **Không gì rời khỏi máy:** toàn bộ detection chạy local trong Rust; AI chỉ nhận vùng user chủ động chọn.
4. **Cách ly lỗi:** detector chạy task riêng, panic/lỗi → log + disable feature, terminal không ảnh hưởng (Y5).
5. **Shim (P4):** opt-in, ký, mã nguồn mở, chỉ hoạt động trong PTY do app spawn; không shim thì mọi thứ vẫn chạy mức heuristic.
6. Audit: hành động mở/mirror từ terminal ghi `actor=user:terminal-map` + argv hash, **không** ghi output.

---

## 6. Hiệu năng

- VTE parse task riêng, ngân sách throughput ≥ 50 MB/s; linkify chỉ chạy khi zone lệnh đóng (OSC 133 end) + debounce 100ms.
- Quét grid giới hạn 10k dòng cuối/phiên; link ranges gửi batch theo zone.
- xterm.js không đổi → không thêm latency render. Nếu sau này cần phân tích grid thời gian thực nặng (suggest, shell state) → cân nhắc renderer canvas single-grid (escape hatch TUICommander, đã ghi trong research ui-ux §3.5).

---

## 7. Triển khai

| Hạng mục | Chi tiết |
|---|---|
| Crate/module | crate **`k8x-term`** (chốt — có trong crate map ARCHITECTURE §2 + `zones.toml`): `PtyManager` (có), `GridOwner` (alacritty_terminal), `ShellIntegration` (injector 4 shell), `CommandDetector`, `OutputLinkifier`, `SensitiveDetector` |
| Tái dùng | `k8x-intent::CliParser` (ADR-009) parse argv kubectl → Intent; `IntentRenderer` cho "Copy as k8x-intent"; executor + policy chung |
| IPC mới | events: `k8x://term.commandDetected`, `k8x://term.links`, `k8x://term.sensitive`; commands: `term.openInUi(cmdId)`, `term.mirror(cmdId, on)`, `term.askAi(sessionId, range)` |
| UI | xterm.js `registerLinkProvider` (ask Rust theo position) + decorations API cho chip; hover card; sub-tab Detected |
| Test | Golden VTE fixtures (byte stream thật ghi từ kind: `kubectl get/describe/logs/apply` + màu + CJK + TUI `k9s`); test OSC injection trên bash/zsh/fish/pwsh; fuzz CommandDetector; e2e: script gõ lệnh vào PTY → assert events + UI state |
| Zone | `k8x-term` = Zone B; SensitiveDetector + phần chặn AI đặt trong `crates/k8x-term/src/sensitive/` = Zone A (đã khai báo trong `zones.toml`) |

---

## 8. Lộ trình

| Phase | Phạm vi |
|---|---|
| **P2** | Shell integration OSC 133 + CommandDetector + CliParser(argv) → chip "Open in UI" cho `get/describe/logs/exec`; linkify tên resource từ cache |
| **P3** | Mirror `-f`/`-w`/port-forward + SensitiveDetector + Ask AI on selection + timeline "Detected" |
| **P4** | Shim `k8x-kubectl` opt-in (exit code/fidelity cao); grammar plugin cho `helm/argocd/stern` |
| Future | Single-grid canvas renderer; gợi ý lệnh kế tiếp (AI, mặc định tắt); đồng bộ `kubectl config use-context` hai chiều |

---

## 9. Quan hệ với các bề mặt khác (intent layer)

Terminal mapping là **bề mặt phát hiện input** thứ tư của intent layer, bên cạnh: UI click, CLI bar `:` (draft cũ — giữ làm surface phụ cho điều hướng nhanh), deep link `k8x://`. Tất cả gặp nhau ở `Intent` → một executor/policy/audit. Thêm CLI mới = thêm grammar, không thêm đường thực thi.

## 10. Câu hỏi mở

> **Đã chốt 2026-11-09 ([`DECISIONS.md`](../DECISIONS.md)):** (1) chip = **xterm.js decorations**, fallback DOM overlay nếu spike fail (#15); (2) mirror mặc định **OFF + suggest** (#16); (3) detect **`kubectl`, `k`, `oc`** + `kubecolor` nếu rẻ (#17); (4) shim = quyết sau khi đo (E); (5) secret trên màn hình = **chỉ cảnh báo** (E). Còn mở: tiêu chí pass/fail cụ thể của spike decorations (viết trong OpenSpec change P2).

## 11. Tham khảo

- TUICommander — vì sao họ đọc grid từ `alacritty_terminal` + in-band OSC signalling: <https://tuicommander.com/blog/native-terminal.html>
- VS Code shell integration (OSC 133, command decorations) — <https://code.visualstudio.com/docs/terminal/shell-integration>
- xterm.js link provider / decorations — <https://xtermjs.org/docs/guides/hooks/>
- portable-pty / alacritty_terminal — <https://crates.io/crates/portable-pty>, <https://crates.io/crates/alacritty_terminal>
- kubectl reference (nguồn grammar) — <https://kubernetes.io/docs/reference/kubectl/>
- ADR-009 intent layer — [PLAN.md](../PLAN.md) · nghiên cứu terminal — [ui-ux.md](../research/ui-ux.md) §3.5
