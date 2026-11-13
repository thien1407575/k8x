# k8x — Task breakdown P0→P1 (danh sách lát cắt cho subagent)

> **Ngày:** 2026-11-09 · Nguồn: [`PLAN.md`](./PLAN.md) §6 · Quy trình: [`DEV-WORKFLOW.md`](./DEV-WORKFLOW.md)
> Mỗi lát cắt = **1 OpenSpec change** = 1 branch = 1 PR. Nguyên tắc: **CLI-first, lát dọc mỏng, test fail trước, evidence bắt buộc**.
> Spec chi tiết (proposal/design/tasks + test skeleton) nằm trong `openspec/changes/<change-id>/`. Spec được viết **just-in-time**: chi tiết hoá change kế tiếp khi change trước sắp xong (tránh spec cũ theo code).

## Trạng thái

| Change | Tên | Zone | Phụ thuộc | Spec | Trạng thái |
|---|---|---|---|---|---|
| CS-01 | kubeconfig + `k8x contexts` | A+C | — | ✅ `cs-01-kubeconfig-contexts/` | **DONE** (chờ PR) |
| CS-02 | connect + `k8x get pods` (list) | B | CS-01 | ✅ `cs-02-connect-get-pods/` | Ready |
| CS-03 | `k8x get pods --watch` (watcher) | B | CS-02 | ✅ `cs-03-watch-pods/` | Ready |
| CS-04 | `k8x logs` (stream) | B | CS-02 | ✅ `cs-04-logs/` | Ready |
| CS-05 | IPC + UI: contexts/pods table | B+C | CS-02 | ✅ `cs-05-ipc-ui-pods/` | Ready |
| CS-06 | UI: watch → **live table** (Rust-owned watch, event `watch-batch`, relist 410, reconnect state, unwatch/disconnect, bounded) + virtualized (TanStack Virtual) + **filter `/` lát 1**: text/regex/`!` (local), `-l`, `--field-selector`, `-n`, `-A` (server, ngưỡng UXR-10 = 2000 + "Load anyway"), chip server/local, lỗi cú pháp inline, lỗi selector đã làm sạch, density toggle (không persist), freshness "updated Xs ago" + `r` (UXR-19) — UXR-4/10/19/29 | B+C | CS-03, CS-05 | ✅ `cs-06-live-table/` | ✅ **DONE** (merged `ai/cc/p1-integration`) |
| CS-06b-1 | **Filter kubectl lát 2a** (UXR-29, tách từ CS-06b — 2026-11-12): lọc cột (`restarts>3`, `age<10m`, `status:X`, `ready!=n/n`, `node:x`), `--sort-by` (whitelist JSONPath, sort local), `-o wide` (no-op), cap input 8192/128 token, dán `kubectl\|kubecolor\|oc\|k get pods …` (chỉ parse text — **không bao giờ thực thi/shell-out**; bỏ cờ watch/credential theo **tên**), "Copy as kubectl" (quote POSIX, `--context` pin), codec route `?ns=&l=&fs=&sort=&o=&q=` (thuần, chưa nối router) — **Zone C thuần, không IPC/dep mới** | C | CS-06 | ✅ `cs-06b-1-filter-kubectl/` | 🔴 `[red]` — chờ design gate |
| CS-06b-2a | **Filter kubectl lát 2b-a** (tách từ CS-06b-2 — 2026-11-13): **tập con namespace UXR-12** — ruling: **N watch pods hiện có (mỗi ns 1), ≤ 6**, gộp/dedupe ở UI, lỗi từng ns cô lập, UXR-10 trên tập gộp (không bao giờ `-A` + lọc local); grammar `-n a,b,c`; **`-L`/`--label-columns`/`--show-labels`** (gõ + dán) với label **opt-in** trong `PodUpsert` (`includeLabels`; Rust sanitize + cap 32/317/63/4 KiB + redact key nhạy cảm; không log); cột label trong bảng; Copy as kubectl từ chối subset | B+C | CS-06b-1 | ✅ `cs-06b-2a-ns-subset-labels/` | 🔴 `[red]` — chờ design gate |
| CS-06b-2b | **Filter kubectl lát 2b-b** (tách lại 2026-11-13): **follow-up bảo mật 2a** (trần gộp 50 000 tính cả staging, ngưỡng 2000 theo snapshot dự kiến, tooLarge ⇒ placeholder chỉ còn số đếm; lượt mở mới chờ mọi lần đóng watch đang treo; `q` guard từ chối cờ label), sort click header tăng → giảm → bỏ + `--sort-by=-<path>` (riêng k8x; Copy as kubectl từ chối), route `L`/`sl`/`sort=-…`, **route của từng tab** (history Alt+←/→ áp lại filter — không bao giờ text thô), deep link `view.showWorkloads {route}` — **Zone C thuần**, không IPC | C | CS-06b-2a | ✅ `cs-06b-2b-columns-views/` (52 test, 41 đỏ) | 🔴 `[red]` — chờ design gate |
| CS-06b-2c | **Filter kubectl lát 2b-c** (tách từ 2b): resize/ẩn cột (UXR-11), autocomplete từ cache, shape "view có tên" (persist CS-07), picker namespace multi-select ở titlebar; (tuỳ chọn, Zone B) allow-list `labelKeys` | C (+B tuỳ chọn) | CS-06b-2b | 📝 proposal `cs-06b-2c-columns-autocomplete/` | ⏳ just-in-time |
| CS-07 | Settings L1: config IPC + Settings UI 2 chiều | A+C | CS-05 | ⏳ | — |
| CS-08 | Describe + Events + Inspector (activity) + **chọn row + phím chữ trên row** (`Enter/d/l/s/y/Shift+F`, ↑↓ chọn row — UXR-5; dời từ CS-05/06). **Tách:** **CS-08a** `cs-08a-row-keys-describe` = selection + phím (`l` → logs CS-15; `s`/`y`/`Shift+F` = hint "not available yet") + Inspector pod + `resource_describe_pod` (requests/limits/QoS/OOMKilled — DECISIONS #30); **CS-08b** tách tiếp: **CS-08b-1** `cs-08b-inspector-events` = `resource_events` (kind `Pod`) + mục Events trong Inspector pod; **CS-08b-2** `cs-08b-2-pod-spec` = `resource_describe_pod_spec` (DTO + command riêng, GET pod có trần 4 MiB qua `fetch_capped`, decode hẹp allow-list secret) + mục "Pod spec" (volumes/mounts/probes/tolerations/nodeSelector/affinity đếm) + nút copy-name (UXR-16) | B+C | CS-05, CS-15 | 🟡 08a ✅ · 08b-1 spec `[red]` · 08b-2 spec `[red]` (`cs-08b-2-pod-spec/`, branch `ai/oc/cs-08b-2-pod-spec`) | **Ready** 08b-2 (chờ design gate; implementer OpenCode) |
| CS-09 | YAML view/edit + dry-run diff + SSA apply | B+C | CS-08 | ⏳ | — |
| CS-10 | Exec terminal (portable-pty + xterm.js + SessionManager). **Pin context: overlay kubeconfig không chứa credential (DECISIONS #35)** — `KUBECONFIG=<overlay>;<file gốc>`; ghi/xoá overlay ở module kubeconfig (Zone A, security-reviewer). **Tách:** **CS-10a** `cs-10a-local-shell` = shell local ở bottom panel ghim context/namespace của window (overlay `k8x-kube::kubeconfig::overlay` Zone A + crate `k8x-term` + `terminal_*` IPC Channel/credit + xterm.js, banner pin lost/switched/WSL, `About terminal pinning`, `workbench.toggleTerminal` `agentAllowed:false`); **CS-10b** `cs-10b-pod-exec` = exec vào pod (sau 10a) | A+B+C | CS-05, CS-18a | ✅ `cs-10a-local-shell/` (105 test mới: Rust 57 — 41 đỏ trên Windows; UI 48 — 36 đỏ) · 10b proposal | 🔴 10a `[red]` (branch `ai/cc/cs-10-exec-terminal`) — Zone A trước, rồi security-reviewer |
| CS-11 | Port-forward + statusbar badge | B+C | CS-10 | ⏳ | — |
| CS-12 | Mutations có confirm: delete/scale/restart + RBAC check | A+B+C | CS-09 | ⏳ | — |
| CS-13a | **Discovery + bảng generic mọi kind (gồm CRD, printer columns)** — tách từ CS-13 theo UXR-26/28: aggregated discovery có cache, server-side Table API, không tải trước, ngân sách hiệu năng (CRD lag ở Freelens là pain point đã xác nhận) | B+C | CS-05 | 🟡 **13a-1** `cs-13a-discovery-generic-table/` (discovery + Table API + lib UI + adapter; design + test đỏ trên `ai/oc/cs-13a-discovery-generic-table`) · **13a-2** `cs-13a-2-generic-table/` (view `ResourceTable` cho activity `resources` + nối App; Zone C, không IPC mới; lối vào = palette CS-16a; design + test đỏ trên `ai/oc/cs-13a-2-generic-table`) | 13a-1 ✅ merged · **Ready** 13a-2 (chờ design gate; implementer OpenCode, escalation Sonnet) |
| CS-13 | OpenAPI schema cho Monaco (validate/autocomplete CRD trong editor) | B+C | CS-09, CS-13a | ⏳ | — |
| CS-14 | Packaging 3 OS (icons thật, tauri build, CI build-check) | A | CS-05 | ⏳ | — |
| CS-15 | UI logs viewer: follow/pause, search, wrap, timestamps, previous, container, since/tail, "đang xem N dòng" (UXR-6) — activity `logs` (bottom) mở từ nút "Logs" trên hàng pods; IPC **Channel + credit** (`logs_start`/`logs_ack`/`logs_stop`, `resource_pod_containers`), confirm "Stop and close" khi đóng tab đang stream | B+C | CS-04, CS-05, CS-18a | ✅ `cs-15-logs-viewer/` (design + test đỏ trên `ai/oc/cs-15-logs-viewer`) | **Ready** (chờ design gate; implementer OpenCode) |
| CS-16 | **Tách 2 lát (2026-11-13):** **CS-16a** (`openspec/changes/cs-16a-palette-registry/` — Zone C, UI-only, không IPC mới): command registry (ID ổn định, args JSON-Schema, `when`, `source`, `mutating`, audit — bề mặt cho CS-20, DECISIONS #33) + palette (`>` lệnh, `:` jump, `Ctrl+P` tìm loại resource) + switcher ns `Ctrl+Shift+N` / ctx `Ctrl+Shift+K` + `?` cheat-sheet + di trú phím global; **CS-16b** (`openspec/changes/cs-16b-resource-goto/` — Zone C, UI-only, không IPC mới, không lệnh registry mới; design + test đỏ trên `ai/oc/cs-16b-resource-goto`): go-to object 1 bước (Ctrl+P/`:`; pods từ cache watch, kind khác 1 trang Table 200/kind, trần UXR-10, Secret chỉ tên), dán `kind/name -n ns` / `ctx/ns/kind/name`, breadcrumb titlebar sửa được (đổi 1 cấp giữ cấp khác), recent/ghim trong phiên; supersede có chủ đích lỗi `:po nginx` của 16a. Phạm vi gốc: Command palette + command registry + **namespace switcher `Ctrl+Shift+N` (`workbench.switchNamespace`, UXR-3; dời từ CS-05/06)** + **tìm resource thống nhất (kind/alias/CRD → object)** + **go-to resource 1 bước** (gõ tên → mọi kind/ns, dán `kind/name -n ns`), breadcrumb sửa được, recent/ghim + `:` jump (`:po`, `:ctx`, `:ns`) + `?` cheat-sheet (UXR-15/22/26/27) | B+C | CS-05, CS-13a | 🟡 **16a** ✅ merged · **16b** design + test đỏ | **Ready** 16b (chờ design gate; implementer OpenCode, escalation Sonnet) |
| CS-17 | **Pod resource usage (metrics-server)**: usage per container + tổng pod cạnh request/limit, %req/%lim, nhãn nguồn + thời điểm mẫu, cột CPU/MEM tuỳ chọn, "—"+lý do khi không có metrics (UXR-30). Prometheus history/throttling = P2 — **Bước A** (ngay): `k8x-kube::metrics` (GET/LIST `metrics.k8s.io` có trần body, Quantity số nguyên, %req/%lim, lý do), command `resource_pod_usage` / `resource_pod_usage_list` (request/response, không task), helper UI thuần + `RefreshGate` (sàn 15 s) + adapter; **Bước B** (sau CS-08a merge): section Usage trong inspector + cột CPU/MEM | B+C | CS-08 (Bước B), CS-06b-1 (cột) | ✅ `cs-17-pod-metrics/` (design + test đỏ trên `ai/oc/cs-17-pod-metrics`) | **Ready** Bước A (chờ design gate; implementer OpenCode) · Bước B chờ CS-08a |
| CS-18a | **Shell foundation** (tách từ CS-18): activity model (`clusterId`+`namespace` pin), tab strip main/bottom/right + Move-to + Pin, history back/forward (`Alt+←/→`), Close all, nhãn context/stale per tab, ẩn/hiện zone, snapshot layout phía UI (không persist — CS-07) + đoạn **server version** trên banner (command `cluster_server_version`, dời từ CS-05/06) — ui-shell §13.3; UXR-1/14 | B+C | CS-05, CS-06 | ✅ `cs-18a-shell-foundation/` | ✅ **DONE** (merged `ai/cc/p1-integration`) |
| CS-18b | **Connecting `auth-wait`** (UXR-20): chờ login trình duyệt/MFA của exec credential plugin + Cancel + timeout → `Disconnected` (auth); dọn connect đang chờ khi window reload — chạm luồng exec plugin trong connect ⇒ **Zone A, Claude** (`crates/k8x-kube/src/auth/`) | A+B+C | CS-18a | ✅ `cs-18b-auth-wait/` | ✅ **DONE** (merged `ai/cc/p1-integration`; security-review MERGE-OK, LOW follow-ups ghi trong `design-review.md`) |
| CS-19 | **k8x MCP server — cluster tools read-only** (DECISIONS #33): `k8x mcp serve --stdio` / `--http` (rmcp), tool get/list/describe/logs/events/usage/discovery tái dùng code P1 (đọc có trần CS-H1/H1c), context pin per session, read-only mặc định, audit, output đánh dấu untrusted, HTTP chỉ localhost + token; security-reviewer bắt buộc | A+B | P1 xong (CS-08b-1, CS-13a-1, CS-17 A, CS-H1c) | ⏳ | — |
| CS-20 | **App-control MCP tools + agent skill pack** (DECISIONS #33): agent điều khiển **instance app đang chạy** qua command registry (mở activity/view, chọn context/ns/pod, filter, mở logs/inspector/YAML, đọc 'user đang nhìn gì'); không vượt quyền user, phá huỷ cần approval trong UI; skill pack runbook chẩn đoán + điều khiển app cho Claude Code/OpenCode (`k8x skill install`) | A+B+C | CS-19, CS-16 | ⏳ | — |
| CS-H1 | **Response hardening** — gom follow-up security review CS-08a/CS-15/CS-17 A/CS-13a-1/CS-08b-1: `Status.reason` chỉ token `^[A-Za-z]{1,64}$` + lỗi decode tĩnh (M3), decode có trần không `Value` cho metrics/table/discovery/events (M2/L1), bộ lọc ký tự vô hình chung Rust+UI (L2/L3), echo `clusterId` đã escape (L5), LOW CS-17 L1–L4 / CS-13a L4 / CS-08b L3; trần body lỗi (M1) = biến thể (B) ghi tài liệu — (A) chờ maintainer duyệt dep `http-body`. **Hai bước H1a → H1b**; **phải land trước CS-17 Bước B và CS-13a-2** | B+C | CS-08b-1, CS-13a-1, CS-17 A | ✅ `cs-h1-response-hardening/` (design + test đỏ trên `ai/oc/cs-h1-response-hardening`) | **Ready** (chờ design gate; implementer OpenCode) |
| CS-H1c | **Trần body lỗi (6A) + đo khuếch đại + follow-up review CS-H1** — `discovery::fetch_capped` v2 qua `Client::send` + `http-body` (DECISIONS #31): body 4xx/5xx ≤ 64 KiB, phân loại theo HTTP status (metrics/table/discovery/events); test allocator đếm byte (`unsafe` chỉ trong test, #31) cho khuếch đại; L1 lỗi transport tĩnh/lọc, L2 echo escape (connect cancelled, log validate), L3 `InspectorEvents` dưới StrictMode, L5 cap-trước-sanitize, L6 ngân sách 16 384 container/list, L8 `PodRow` qua bộ lọc chung. **Bốn bước H1c-1 → H1c-4** | B+C | CS-H1 | ✅ `cs-h1c-error-body-cap/` (design + test đỏ trên `ai/cc/cs-h1c-error-body-cap`) | **Ready** (chờ design gate; H1c-1/2 Sonnet, H1c-3/4 OpenCode) |
| CS-UI-Q1 | **Lỗ hổng chất lượng UI** (DECISIONS #36, `ui-quality.md` §4–§5): text nội dung chọn/copy được (`user-select: none` chỉ cho chrome), reduced-motion giữ phản hồi màu/opacity (bỏ ép `0.01ms`), theme **`k8x-light`** đủ token + `data-theme` trên `<html>` mặc định `auto` (persist = CS-07), scrollbar/`::selection`/caret/focus ring từ token, `tabular-nums` cho bảng, dark `faint` đạt AA; **icon SVG JSX** (`<Icon>`, 13 icon) thay mọi glyph-icon — **Zone C thuần**, không IPC/dep; follow-up Zone A: window theme `tauri.conf.json`; type-scale → `cs-ui-q2` | C | — | ✅ `cs-ui-q1-quality-gaps/` (67 test mới, 53 đỏ + 3 supersede) | 🔴 `[red]` — chờ design gate |
| UX-R1 | Nghiên cứu thói quen sử dụng của người dùng mục tiêu → yêu cầu `UXR-n` cho UI/UX | C (doc) | — | ✅ `ux-r1-user-habits-research/` | **DONE** — `docs/vi/research/user-habits.md` (APPROVED) |

> Gap (UX-R1 §5.2 #9): MCP server read-only (PLAN §1.2 MVP) chưa có change — task-planner tách sau CS-08.

**Thứ tự ưu tiên P1 sau CS-05** (theo tần suất dùng maintainer xác nhận 2026-11-11 — `research/user-habits.md` §2.1): trạng thái pod/resource + filter → logs → tìm resource/CRD → exec → port-forward, rồi mới tới YAML/mutation.

1. **CS-06** bảng live + filter `/` · 1b. **CS-18a** shell foundation (activity/tab/history + server version) · 1c. **CS-18b** auth-wait (Zone A, Claude) · 2. **CS-15** logs viewer · 2b. **CS-06b-1** filter kubectl lát 2a (lọc cột/sort/paste/copy-as-kubectl/route codec) → **CS-06b-2a** (UXR-12 tập con ns, `-L`/`--show-labels`) → **CS-06b-2b** (follow-up bảo mật 2a, sort header, route→history/deep link) → **CS-06b-2c** (UXR-11, autocomplete, view có tên, picker ns) · 3. **CS-08** describe/events/inspector (+ requests/limits/QoS/OOM) · 3b. **CS-17** pod usage qua metrics-server · 4. **CS-13a** discovery + bảng mọi kind/CRD · 5. **CS-16** palette + tìm resource thống nhất · 6. **CS-10** exec · 7. **CS-11** port-forward · 8. CS-07 settings · 9. CS-09 YAML · 10. CS-12 mutations · 11. CS-13 schema Monaco · CS-14 packaging chạy song song bất kỳ lúc nào. **Ngay sau P1 (DECISIONS #33):** 12. **CS-19** MCP server cluster tools read-only → 13. **CS-20** app-control tools + skill pack → rồi mới P2.

P2+ (terminal ⇄ UI mapping, CLI bar, topology, helm, metrics, dock/detach, window per cluster…): xem PLAN §6 — breakdown chi tiết sau khi P1 xong.

## Quy ước chung cho mọi change

1. **Branch:** `ai/oc/<change-id>` (model rẻ) hoặc `ai/cc/<change-id>` (Claude) từ `main`. Zone A → cấm `ai/oc/*` (zone-guard chặn).
2. **Test fail trước:** acceptance tests trong spec phải được commit TRƯỚC, chạy fail, rồi mới implement (implementer không sửa test — test-integrity chặn).
3. **Integration test cần kind:** gate bằng env `K8X_E2E=1` (do `just it` set); không có env → skip kèm log lý do. Không bao giờ gọi cluster thật trong `just check`.
4. **Dependency mới:** chỉ đúng danh sách ghi trong design.md của change; ngoài ra → dừng, hỏi.
5. **Evidence:** theo `docs/agent/04-evidence.md`, ID `EVD-<change-id>-N`, plan nằm trong design.md.
6. **Gate thiết kế (DECISIONS #28):** trước khi code phải có `feature.md` (+ `ui-ux.md` nếu chạm `ui/`) được Claude duyệt trong `design-review.md` (`VERDICT: APPROVED`, khớp SHA). Chưa duyệt → worker không chạy.
7. **Xong = DoD trong tasks.md tick đủ** + `just check` + `just ui-check` (nếu chạm ui/) + `just guard` xanh.

## Dependency graph

```mermaid
flowchart LR
  CS01 --> CS02 --> CS03 --> CS06 --> CS06b1 --> CS06b2
  CS02 --> CS04
  CS02 --> CS05 --> CS06
  CS05 --> CS07 & CS08 & CS10 & CS14
  CS08 --> CS09 --> CS12
  CS09 --> CS13
  CS05 --> CS13a --> CS16
  CS13a --> CS13
  CS04 --> CS15
  CS18a --> CS15
  CS05 --> CS15 & CS16
  CS06 --> CS18a --> CS18b
  CS10 --> CS11
```

## Việc chạy song song được (cho nhiều subagent cùng lúc)

- CS-03 và CS-04 (cùng dựa CS-02, không chạm file nhau).
- CS-07 (config/Settings) độc lập với CS-08 (Inspector) sau khi CS-05 xong.
- CS-14 (packaging) độc lập hoàn toàn sau CS-05.
- Mỗi subagent một **worktree riêng** (DEV-WORKFLOW §7) để không giẫm `Cargo.lock`.
