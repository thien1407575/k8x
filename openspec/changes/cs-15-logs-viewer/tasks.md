# CS-15 — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.

## Allowed files (exact)

Rust (Zone B):
- `crates/k8x-core/src/credit.rs` (thân `CreditWindow`; giữ chữ ký)
- `crates/k8x-core/src/subscription.rs` — **chỉ** thêm field prefix + thân `with_prefix`/`count_where`/`insert` dùng prefix; `new(cap)` phải vẫn ra `w-<n>`
- `crates/k8x-kube/src/log_stream.rs` (thân mọi hàm stub; giữ hằng số/chữ ký/kiểu wire)
- `crates/k8x-kube/src/logs.rs` — **chỉ** đổi visibility `fn` → `pub(crate) fn` của `validate_log_request`, `is_dns1123_label`, `is_dns1123_subdomain`, `map_log_error`; **không** đổi thân/chữ ký; `mod tests` trong file là READ-ONLY. `pump_lines`/`emit_line` (1 MiB, callback đồng bộ) **không** tái dùng — vòng đọc dòng IPC là code mới trong `log_stream.rs`
- `crates/k8x-app/src/logs.rs` (thân stub + kiểu nội bộ: `LogEntry`, pump, reader; giữ hằng số/chữ ký/kiểu wire)
- `crates/k8x-app/src/state.rs` — thêm `LogEntry` + field `logs` (+ `Default`)
- `crates/k8x-app/src/lib.rs` — **chỉ** thêm `logs::stop_window_logs(&app, &label).await` vào 2 hook (`on_page_load(Started)`, `WindowEvent::Destroyed`); `collect_commands!` đã có từ `[red]`
- `crates/k8x-app/src/commands.rs` — **chỉ** thêm `crate::logs::stop_cluster_logs(&state, …)` vào thân `cluster_disconnect` (sau khi gỡ connection) và nhánh `replaced.is_some()` của `cluster_connect`; không đổi command nào khác/chữ ký nào
- `ui/src/lib/bindings.ts` (**chỉ** regen; đã regen ở `[red]` — phải không drift)

UI (Zone C):
- `ui/src/lib/logs/text.ts`, `ui/src/lib/logs/ring.ts`, `ui/src/lib/logs/search.ts`, `ui/src/lib/logs/sessions.ts`
- `ui/src/lib/api.ts` — thân `podContainers`/`startLogs` (+ import `Channel` từ `@tauri-apps/api/core`, sửa header DECISIONS #14 cho khớp); không đổi adapter khác
- `ui/src/lib/shell/shellStore.ts` — **chỉ** hàm `setSession` + case reducer; không đổi hành vi CS-18a
- `ui/src/components/PodsTable.tsx` — **chỉ** cột actions khi có `onOpenLogs`
- `ui/src/components/logs/LogsView.tsx` (+ file con mới trong `ui/src/components/logs/` nếu cần, không test mới)
- `ui/src/App.tsx`
- `ui/src/index.css` (chỉ token nếu cần — không hex)
- `openspec/changes/cs-15-logs-viewer/**` trừ `design.md`/`tasks.md` phần Allowed/READ-ONLY/FORBIDDEN (evidence, tick DoD)

Planner / design-gate scope (không phải implementer): `docs/vi/TASKS.md`, `docs/vi/design/ipc-contract.md`, `docs/vi/design/ui-shell.md`, `feature.md`, `ui-ux.md` (designer), `design-review.md` (Claude).

Security-review hardening (Claude, after the implementer — see design-review.md §Post-implementation): `ui/src/lib/logs/search.ts`, `ui/src/components/logs/LogsView.tsx`, `crates/k8x-app/src/logs.rs` (`flush_if_credit`); new test `ui/src/lib/logs/search.hardening.test.ts`.

READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn):
- `crates/k8x-core/tests/{credit,subscriptions_prefix,wire_logs}.rs`, `crates/k8x-kube/tests/log_stream.rs`, `mod tests` trong `crates/k8x-kube/src/logs.rs`
- `ui/src/**/*.test.ts(x)` (mới: `lib/logs/*.test.ts`, `lib/api.logs.test.ts`, `lib/shell/shellStore.session.test.ts`, `components/PodsTable.logs.test.tsx`, `components/logs/LogsView.test.tsx`, `App.logs.test.tsx`; cũ: mọi file CS-05/06/18a/18b)
- `ui/src/lib/mock-data.ts` (fixture `MOCK_LOG_LINES`, `MOCK_POD_CONTAINERS` đã commit)
- Mọi test Rust cũ (`crates/*/tests/*.rs`)

