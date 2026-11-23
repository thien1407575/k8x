# k8x — Quy trình phát triển với AI, Security & Pipeline

> **Trạng thái:** Draft v0.3 · **Ngày:** 2026-11-09 · Bổ sung cho [`PLAN.md`](./PLAN.md) (§18) · Nguyên tắc chốt: [`PRINCIPLES.md`](./PRINCIPLES.md)
>
> Mục tiêu: dùng **Claude** (kiến trúc, review, phần nhạy cảm) + **OpenCode với model giá rẻ** (implement phần rủi ro thấp) để phát triển k8x nhanh, rẻ, nhưng **không hạ chuẩn security**.
>
> Tên model, giá và cú pháp config của tool bên thứ ba thay đổi nhanh — đối chiếu docs chính thức trước khi khóa (đánh dấu ⚠️ ở các chỗ cần xác minh).

---

## 0. TL;DR

1. **Chia việc theo rủi ro (Zone A/B/C), không theo file.** Zone A (auth, policy, secret, MCP HTTP, release) chỉ Claude/người viết. Zone C (UI, glue, docs) giao model rẻ. CI YAML (`.github/**`) là Zone A — model rẻ chỉ được *đề xuất* trong PR.
2. **CI là trọng tài, không phải lời tự báo của agent.** Mọi PR (người hay AI) qua cùng một bộ gate: fmt → clippy → test → deny/audit → secret scan → SAST → integration kind.
3. **Claude review mọi PR do model rẻ tạo**; Zone A/B thêm `security-reviewer`. Người duyệt (CODEOWNERS) **chưa bắt buộc** khi còn làm 1 mình (DECISIONS #6) — maintainer tự đọc diff rồi merge; bật bắt buộc khi có người thứ 2.
4. **Agent không bao giờ chạm dữ liệu thật**: không kubeconfig prod, không token, không log cluster thật. Chỉ dùng fixture kind/k3d.
5. **Một nguồn chỉ dẫn chung:** `AGENTS.md` (OpenCode đọc) — `CLAUDE.md` import lại `AGENTS.md` để hai tool không lệch nhau.
6. **Evidence-first:** mọi PR feature/design phải kèm **ảnh hoặc video** theo policy trong [`PRINCIPLES.md`](./PRINCIPLES.md) §C; job `evidence-check` (⏳ dự kiến P0 tuần 2, chưa có) sẽ chặn merge nếu thiếu — trước đó reviewer kiểm tay; Storybook/Playwright tự động chụp ảnh component bị sửa (§6.2).
7. **Stack & cấu hình đã có trong repo:** OpenSpec → OpenCode (OpenRouter) → CI guard (`scripts/ci/`) → PR-Agent + Claude review. Xem §1.4 và bản đồ file §5.1.
8. **Hai gate mỗi CS, nhiều lane song song (DECISIONS #46, §3.4):** G1 duyệt spec + thiết kế một lần, G2 review code một lần trên cả CS; review không chặn slice kế; tối đa một vòng sửa; nhiều CS chạy song song theo lane Rust/UI rồi vào merge train.

---

## 1. Vai trò & công cụ

### 1.1 Phân vai

| Vai | Tool | Model | Việc |
|---|---|---|---|
| **Architect / Planner** | Claude Code | Opus | ADR, thiết kế trait/interface, chia task, viết spec + test chấp nhận |
| **Security owner** | Claude Code (subagent `security-reviewer`) + người | Opus | Zone A, threat model từng feature, review bảo mật |
| **Reviewer** | Claude Code local + `claude-code-action` trên PR | Opus/Sonnet | Review mọi diff, chặn merge nếu có finding nghiêm trọng |
| **Implementer** | OpenCode | Model giá rẻ (chọn qua benchmark, §8) | Implement task Zone B/C theo spec, chạy test local |
| **Implementer nặng** | Claude Code | Sonnet | Task Zone B khó, hoặc task model rẻ fail 2 lần (escalation) |
| **Human maintainer** | — | — | Merge, duyệt Zone A, duyệt dependency mới, release |

### 1.2 Vì sao OpenCode

- Open source, chạy terminal, cấu hình agent/permission bằng file trong repo (`opencode.json`), đọc `AGENTS.md`.
- Hỗ trợ nhiều provider (Anthropic, OpenAI-compatible, OpenRouter, local Ollama...) → đổi model rẻ không đổi workflow.
- Có thể dùng chung model Claude khi cần (một tool, hai mức giá).

### 1.3 Phương án thay thế (nếu không dùng OpenCode)

| Framework | Điểm mạnh | Lưu ý |
|---|---|---|
| **Aider** | Git-native (mỗi edit một commit), architect/editor mode (model mạnh plan, model rẻ sửa) | Ít tính năng agent/tool hơn |
| **Codex CLI** | Sandbox mặc định tốt, mạnh về code | Gắn với model OpenAI |
| **Cline / Roo Code** | Trong VS Code, plan/act mode, đa provider | Phụ thuộc IDE, khó chạy headless trong CI |
| **Goose** | MCP-first, extensible | Hệ sinh thái nhỏ hơn |
| **Orca orchestration** (đã có trong môi trường) | Claude giám sát worker Codex/OpenCode trong worktree riêng | Phù hợp khi chạy nhiều task song song |

**Quyết định đề xuất:** Claude Code + OpenCode. Workflow trong tài liệu này không phụ thuộc tool — thay OpenCode bằng Aider/Codex chỉ cần đổi file config.

### 1.4 Stack đã chọn (11/2026)

| Lớp | Chọn | Ghi chú |
|---|---|---|
| Architect, review, Zone A | **Claude Code** (Opus) + subagent trong `.claude/agents/` | Skill có sẵn: `ecc:rust-review`, `security-review`, `ecc:kubernetes-patterns`, `ecc:mcp-server-patterns`, `ecc:tdd-workflow` |
| Spec-driven | **OpenSpec** (`@fission-ai/openspec`) | Nhẹ, theo từng change (proposal/design/tasks/spec delta), hỗ trợ Claude Code + OpenCode. Spec Kit/BMAD quá nặng cho team nhỏ |
| Implementer model rẻ | **OpenCode** + provider **OpenRouter** | Một key, dễ benchmark nhiều model. Dự phòng: Aider. Muốn giữ UI Claude Code mà đổi model: `claude-code-router`; team > 2 người: LiteLLM gateway |
| Ngữ cảnh Rust cho agent | MCP **rust-analyzer-mcp** + **rust-docs-mcp** | Giảm "đoán API" với `kube`/`rmcp`/`tauri`. Dự án nhỏ → pin version, review trước khi cài |
| Review trên PR | Lớp 1 **PR-Agent** (model rẻ) → lớp 2 **claude-code-action** (Zone A/B, branch `ai/*`) | Cả hai không chạy cho PR từ fork |
| Song song nhiều task | **Orca orchestration** / git worktree | Claude giám sát worker OpenCode |
| Theo dõi chi phí | `ecc:cost-tracking`, dashboard OpenRouter | §8 |

Skill cộng đồng cho Tauri/Rust (vd `dchuk/claude-code-tauri-skills`) **chưa được audit** — đọc kỹ, chỉ chép phần cần vào `.claude/skills/` của repo (Zone A).

---

## 2. Phân vùng rủi ro (Risk Zones)

| Zone | Ai viết | Review bắt buộc | Phạm vi (path) |
|---|---|---|---|
| **A — Đỏ** | Claude Opus hoặc người. **Model rẻ không được sửa.** | Claude `security-reviewer` + **1 người** (CODEOWNERS) | `crates/k8x-kube/src/auth/**`, `crates/k8x-kube/src/kubeconfig/**`, `crates/k8x-kube/src/client.rs` (luồng connect), `crates/k8x-agent/src/policy/**`, `crates/k8x-agent/src/approval/**`, `crates/k8x-store/**` (keychain, audit), `crates/k8x-config/**` (settings engine), `crates/k8x-mcp/src/http/**` (auth, Origin/Host), `crates/k8x-plugin-host/src/broker/**` (Capability Broker), `crates/k8x-term/src/sensitive/**` (SensitiveDetector), `**/redact*`, `.github/**`, `tauri.conf.json` (CSP), `crates/k8x-app/capabilities/**`, `deny.toml`, `zones.toml`, `AGENTS.md`, `CLAUDE.md`, `docs/agent/**`, `docs/vi/PRINCIPLES.md`, `opencode.json`, `.claude/**`, `.opencode/**`, `.mcp.json`, `.pr_agent.toml`, `scripts/ci/**`, `.devcontainer/**`, `rust-toolchain.toml`, `SECURITY.md` |
| **B — Vàng** | Model rẻ trên interface có sẵn; Claude Sonnet nếu khó | Claude review + 1 người | Phần còn lại của `k8x-core`, `k8x-kube`, `k8x-agent`, `k8x-mcp`, `k8x-acp`, `k8x-registry`, `k8x-helm`, `k8x-metrics`, `k8x-intent`, `k8x-term`, `k8x-plugin-host`, `k8x-app/src`; manifest dependency (`Cargo.toml/lock`, `ui/package.json`, lockfile) |
| **C — Xanh** | Model rẻ | Claude review (tự động trên PR); người merge | `ui/**` (trừ phần render dữ liệu untrusted, xem §4.3), `k8x-cli` output/format, `xtask/**`, docs, test bổ sung, i18n |

> Danh sách path chuẩn nằm ở `zones.toml` (bảng trên chỉ tóm tắt). "1 người" ở cột review: hiện chưa bắt buộc vì làm 1 mình (DECISIONS #6).
>
> **Quy tắc vàng:** ranh giới Zone được **enforce bằng máy** (CODEOWNERS + CI job `zone-guard`, §6.3), không dựa vào việc agent "tự giác".
>
> File chỉ dẫn/cấu hình của agent và CI (`AGENTS.md`, `opencode.json`, `.claude/**`, `.github/**`) là Zone A — chống agent tự nới quyền của chính nó (giống §7.4 PLAN cho agent sản phẩm). Model rẻ có thể *đề xuất* thay đổi CI YAML trong PR, nhưng merge cần maintainer.

---

## 3. Vòng đời một task

```mermaid
flowchart LR
  A[Planner Sonnet<br/>spec + feature.md + ui-ux.md<br/>+ test fail + câu hỏi mở] --> G1{G1 gate spec<br/>Opus duyệt 1 commit<br/>+ security review thiết kế<br/>nếu Zone A/B}
  G1 -- sửa --> A
  G1 -- APPROVED --> B{Zone?}
  B -- A: change riêng, làm trước --> C[Claude Opus viết<br/>Fable duyệt]
  B -- B/C --> D[OpenCode + model rẻ<br/>lane Rust hoặc lane UI<br/>2–3 slice / CS]
  D --> E[Verifier từng slice<br/>just check hoặc just ui-check<br/>+ just guard]
  E -- fail x2 --> F[Escalate: Claude Sonnet]
  E -- pass, làm tiếp slice sau --> D
  E -- hết slice --> G2{G2 review cả CS<br/>+ security-reviewer nếu A/B<br/>tối đa 1 vòng sửa}
  C --> G2
  F --> G2
  G2 -- BLOCKER/HIGH --> D
  G2 -- pass --> T[Merge train<br/>2–3 CS → integration<br/>just check + e2e Kiri]
  T --> H[PR + CI gates §6<br/>+ PR-Agent / Claude review]
  H --> K[Maintainer merge]
```

### 3.0 Gate thiết kế — chưa duyệt design thì không code (DECISIONS #28)

- **Mọi change còn phải code** (CS-04 vòng sửa, CS-05 trở đi) phải có `feature.md` — hành vi đánh số B1..Bn map tới test, luồng, trạng thái, lỗi, out of scope — và `ui-ux.md` nếu chạm `ui/` — vị trí trong shell, mockup ASCII, component, đủ trạng thái loading/empty/error/disconnected, bàn phím/a11y. Template: `docs/agent/templates/feature.md`, `docs/agent/templates/ui-ux.md`.
- **Người viết (từ DECISIONS #46):** planner (Sonnet) viết `feature.md`/`ui-ux.md` **cùng lượt** với proposal/design/tasks và test đỏ — không còn stage designer riêng. **Người duyệt:** Claude Opus ở gate G1 (§3.4), ghi `design-review.md` với `VERDICT: APPROVED | CHANGES REQUIRED` + `Reviewed-Commit: <sha>` (SHA commit cuối chạm `feature.md`/`ui-ux.md`/`design.md`/`specs/`; `tasks.md` không tính vì được tick trong lúc build, test chấp nhận đã có test-integrity bảo vệ). Chỉ Claude Opus ghi `design-review.md` — planner, implementer và mọi agent `ai/oc/*` không được tạo/sửa. Sửa doc sau G1 → approval mất hiệu lực cho tới khi Opus duyệt phần diff và cập nhật `Reviewed-Commit` (Zone A/B: gồm cả `security-reviewer`); không review lại từ đầu.
- Doc mâu thuẫn acceptance test / interface đã frozen → **lỗi spec, chặn** (lập lại change); không duyệt, không để implementer tự "sửa".
- Script worker từ chối chạy khi chưa có `APPROVED` khớp SHA — hiện là script cục bộ ngoài repo của maintainer. ⏳ Cưỡng chế trong repo: đưa `openspec/changes/*/design-review.md` vào Zone A (`zones.toml`) + check SHA trong `scripts/ci` — change Zone A riêng (follow-up security review 2026-11-12). Tới lúc đó agent `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.
- Doc nền cho mọi change UI: `docs/vi/design/ui-shell.md`, `docs/vi/design/ipc-contract.md` (viết + duyệt trước CS-05).

### 3.1 Spec task — OpenSpec change `openspec/changes/<id>/`

Mỗi task là một OpenSpec change (`openspec init` đã chạy, §5.2): `proposal.md` (vì sao), `design.md` (interface cố định, Zone, threat model), `tasks.md` (file được phép sửa, lệnh kiểm tra, DoD), `specs/` (spec delta). Nội dung bắt buộc tương đương template dưới đây, chia vào các file đó; ID evidence dùng dạng `EVD-<change-id>-N`.

````markdown
# NNN — <tên task>
- Zone: B
- Implementer: opencode/<cheap-model> | claude/sonnet
- Files được phép sửa: crates/k8x-kube/src/logs.rs, crates/k8x-kube/tests/logs.rs
- Files CẤM sửa: mọi thứ khác (zone-guard sẽ chặn)
- Dependency mới: KHÔNG (cần thì dừng lại, ghi vào PR)

## Bối cảnh
<1–3 câu, link ADR>

## Interface (đã cố định — không đổi chữ ký)
```rust
pub async fn stream_logs(client: &Client, req: LogRequest) -> Result<LogStream, KubeError>;
```

## Acceptance tests (đã có, đang fail)
- `cargo nextest run -p k8x-kube logs::`
- Integration: `just it logs` (kind)

## Security acceptance (Zone A/B bắt buộc)
- Threat model ngắn: input từ đâu, tin cậy tới đâu
- Test: token/Secret không xuất hiện trong log/output

## Evidence plan (bắt buộc — PRINCIPLES §C)
- EVD-NNN-1: <loại: ảnh UI / video ≤90s / before-after / benchmark / diagram>
- EVD-NNN-2: ... (feature AI bắt buộc có video full vòng đời prompt→plan→approval→execute→verify)
- Cách chụp: Storybook story <tên> / Playwright flow <tên> / quay tay trên fixture cluster

## Ràng buộc
- Không `unwrap()`/`expect()` ở production path
- Không log body/token; dùng field `tracing` đã redaction
- Giới hạn buffer 50k dòng

## Definition of Done
- [ ] `just check` xanh
- [ ] Không thêm `unsafe`, không thêm dependency
- [ ] PR description có mục AI disclosure
- [ ] **Evidence đủ theo Evidence plan** (đính kèm PR: ảnh/video/link artifact CI, ID `EVD-NNN-*` khớp spec)
- [ ] Setting/command mới có JSON Schema + command ID (PRINCIPLES C2/C3) nếu chạm UI
````

### 3.2 Quy ước branch / commit / PR

- Branch: `ai/oc/NNN-slug` (OpenCode), `ai/cc/NNN-slug` (Claude Code), `feat/...` (người).
- Commit: Conventional Commits + trailer **bắt buộc** `AI-Assisted: <tool>/<model>` (vd `opencode/<model>`, `claude-code/claude-sonnet`); `Co-Authored-By: Claude ...` có thể thêm **bên cạnh**, không thay thế.
- PR template bắt buộc có:
  - **AI disclosure:** tool + model + link task spec.
  - **Zone** và danh sách file chạm Zone A (phải rỗng nếu implementer là model rẻ).
  - **Checklist security** (§4.2).
  - **Evidence** (PRINCIPLES §C): ảnh/video đính kèm trực tiếp PR (GitHub assets — không commit binary vào repo), ID `EVD-NNN-*` khớp spec; UI bugfix phải có before–after; feature AI phải có video full vòng đời.
- Review AI bắt buộc được bật theo **prefix branch `ai/*`** (`ai-review.yml`) — không cần label riêng.

### 3.3 Escalation & giới hạn

- Model rẻ fail CI **2 lần** cho cùng task → chuyển Claude Sonnet; fail tiếp → Claude Opus xem lại spec (thường spec sai/thiếu).
- Mỗi phiên agent có giới hạn: thời gian (ví dụ 30 phút), số lần chạy test, chi phí (theo dõi ở §8).
- Agent **không** được: sửa test chấp nhận để cho pass, thêm `#[ignore]`, hạ lint (`#[allow(...)]`) mà không giải thích trong PR — CI job `test-integrity` (§6.3) phát hiện.

### 3.4 Hai gate mỗi CS + lane song song (DECISIONS #46)

Mục tiêu: bỏ các vòng review chặn lặp lại theo từng slice và cho nhiều CS chạy cùng lúc.

**Hai gate mỗi CS**

| Gate | Ai | Nội dung | Chặn? |
|---|---|---|---|
| **G1 — spec** | Planner (Sonnet) viết; Opus duyệt | Một lượt: proposal, design (interface frozen), tasks, spec delta, `feature.md`, `ui-ux.md`, test đỏ, câu hỏi mở kèm đáp án đề xuất. Opus trả lời câu hỏi + sửa doc trong **một commit**; Zone A/B: `security-reviewer` duyệt **thiết kế** (threat model + interface) tại commit đó; sau đó Opus mới ghi `design-review.md` ở commit kế (`Reviewed-Commit` = SHA commit sửa; Zone A/B thêm dòng `Security-Design-Review: APPROVED`). Zone A/B chưa có security duyệt thiết kế thì không được ghi `APPROVED` | Có — chưa APPROVED thì không code |
| **Build** | Worker (OpenCode) + verifier | Chạy hết các slice B/C; verifier từng slice; Claude chỉ vào khi escalate | Không — slice sau không chờ review slice trước |
| **G2 — review** | Opus (Zone A/B thêm `security-reviewer`; Zone C: Sonnet) | Một lần trên diff của cả CS; với Zone A/B `security-reviewer` review code **đầy đủ theo checklist §4.2–4.3 và** kiểm khớp thiết kế đã duyệt ở G1 (G1 giảm việc làm lại, không thay cho review code) | Có — trước khi vào merge train |

- **Review không chặn:** slice xong và verifier PASS thì worker làm tiếp slice kế; review (nếu chạy sớm) chạy song song, finding thành task sửa xếp vào hàng đợi. **Ngoại lệ chặn:** slice định nghĩa interface mà slice sau phụ thuộc (Zone B: review chặn gồm cả `security-reviewer`), và mọi thứ Zone A.
- **Tối đa một vòng sửa:** BLOCKER/HIGH → sửa → chỉ review lại **diff sửa**. MED/LOW/NIT và residual đã chấp nhận ghi vào CS-H2 (kèm change id + `file:line`), không mở vòng mới. Danh sách residual đã chấp nhận phải nằm trong prompt của lần review đầu, mỗi mục ghi nguồn (dòng DECISIONS hoặc id review trước). **Giới hạn này chặn số vòng review, không chặn mức độ:** CS còn BLOCKER/HIGH mở (kể cả do diff sửa sinh ra hoặc để sót) thì **không vào merge train** — dừng, báo maintainer (lập lại kế hoạch hoặc tách). Chỉ maintainer được chấp nhận residual; `security-reviewer` vẫn được nêu lại residual nếu change làm đổi mức phơi nhiễm; tác giả và code reviewer không được hạ mức finding của `security-reviewer`.
- **Pin hợp đồng, không pin cấu trúc:** test chấp nhận không pin số đếm hay danh sách đầy đủ (số lệnh trong registry, bảng keybinding). Dùng bất biến: id không trùng, đúng prefix, mục X **có**/**không có**. **Ngoại lệ:** khi chính danh sách đầy đủ là hợp đồng bảo mật (allow-list capability/permission Tauri, CSP, allow-list lệnh IPC, tập lệnh agent được phép/bị cấm, danh sách key redaction, mọi test thuộc Zone A — không chắc thì coi là hợp đồng bảo mật) thì vẫn pin chính xác; implementer không được tự sửa test đã đóng băng — đổi pin vẫn là việc của planner/Claude theo test-integrity. Nhờ vậy hai CS cùng thêm lệnh không phải re-pin. Test mới viết theo bất biến thì không phát sinh `integrity-ack`; **sửa/nới một pin đã có vẫn cần `integrity-ack`**, và nếu là hợp đồng bảo mật thì cần Opus + `security-reviewer` duyệt, không phải planner tự quyết.
- **Zone A tách change riêng:** phần Zone A của một tính năng là change nhỏ riêng, làm trước (Opus viết, Fable duyệt — DECISIONS #41); các slice B/C phụ thuộc chỉ bắt đầu sau khi change Zone A đã được Fable duyệt.
- **Slice:** khoảng 2–3 slice mỗi CS; slice là commit checkpoint để verifier chạy, không phải đơn vị review.

**Lane song song**

- Mỗi worker một worktree (một writer mỗi worktree). Các worktree **dùng chung một cargo target dir**; chỉ lệnh cargo xếp hàng qua lock của cargo, phần đọc/viết code chạy song song. `CARGO_BUILD_JOBS=2` giữ nguyên.
- **Lane Rust:** tối đa 2 worker. **Lane UI:** 1 worker, verifier chạy `just ui-check` **và `just guard`** (không cargo), và đánh rớt slice nếu diff có đường dẫn ngoài `ui/` và thư mục `openspec/changes/<id>/` của change, hoặc chạm `ui/src/lib/bindings.ts`, `ui/package.json`, `ui/pnpm-lock.yaml` — slice đó thuộc lane Rust (cũng như slice đổi DTO Rust hoặc cần `just gen-types`). Change ở lane UI vẫn được `just check` ở merge train và CI trước khi merge phủ.
- **Chỉ ghép CS không chạm cùng file nóng:** `ui/src/App.tsx`, command registry, `ui/src/lib/bindings.ts`, `docs/vi/TASKS.md`. Trùng thì chạy nối tiếp.
- **Merge train:** gom 2–3 nhánh CS đã qua G2 vào nhánh integration, chạy **một lần** `just check` + e2e Kiri; đỏ thì bisect theo nhánh. Không chạy e2e khi một pipeline đang build.
- **Đo:** mỗi pipeline ghi thời gian từng stage (worker, verifier, chờ Claude), thời gian chờ lock cargo và RAM trống. Pilot: CS-22 (Rust) ∥ 25-2 (UI), rồi thêm 24-1. Chờ lock nhỏ → mặc định; lớn → quay về 1 worker Rust. ⚠️ Chưa kiểm chứng: hai worktree chung target dir có làm cargo rebuild chéo nhau hay không.
- Script vận hành (worker/verifier/pipeline/queue) là script cục bộ ngoài repo của maintainer; quy tắc trong repo là `docs/agent/01-workflow.md`.

---

## 4. Security scope

5 lớp: (4.1) an toàn **quy trình dev có AI**, (4.2) an toàn **code sản phẩm**, (4.3) an toàn **Tauri/UI**, (4.4) **supply chain & release**, (4.5) **quản lý lỗ hổng**.

### 4.1 Security của quy trình dev dùng AI agent

| Mối đe doạ | Biện pháp |
|---|---|
| Agent đọc/lộ secret của dev (kubeconfig, token cloud, SSH key) | Chạy agent trong **devcontainer/worktree** không mount `~/.kube`, `~/.aws`, `~/.ssh`; `KUBECONFIG` trỏ tới cluster kind tạm; permission tool deny đọc ngoài repo |
| Gửi dữ liệu nhạy cảm cho provider bên thứ ba | **Phân loại dữ liệu:** source code (Apache-2.0, công khai) → được gửi; kubeconfig/token/log cluster thật/dữ liệu khách hàng → **cấm gửi** mọi provider; dữ liệu nội bộ (nếu có) → chỉ provider có DPA hoặc model local |
| Prompt injection từ nội dung repo/issue/PR/dependency (README crate, comment, issue người ngoài viết) | Agent không tự xử lý issue từ người ngoài; nội dung ngoài coi là untrusted; agent không có quyền `git push` vào `main`, không có quyền release; mọi hành động tác động ra ngoài đi qua người |
| Agent chạy lệnh phá hoại (`rm -rf`, `git push --force`, `curl \| sh`) | Permission OpenCode/Claude Code: `bash` mặc định `ask`, allowlist `cargo`/`pnpm`/`just`/`git status/diff/add/commit`; deny `git push`, `curl`, `wget`, `kubectl` |
| **Hallucinated / typosquat dependency** (slopsquatting) | Agent không được thêm dependency; `cargo-deny` với allowlist crate + source; PR thêm dependency → bắt buộc người duyệt; CI dùng `--locked` / `--frozen-lockfile` |
| MCP server dùng cho dev agent bị độc | Allowlist MCP server trong `opencode.json` / `.claude/settings.json`; không cài MCP server chưa review; pin version |
| Agent tự nới quyền | `AGENTS.md`, `opencode.json`, `.claude/**`, `.github/**` là Zone A + CODEOWNERS |
| Code AI "trông đúng" nhưng sai logic bảo mật | Zone A cấm model rẻ; review 2 lớp (Claude + người); security acceptance test bắt buộc (§4.2) |
| Rò rỉ secret vào commit | `gitleaks` pre-commit + CI; GitHub secret scanning + push protection |

### 4.2 Security của code sản phẩm (SDL)

**Mỗi feature trong Zone A/B** phải có trong spec:

1. **Mini threat model** (STRIDE ngắn: dữ liệu vào từ đâu, tin cậy tới đâu, gì có thể bị lộ/phá).
2. **Security acceptance tests**, ví dụ:
   - Redaction: secret/token/header `Authorization` **không** xuất hiện trong log, audit, MCP output, context LLM.
   - Policy: tool `Destructive` bị chặn khi capability `ReadOnly`; LLM không gọi được tool đổi policy.
   - MCP HTTP: sai `Origin`/`Host` → 403; thiếu token → 401; body quá lớn → 413; vượt rate limit → 429.
   - Kubeconfig: file quyền rộng → cảnh báo; `insecure-skip-tls-verify` → cảnh báo rõ.
   - Exec plugin: không truyền env nhạy cảm ngoài khai báo; có timeout.
3. **Checklist review security** (Claude `security-reviewer` + người):
   - [ ] Không `unwrap`/`panic` ở đường xử lý input ngoài
   - [ ] Không log body, header auth, giá trị Secret
   - [ ] Input từ cluster/MCP/LLM/IPC coi là untrusted (validate schema, giới hạn kích thước)
   - [ ] Không `unsafe` mới (nếu có: lý do + `// SAFETY:` + người duyệt)
   - [ ] Không shell-out mới; nếu có (Helm): dùng args array, không nối chuỗi lệnh
   - [ ] RBAC check trước action ghi
   - [ ] Timeout + giới hạn tài nguyên

**Kiểm thử bảo mật liên tục:**

| Loại | Công cụ | Khi nào |
|---|---|---|
| Fuzz | `cargo-fuzz` cho parser kubeconfig, YAML multi-doc, MCP JSON-RPC, ExecCredential | Nightly |
| Prompt-injection red-team | Eval: label/annotation/log/event chứa chỉ thị giả; MCP server giả trả tool description độc | Nightly + trước release |
| Secret-leak test | Integration test với secret giả có marker, grep toàn bộ log/audit/output | Mỗi PR |
| DAST cho MCP HTTP | Test Origin/Host/auth/rate limit; k6 cho tải | Nightly |
| Security review thủ công | Trước M4 (AI + MCP beta) và M5 (public beta) | Theo mốc |

### 4.3 Security Tauri / UI

- **Capabilities Tauri 2:** chỉ mở command cần thiết cho từng window; không bật plugin `shell`/`fs` phạm vi rộng. File capability là Zone A.
- **CSP chặt** trong `tauri.conf.json`: không `unsafe-eval`, không load remote script (Monaco/worker đóng gói cục bộ, không CDN).
- **Render dữ liệu cluster** (YAML, log, event, annotation, output LLM dạng markdown): luôn escape; markdown renderer tắt raw HTML; cấm `dangerouslySetInnerHTML` với dữ liệu untrusted (ESLint rule).
- **IPC:** validate input mọi Tauri command ở phía Rust, không tin frontend.
- **Deep link / updater:** validate URL scheme; updater chỉ nhận manifest ký ed25519.
- **Terminal (xterm.js):** tắt mặc định escape sequence nhạy cảm (OSC 52 clipboard write, hyperlink tự mở).

### 4.4 Supply chain & release

| Biện pháp | Chi tiết |
|---|---|
| Pin GitHub Actions theo **commit SHA** | Renovate/Dependabot cập nhật SHA |
| `GITHUB_TOKEN` quyền tối thiểu | `permissions: contents: read` mặc định; nâng quyền theo job |
| Không dùng `pull_request_target` với code fork | Job dùng secret (AI review, ký) không chạy trên PR từ fork |
| Dependency policy | `cargo-deny` (advisories, bans, licenses, sources), `cargo-audit`, `cargo-vet` (tuỳ chọn) cho crate mới; `pnpm audit`, `osv-scanner` |
| Lockfile | Commit `Cargo.lock`, `pnpm-lock.yaml`; CI `--locked` / `--frozen-lockfile` |
| SBOM | `cargo-cyclonedx` + `syft`; đính kèm release |
| Provenance | `actions/attest-build-provenance` (SLSA build provenance) |
| Ký binary | Authenticode (Windows), Developer ID + notarization (macOS), ký `.deb`/`.rpm`/AppImage (GPG hoặc `cosign`) |
| Khoá ký | GitHub **Environment `release`** có required reviewers; ưu tiên cloud KMS/HSM; khoá updater ed25519 **không bao giờ** nằm trên máy dev hay môi trường agent |
| Reproducible build | Pin toolchain, `--locked`, `SOURCE_DATE_EPOCH`; so hash 2 lần build (mục tiêu P4) |
| Hardening runner | `step-security/harden-runner` (audit egress) cho job release |
| OpenSSF Scorecard | Chạy hàng tuần; mục tiêu ≥ 7 trước public beta |

### 4.5 Quản lý lỗ hổng

- `SECURITY.md`: kênh báo cáo riêng (GitHub Private Vulnerability Reporting), phản hồi trong 72h.
- SLA vá: Critical 7 ngày, High 30 ngày, Medium theo release kế tiếp.
- GitHub Security Advisories + CVE khi cần; changelog ghi rõ bản vá bảo mật.
- Dependabot security alerts; `cargo-audit` nightly trên `main` và nhánh release đang hỗ trợ.

---

## 5. File cấu hình trong repo & cài đặt

Cấu hình **thật** đã nằm trong repo — tài liệu này không chép lại nội dung để tránh lệch. Mọi file dưới đây là **Zone A**.

### 5.1 Bản đồ file

| File | Dùng bởi | Nội dung chính |
|---|---|---|
| `AGENTS.md` | OpenCode, Codex, Aider... (+ Claude qua `CLAUDE.md`) | Luật bắt buộc cho mọi agent, lệnh `just`, Definition of Done |
| `CLAUDE.md` | Claude Code | `@AGENTS.md` + vai trò architect/reviewer, skill nên dùng |
| `.claude/agents/security-reviewer.md` | Claude Code (Opus) | Review Zone A/B theo §4.2–4.3, chỉ đọc |
| `.claude/agents/task-planner.md` | Claude Code (Opus) | Tạo OpenSpec change + test chấp nhận đang fail |
| `.claude/agents/implementer.md` | Claude Code (Sonnet) | Nhận task escalation |
| `docs/agent/config-examples/claude-settings.json` | — (bản mẫu) | Permission + bật MCP cho Claude Code. **Tự review rồi copy** sang `.claude/settings.json` (agent không tự ghi file quyền của chính nó) |
| `opencode.json` | OpenCode | Format **V2**: `permissions` (list `action/resource/effect`, rule sau thắng), agent `implementer` (primary) + `explorer` (subagent, chỉ đọc), `mcp.servers` |
| `.mcp.json` | Claude Code | MCP `rust-analyzer`, `rust-docs` |
| `zones.toml` | `scripts/ci/zone-guard.sh` | Glob Zone A/B (nguồn duy nhất) |
| `scripts/ci/zone-guard.sh` | CI, `just guard`, pre-push | Phân loại file thay đổi; branch `ai/oc/*` chạm Zone A → fail |
| `scripts/ci/test-integrity.sh` | CI, `just guard` | Test bị xoá, `#[ignore]`/`.skip`, `#[allow(`, `eslint-disable`, `unsafe`, `unwrap/expect` ở `crates/*/src`, `dangerouslySetInnerHTML`, manifest dependency đổi → fail trừ khi có label `integrity-ack` |
| `justfile` | Dev + agent | `check` (gồm `gen-types`), `ui-check`, `guard`, `kind-up/down`, `it`, `setup` |
| `.github/workflows/ci.yml` | GitHub Actions | `detect` → `rust`, `ui` (tự bỏ qua khi chưa có code); integration (comment, bật ở P1) |
| `.github/workflows/guard.yml` | GitHub Actions | zone-guard + test-integrity; chạy lại khi gắn/bỏ label `integrity-ack` |
| `.github/workflows/scorecard.yml` | GitHub Actions | OpenSSF Scorecard (chỉ khi repo public) |
| `.github/workflows/security.yml` | GitHub Actions | gitleaks, osv-scanner; dependency-review + CodeQL (`actions` + JS/TS) khi repo public hoặc `HAS_CODE_SECURITY=true` |
| `.github/workflows/ai-review.yml` | GitHub Actions | `classify` (zone) → **PR-Agent** (model rẻ, mọi PR nội bộ) + **Claude** (branch `ai/*` hoặc chạm Zone A/B hoặc label `needs-claude-review`) |
| `.pr_agent.toml` | PR-Agent | Model OpenRouter, `require_security_review`, chỉ dẫn riêng cho k8x |
| `.github/CODEOWNERS` | GitHub | Owner duy nhất `@thien1407575` (maintainer + security owner, DECISIONS #6) |
| `.github/pull_request_template.md` | GitHub | AI disclosure, Zone, checklist security, Evidence |
| `SECURITY.md` | GitHub | Kênh báo cáo riêng, SLA |
| `deny.toml` | cargo-deny | Licenses allowlist, cấm registry/git lạ, cấm wildcard |
| `.pre-commit-config.yaml` | pre-commit | gitleaks, `cargo fmt`, zone-guard (pre-push) |
| `.devcontainer/devcontainer.json` | VS Code / devcontainer CLI | Rust + Node 22 + Docker-in-Docker, không mount thư mục credential host. ⚠️ VS Code mặc định vẫn forward git credential helper + SSH agent — tắt trong user settings (`dev.containers.gitCredentialHelperConfigLocation: none`, bỏ SSH agent) khi chạy agent |
| `.gitattributes` | Git | Ép LF cho `*.sh`, `justfile`... (máy Windows bật `autocrlf`) |

Mọi action trong workflow được **pin theo commit SHA** (comment ghi tag lúc pin). Dữ liệu PR (`github.head_ref`...) chỉ truyền vào `run:` qua `env:` — không nội suy `${{ }}` trực tiếp (chống script injection).

### 5.2 Cài đặt lần đầu (P0 tuần 1)

```bash
# 1. Tool dev
cargo install --locked just cargo-nextest cargo-deny rust-analyzer-mcp rust-docs-mcp
npm install -g @fission-ai/openspec@1.16.1      # cần Node >= 22.12 — pin (§4.1); nâng version = PR riêng, review lại file openspec sinh trong .claude/ + .opencode/ (Zone A)
# + kind, gitleaks, pre-commit (pipx install pre-commit)
# + OpenCode **v2.x** (installer chính thức → ~/.opencode/bin). `opencode.json` dùng config V2 (`permissions`/`agents`);
#   bản V1 (npm `opencode-ai@1.x`) báo "V2 permissions are not supported" → gỡ: npm uninstall -g opencode-ai

# 2. OpenSpec — chọn Claude Code + OpenCode khi được hỏi
openspec init

# 3. Hook local
pre-commit install && pre-commit install --hook-type pre-push && pre-commit autoupdate

# 4. Claude Code permission (review trước!)
cp docs/agent/config-examples/claude-settings.json .claude/settings.json   # rồi xoá khoá "_comment"
```

Trên GitHub:
1. Secrets: `ANTHROPIC_API_KEY`, `OPENROUTER_KEY` (+ `GITLEAKS_LICENSE` nếu repo thuộc Organization). Cài **Claude GitHub App** (trong Claude Code: `/install-github-app`) để `claude-code-action` comment được.
2. Thay model `REPLACE_WITH_CHEAP_MODEL` trong `opencode.json` và `.pr_agent.toml` (sau benchmark §8).
3. CODEOWNERS đã trỏ về `@thien1407575`; tách team khi có thêm người.
4. Tạo label: `integrity-ack`, `needs-claude-review`, `evidence:n/a`.
5. Bật: branch protection (§6.4), Private Vulnerability Reporting, secret scanning + push protection, Dependabot alerts.
6. Bật Renovate hoặc Dependabot cho `github-actions` để cập nhật SHA.
7. Repo đang **private**: CodeQL + dependency-review cần GitHub Code Security → khi có, đặt repository variable `HAS_CODE_SECURITY=true`; Scorecard (`scorecard.yml`) chỉ chạy khi repo public.

### 5.3 Vòng làm việc hằng ngày

```bash
# Claude Code (Opus) — tạo change
claude  > dùng subagent task-planner: "tạo OpenSpec change cho <hạng mục PLAN>"
git switch -c ai/oc/<change-id>

# OpenCode (model rẻ) — implement
opencode --agent implementer   > "implement openspec/changes/<change-id>"
just check && just guard

# Claude Code — review trước khi mở PR (Zone A/B)
claude  > dùng subagent security-reviewer
gh pr create --fill            # CI + PR-Agent + Claude review tự chạy
openspec archive <change-id>   # sau khi merge
```

> ⚠️ Cú pháp CLI (`opencode --agent`, `openspec archive`...) và schema của OpenCode/PR-Agent/cargo-deny có thể đổi theo version — chạy thử và chỉnh khi cài lần đầu.

---

## 6. Pipeline CI/CD

### 6.1 Tổng quan các tầng

```mermaid
flowchart TB
  subgraph L0[Local / agent]
    PC[pre-commit: gitleaks, cargo fmt; pre-push: zone-guard]
  end
  subgraph L1[PR - fast gates]
    F1[fmt + clippy -D warnings]
    F2[nextest unit + doc]
    F3[tsc + eslint + vitest]
    F4[zone-guard + test-integrity]
  end
  subgraph L2[PR - security gates]
    S1[cargo-deny + cargo-audit]
    S2[pnpm audit + osv-scanner]
    S3[gitleaks]
    S4[CodeQL / Semgrep]
    S5[dependency-review]
  end
  subgraph L3[PR - integration & review]
    I1[kind integration]
    I2[secret-leak test]
    I3[build-check 3 OS]
    R1[Claude review]
    R2[security-reviewer nếu Zone A/B]
  end
  subgraph L4[Nightly]
    N1[fuzz]
    N2[red-team prompt injection]
    N3[E2E 3 OS]
    N4[perf benchmark]
    N5[MCP DAST]
    N6[Scorecard weekly]
  end
  subgraph L5[Release - tag]
    RL1[build native 3 OS --locked]
    RL2[SBOM + provenance]
    RL3[ký + notarize - env release có người duyệt]
    RL4[updater manifest ký ed25519]
    RL5[GitHub Release + checksums]
  end
  L0 --> L1 --> L2 --> L3 --> M[Merge main] --> L4
  M --> L5
```

### 6.2 Bảng job

| Job | Công cụ | Trigger | Chặn merge? |
|---|---|---|---|
| `fmt` | `cargo fmt --check`, `prettier --check` | PR | ✅ |
| `lint` | `cargo clippy --workspace --all-targets --locked -- -D warnings`, `eslint` | PR | ✅ |
| `test` | `cargo nextest run --workspace --locked`, `cargo test --doc`, `vitest` | PR | ✅ |
| `typecheck-ui` | `tsc --noEmit` | PR | ✅ |
| `zone-guard` | `scripts/ci/zone-guard.sh` (đọc `zones.toml`): branch `ai/oc/*` chạm path Zone A → fail | PR | ✅ |
| `test-integrity` | `scripts/ci/test-integrity.sh`: test bị xoá, `#[ignore]`/`.skip`, `#[allow(`, `eslint-disable`, `unsafe`, `unwrap/expect` ở `crates/*/src`, `dangerouslySetInnerHTML`, manifest dependency đổi | PR | ⚠️ cần người ack |
| `deny` | `cargo deny check` | PR + nightly | ✅ |
| `audit` | `cargo audit`, `pnpm audit --prod`, `osv-scanner` | PR + nightly | ✅ (High/Critical) |
| `secrets` | `gitleaks` + GitHub push protection | PR + push | ✅ |
| `sast` | CodeQL (JS/TS; Rust ⚠️ kiểm tra mức hỗ trợ) + Semgrep (Rust/TS) | PR | ✅ (High) |
| `dependency-review` | `actions/dependency-review-action` | PR | ✅ |
| `build-check` | `.github/workflows/build-check.yml` (CS-14): `cargo tauri build --debug` matrix Windows/macOS-arm64/Linux, tauri-cli =2.12.4, `contents: read`, không artifact | PR (paths) + push main | ✅ đã có — **chưa bắt buộc** (Q6) |
| `integration` | kind/k3d: watch, 410 Gone, logs, exec, port-forward, SSA conflict, RBAC 403 | PR (Linux) | ✅ |
| `secret-leak` | Integration với secret marker giả, grep log/audit/MCP output | PR | ✅ |
| `build-check` | `tauri build --debug` trên Win/macOS/Linux | PR chạm `k8x-app`/`ui`/`Cargo.lock` | ✅ |
| `evidence-check` | **chưa implement** — dự kiến `scripts/ci/evidence-check.sh` (P0 tuần 2): PR body phải chứa ảnh/video (link GitHub assets/attachment) hoặc label `evidence:n/a` + lý do; đối chiếu ID `EVD-*` với spec | PR | ✅ |
| `ui-shots` | Storybook build + Playwright screenshot mọi story của component bị sửa; upload artifact + bot comment link ảnh vào PR; Chromatic visual diff | PR chạm `ui/**` | ⚠️ diff ngoài chủ đích cần người ack |
| `pr-agent` | PR-Agent + model rẻ qua OpenRouter (`.pr_agent.toml`) — review lớp 1 | Mọi PR nội bộ | ❌ (comment) |
| `claude-review` | `anthropics/claude-code-action` (`ai-review.yml`) | Branch `ai/*`, PR chạm Zone A/B, hoặc label `needs-claude-review` | ✅ nếu Critical |
| `security-review-ai` | Claude subagent `security-reviewer` | PR chạm Zone A/B | ✅ nếu Critical/High |
| `fuzz` | `cargo-fuzz` (giới hạn thời gian) | Nightly | ❌ (tạo issue) |
| `redteam-eval` | Eval prompt injection cho agent + MCP | Nightly + pre-release | ✅ ở release |
| `e2e` | `tauri-driver` + Playwright, 3 OS | Nightly + pre-release | ✅ ở release |
| `perf` | Criterion, simulator 10k resource, k6 MCP HTTP | Nightly | ❌ (alert regression > 10%) |
| `scorecard` | OpenSSF Scorecard | Weekly | ❌ |
| `release` | build + SBOM + provenance + ký + updater manifest | Tag `v*` | Environment `release` cần người duyệt |

### 6.3 Guard scripts (`scripts/ci/`)

Chạy được cả local lẫn CI:

- `bash scripts/ci/zone-guard.sh origin/main [branch]` ✅ đã có, đã test: đọc `zones.toml` (danh sách glob Zone A/B; `.github/CODEOWNERS` hiện **viết tay** theo cùng danh sách — sửa zones.toml thì sửa CODEOWNERS trong cùng PR), so với `git diff --name-only`; fail nếu branch `ai/oc/*` chạm Zone A.
- `bash scripts/ci/test-integrity.sh origin/main` ✅ đã có, đã test (`INTEGRITY_ACK=true` khi PR có label `integrity-ack`): tìm trong diff các test bị xoá, `#[ignore]` mới, `#[allow(` mới, `unsafe` mới, `.unwrap()`/`.expect(` mới trong `crates/*/src/**`, dependency mới trong `Cargo.toml`/`package.json`.
- `scripts/ci/evidence-check.sh` ⏳ chưa làm: đọc PR body (GitHub API) — yêu cầu ≥1 media attachment/link nếu diff chạm `ui/**` hoặc spec có `Evidence plan`; kiểm tra ID `EVD-*` xuất hiện trong `openspec/changes/<id>/` tương ứng.

### 6.4 Branch protection cho `main`

- Bắt buộc PR. **Đang làm 1 mình (DECISIONS #6):** chưa bắt buộc approval (GitHub không cho tự approve) — thay bằng required checks + Claude review; bật ≥1 approval + CODEOWNERS review khi có người thứ 2.
- Bắt buộc các check ✅ ở §6.2 **đã có** — branch protection khớp theo **tên job**: `rust`, `ui`, `guard`, `gitleaks`, `osv-scanner`, `claude-review` (+ `dependency-review`, `codeql` khi bật Code Security). Job bị skip (chưa có code / không chạm Zone A/B) vẫn tính pass. Branch phải up-to-date; squash merge.
- Cấm force-push, cấm xoá branch; bot/agent **không** có quyền bypass.
- **Bắt buộc signed commits** (SSH signing, DECISIONS #26).

### 6.5 Workflow thực tế

Xem trực tiếp `.github/workflows/ci.yml`, `security.yml`, `ai-review.yml` (§5.1). Nguyên tắc đã áp dụng:

- `permissions: contents: read` ở mức workflow, nâng quyền theo job; `persist-credentials: false` khi checkout.
- Action pin theo SHA; `github.head_ref`/`base_ref` đi qua `env:` rồi dùng `"$HEAD_BRANCH"` trong script.
- Job `detect` tự bỏ qua `rust`/`ui` khi chưa có `Cargo.toml`+`Cargo.lock` / `ui/package.json`+`pnpm-lock.yaml` — repo trống vẫn xanh.
- `ai-review.yml` chỉ chạy khi PR từ cùng repo (không fork) và không phải draft.
- Chưa có: `integration`/`secret-leak` (bật ở P1), `build-check` 3 OS, `evidence-check`, `ui-shots`, `fuzz`, `redteam-eval`, `e2e`, `perf`, `release` — thêm theo lộ trình §9.

---

## 7. Môi trường dev cho agent

- **Devcontainer** (`.devcontainer/`): hiện có Rust (toolchain theo `rust-toolchain.toml`), Node 22 + pnpm (corepack), Docker-in-Docker, `just`, `cargo-nextest`, `cargo-deny`, thư viện WebKitGTK. **⏳ chưa có:** `kind`, `gitleaks` (cài tay hoặc thêm vào devcontainer). Không mount thư mục credential của host.
- **Cluster test:** `just kind-up` tạo cluster kind **trống**; kubeconfig tạm ở `./.tmp/kubeconfig` (gitignore). **⏳ P1:** fixture (namespace, Deployment, CRD mẫu, Secret giả có marker, user RBAC giới hạn) + test `secret-leak`.
- **Worktree mỗi task** (`git worktree add ../k8x-NNN ai/oc/NNN-slug`) để nhiều agent chạy song song không đụng nhau.
- **Lane song song (DECISIONS #46, §3.4):** các worktree dùng chung một cargo target dir (`CARGO_TARGET_DIR`), tối đa 2 worker Rust + 1 worker UI; `CARGO_BUILD_JOBS=2`.
- **Log phiên agent:** tóm tắt phiên (tool, model, lệnh đã chạy, kết quả test) trong PR description — không chứa secret — để audit được.

---

## 8. Chi phí & chất lượng model

- **Benchmark trước khi chọn model rẻ:** 5–10 task thật (Zone B/C) từ P0, chạy với 2–3 model ứng viên; đo tỉ lệ pass CI lần đầu, số vòng sửa, số finding review, chi phí/task. Chọn theo **chi phí trên mỗi PR merge được**, không theo giá token.
- **Theo dõi:** task, zone, implementer, model, số vòng CI, có escalation không, chi phí, thời gian.
- **Ngưỡng điều chỉnh:** escalation > 30% ở một loại task → chuyển loại đó lên Sonnet hoặc viết spec kỹ hơn.
- **Tiết kiệm context:** giữ `AGENTS.md` ngắn; spec task tự đủ thông tin.

---

## 9. Lộ trình áp dụng (gắn vào P0)

| Thời điểm | Việc |
|---|---|
| P0 tuần 1 | `AGENTS.md`, `CLAUDE.md`, `opencode.json`, `.claude/agents/*`, `zones.toml`, CODEOWNERS, PR template (kèm mục Evidence), `SECURITY.md`, `deny.toml`, branch protection |
| P0 tuần 1 | `ci.yml` (fast + security gates), gitleaks pre-commit, devcontainer, `just kind-up` |
| P0 tuần 2 | `scripts/ci/evidence-check.sh` (zone-guard + test-integrity đã có); job `ai-review` + `ui-shots` (Storybook + Playwright screenshot); benchmark model rẻ (§8) |
| P0 tuần 3 | Chạy thử full vòng đời với 3–5 task thật; chỉnh spec template |
| P1 | Integration kind + secret-leak test bắt buộc; build-check 3 OS |
| P3 | Red-team eval prompt injection, MCP DAST, fuzz MCP JSON-RPC |
| P4 | SBOM, provenance, ký 3 OS, reproducible build, Scorecard ≥ 7, security review thủ công |

---

## 10. Câu hỏi mở

> **Đã chốt 2026-11-09 — xem [`DECISIONS.md`](./DECISIONS.md) mục D:** (1) model rẻ = benchmark 3 ứng viên `grok-code-fast`, `deepseek-v3.x`, `qwen3-coder` + Haiku 5.5 làm mốc đối chứng, chọn theo chi phí/PR merge; (2) security owner = **@thien1407575**; (3) CI agent = **chỉ comment**; (4) ngân sách = bỏ qua, đặt hard limit trên OpenRouter/Anthropic Console; (5) **signed commits bắt buộc (SSH)**. Danh sách gốc giữ để tra lịch sử:

1. Model rẻ nào cho OpenCode? (quyết sau benchmark §8; có cần model local cho dữ liệu nội bộ không?)
2. Ai là **security owner** (người) duyệt Zone A?
3. Có cho agent trên CI tự sửa PR (auto-fix) không, hay chỉ comment? (Đề xuất: chỉ comment ở giai đoạn đầu.)
4. Ngân sách AI/tháng và ngưỡng cảnh báo?
5. Có bắt buộc ký commit (GPG/SSH/gitsign) không?
