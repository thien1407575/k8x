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
| CS-06 | UI: watch events → live table + filter | C | CS-03, CS-05 | ⏳ viết khi CS-05 gần xong | — |
| CS-07 | Settings L1: config IPC + Settings UI 2 chiều | A+C | CS-05 | ⏳ | — |
| CS-08 | Describe + Events + Inspector (activity) | B+C | CS-05 | ⏳ | — |
| CS-09 | YAML view/edit + dry-run diff + SSA apply | B+C | CS-08 | ⏳ | — |
| CS-10 | Exec terminal (portable-pty + xterm.js + SessionManager) | B+C | CS-05 | ⏳ | — |
| CS-11 | Port-forward + statusbar badge | B+C | CS-10 | ⏳ | — |
| CS-12 | Mutations có confirm: delete/scale/restart + RBAC check | A+B+C | CS-09 | ⏳ | — |
| CS-13 | Discovery + CRD browser + OpenAPI schema cho Monaco | B+C | CS-09 | ⏳ | — |
| CS-14 | Packaging 3 OS (icons thật, tauri build, CI build-check) | A | CS-05 | ⏳ | — |
| CS-15 | UI logs viewer: follow/pause, search, wrap, timestamps, previous, container, since/tail, "đang xem N dòng" (UXR-6) | C (+B nếu thêm IPC) | CS-04, CS-05 | ⏳ | — |
| CS-16 | Command palette + command registry + `:` resource jump (`:po`, `:ctx`, `:ns`) + `?` cheat-sheet (UXR-15/22) | C | CS-05 | ⏳ | — |
| UX-R1 | Nghiên cứu thói quen sử dụng của người dùng mục tiêu → yêu cầu `UXR-n` cho UI/UX | C (doc) | — | ✅ `ux-r1-user-habits-research/` | **DONE** — `docs/vi/research/user-habits.md` (APPROVED) |

> Gap (UX-R1 §5.2 #9): MCP server read-only (PLAN §1.2 MVP) chưa có change — task-planner tách sau CS-08.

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
  CS01 --> CS02 --> CS03 --> CS06
  CS02 --> CS04
  CS02 --> CS05 --> CS06
  CS05 --> CS07 & CS08 & CS10 & CS14
  CS08 --> CS09 --> CS12
  CS09 --> CS13
  CS10 --> CS11
```

## Việc chạy song song được (cho nhiều subagent cùng lúc)

- CS-03 và CS-04 (cùng dựa CS-02, không chạm file nhau).
- CS-07 (config/Settings) độc lập với CS-08 (Inspector) sau khi CS-05 xong.
- CS-14 (packaging) độc lập hoàn toàn sau CS-05.
- Mỗi subagent một **worktree riêng** (DEV-WORKFLOW §7) để không giẫm `Cargo.lock`.