FORBIDDEN: Zone A (`crates/k8x-kube/src/{auth,kubeconfig}/**`, `crates/k8x-kube/src/client.rs`, `crates/k8x-app/capabilities/**`, `crates/k8x-app/tauri.conf.json`, `crates/k8x-config/**`, `*redact*`, `docs/agent/**`, `zones.toml`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`); đổi chữ ký/hành vi `stream_logs`/`LogRequest`/`log_params` (CS-04) và mọi command/event đã frozen (CS-05/06/18a/18b); `activity.ts` (enum/`closeRequiresConfirm`/`activityTitle` giữ nguyên); `TabStrip.tsx`; persist layout (CS-07); phím `l`/chọn hàng (CS-08); mọi dependency mới (crate/npm); `cargo generate-lockfile`; `dangerouslySetInnerHTML`.

## Steps (mỗi layer xanh riêng trước khi sang layer sau)

```
export CARGO_TARGET_DIR=…/k8x-wt/.cargo-target CARGO_BUILD_JOBS=4
```

- [x] 0. Planner: acceptance tests + stub (đỏ) + `bindings.ts` regen + docs — commit `[red]`
- [x] 1. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED (VERDICT: APPROVED @ `6e2166e`, commit `8127aa3`)
- [x] 2. `k8x-core`: `CreditWindow`, `with_prefix`/`count_where` → `cargo nextest run -p k8x-core --locked -E 'binary(credit) | binary(subscriptions_prefix) | binary(subscriptions) | binary(subscriptions_cleanup)'` (commit `c5cb0a9`; thêm read-only `SubscriptionRegistry::get` cho ownership check của `logs_ack` — `995d6f9`, xem EVD-4)
- [x] 3. `k8x-kube`: `log_stream.rs` → `cargo nextest run -p k8x-kube --locked -E 'binary(log_stream) | binary(logs)'` (+ unit test `logs.rs` vẫn xanh) (commit `7743ffb`; tách `open_log_stream`/`pump_log_lines` — `f11c1b7`)
- [x] 4. `k8x-app`: `validate_logs_request` → `cargo nextest run -p k8x-core --locked -E 'binary(wire_logs)'`; rồi commands + pump + state + hook dọn dẹp → `cargo clippy --workspace --all-targets --locked -- -D warnings` (commit `62c41ca`)
- [x] 5. Bindings: `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` (BINDINGS-NO-DRIFT) (regen trong `just check` — không drift)
- [x] 6. UI thuần: `pnpm -C ui exec vitest run src/lib/logs src/lib/shell/shellStore.session.test.ts` (commit `3d31c9b`)
- [x] 7. Adapter: `pnpm -C ui exec vitest run src/lib/api.logs.test.ts`
- [x] 8. `PodsTable` + `LogsView`: `pnpm -C ui exec vitest run src/components/PodsTable.logs.test.tsx src/components/logs`
- [x] 9. `App.tsx` nối dây → `pnpm -C ui exec vitest run src/App` (App.logs + mọi App test cũ xanh **không sửa**)
- [x] 10. `just check` · `just ui-check` · `BASE_REF=d6e4169 just guard` · `just kind-up && just it log_stream` — thực chạy: `BASE_REF=ai/cc/p1-integration` (chỉ định dispatcher); cluster `k8x-test` đã tồn tại nên `kind get kubeconfig` thay `kind-up`; `just it "-E 'binary(log_stream)'"` (filter trần `log_stream` khớp 0 test vì nextest lọc theo tên test, không theo binary). Tất cả xanh — output thật trong EVD-4.
- [x] 11. `security-reviewer` (Zone B: stream IPC mới + nội dung untrusted lên DOM) — H1 (ReDoS) + L1 + L2 sửa (red `76acf34` → green); L3/L4/I1–I3 follow-up (design-review.md §Post-implementation)
- [x] 12. Evidence EVD-cs-15-1…4 vào `openspec/changes/cs-15-logs-viewer/evidence/` (EVD-4: output thật; EVD-1…3: manual check needed — không có GUI automation, kèm lệnh tái hiện + test đã phủ)

## Verification

```
cargo nextest run --workspace --locked
just gen-types && git diff --exit-code ui/src/lib/bindings.ts
pnpm -C ui exec vitest run
just check && just ui-check && BASE_REF=d6e4169 just guard
just kind-up && just it log_stream
just kind-up && pnpm -C ui build && KUBECONFIG=.tmp/kubeconfig cargo run -p k8x-app   # thủ công: EVD-1..3
```

## Trạng thái test lúc commit `[red]` (đo thật — nextest + vitest)

| File | Test | Với stub |
|---|---|---|
| `crates/k8x-core/tests/credit.rs` | 6 | **đỏ 6** |
| `crates/k8x-core/tests/subscriptions_prefix.rs` | 4 | **đỏ 2**; xanh 2 guard (`new` giữ `w-`, cap) |
| `crates/k8x-core/tests/wire_logs.rs` | 9 | **đỏ 4** (`validate_logs_request`); xanh 5 (shape/hằng số — chống drift) |
| `crates/k8x-kube/tests/log_stream.rs` | 18 | **đỏ 15**; xanh 3 (hằng số, pod rỗng, e2e skip không `K8X_E2E`) |
| Rust cũ | 174 | xanh, phải giữ xanh |
| `ui/src/lib/logs/text.test.ts` | 12 | **đỏ 9**; xanh 3 |
| `ui/src/lib/logs/ring.test.ts` | 6 | **đỏ 5**; xanh 1 (hằng số) |
| `ui/src/lib/logs/search.test.ts` | 11 | **đỏ 10**; xanh 1 |
| `ui/src/lib/logs/sessions.test.ts` | 10 | **đỏ 10** |
| `ui/src/lib/api.logs.test.ts` | 8 | **đỏ 8** |
| `ui/src/lib/shell/shellStore.session.test.ts` | 4 | **đỏ 2**; xanh 2 guard (no-op/không đụng focus) |
| `ui/src/components/PodsTable.logs.test.tsx` | 3 | **đỏ 2**; xanh 1 guard (không prop = bảng cũ) |
| `ui/src/components/logs/LogsView.test.tsx` | 18 | **đỏ 17**; xanh 1 (hằng số) |
| `ui/src/App.logs.test.tsx` | 7 | **đỏ 7** |
| UI cũ | 202 | xanh, phải giữ xanh |

Tổng: **Rust 211 test (27 đỏ)** · **UI 281 test (70 đỏ)**. Sau implement: Rust 211/211 · UI 281/281.

> Hiệu chỉnh N1 (đo lại bằng nextest lúc implement, `just check` run 693f5ae2): `log_stream.rs` = **18** test (đỏ 15, xanh 3) — N1 đúng. Nhưng "Rust cũ" = **174** (không phải 172): 211 tổng − 37 acceptance mới (6+4+9+18) = 174. Tổng **211** giữ nguyên (N1 ghi "tổng 209" là lấy 172 cũ + 37; committed tests là authoritative ⇒ 211). Đỏ acceptance: 6+2+4+15 = 27. `k8x-app` không có test nào chạy (autotests = false, tauri#14580) — pump kiểm bằng review + EVD.

## Constraints

- Không `unwrap`/`expect`/`panic!`/`unsafe` trong src; không `#[allow]` mới; không `todo!`.
- Không bao giờ log nội dung dòng log, selector, body, token; `tracing` chỉ session id + số đếm.
- Bounds: tail ≤ 50 000; since ≤ 1 năm; chunk 16 KiB; credit 256 KiB; batch ≤ 500 dòng/64 KiB; queue 256; 8 session/cluster, 16/window; open timeout 30 s; containers timeout 10 s, ≤ 64; ring UI 50 000 dòng / 16 Mi ký tự; search ≤ 10 000 match, literal ≤ 1024.
- UI: chỉ `lib/api.ts` chạm Tauri; text-only render (không `dangerouslySetInnerHTML`); màu qua token; mọi control là phần tử thật dùng được 100% bằng bàn phím; mock mode không network.

## Definition of Done

- [x] Toàn bộ acceptance test xanh **không sửa test**; test cũ vẫn xanh (Rust 211/211, UI 281/281)
- [x] `just check` + `just ui-check` + `BASE_REF=d6e4169 just guard` xanh (zoneA = 0, test-integrity OK) — BASE_REF thực tế `ai/cc/p1-integration` theo chỉ định dispatcher (EVD-4)
- [x] `bindings.ts` không drift; `ipc-contract.md` §15 khớp shape thực tế (implementer báo nếu lệch) — đã đối chiếu §15 với bindings + `logs.rs`: khớp, không lệch
- [x] Không dependency mới; không chạm file ngoài danh sách (0 manifest đổi; `SubscriptionRegistry::get` thêm trong file được phép nhưng ngoài mô tả phạm vi — khai báo trong EVD-4)
- [x] `just it log_stream` xanh trên kind (EVD-4) — 18/18 gồm e2e apiserver thật
- [ ] Backpressure thật: UI pause 2 phút trên pod ~1000 dòng/s, RSS app không tăng tuyến tính (EVD-4) — **manual check needed**: môi trường implementer không có GUI automation (EVD-4)
- [ ] Reload window (Ctrl+R) khi đang stream ⇒ không còn task logs (log `tracing` id/số đếm) (EVD-4) — **manual check needed**: hook đã nối (`lib.rs` 2 hook + commands), cần chạy app thật để đo (EVD-4)
- [x] `security-reviewer` đã chạy — MERGE-BLOCKED (H1) → H1/L1/L2 đã sửa; còn lại ghi follow-up
- [ ] Evidence EVD-cs-15-1…4; PR template (Zone B+C, AI disclosure)
