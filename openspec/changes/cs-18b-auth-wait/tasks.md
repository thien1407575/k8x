# CS-18b — Tasks

> Implementer: **Claude** (Zone A). Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Bắt buộc `security-reviewer` trước khi đề xuất merge.

## Allowed files (exact)

Rust — Zone A:
- `crates/k8x-kube/src/auth/mod.rs` (stub đã có → implement; **không** đổi hằng số / chữ ký / `ConnectPhase` / `ConnectOptions` / `BuildLimiter` public API). Được tách thêm file **trong** `crates/k8x-kube/src/auth/` (vd `errors.rs`) nếu cần.
- `crates/k8x-kube/src/client.rs` — thân `connect_with`; `connect` delegate sang `connect_with(…, &ConnectOptions::default(), |_| {})`; xoá đường `kube::Client::try_from` + `format!("{e}")` cũ. Giữ `map_read_error` / `from_client` / getters.

Rust — Zone B:
- `crates/k8x-core/src/pending.rs` (stub → implement; giữ chữ ký)
- `crates/k8x-app/src/state.rs` (thêm `connect_limiter`, `pending_connects` — design.md)
- `crates/k8x-app/src/connect.rs` (thân `stop_window_connects`)
- `crates/k8x-app/src/commands.rs` — **chỉ** thân `cluster_connect` + `cluster_connect_cancel` (+ `use`); command khác không đổi
- `crates/k8x-app/src/lib.rs` — **chỉ** gọi `connect::stop_window_connects` trong `on_page_load(Started)` + `WindowEvent::Destroyed`
- `ui/src/lib/bindings.ts` (**chỉ** regen; đã regen ở commit `[red]` — phải không drift)

UI — Zone C:
- `ui/src/lib/shell/authWait.ts`
- `ui/src/lib/api.ts` (**chỉ** thân `connect`, `cancelConnect`)
- `ui/src/App.tsx`
- `ui/src/index.css` (chỉ token nếu cần — không hex)
- `openspec/changes/cs-18b-auth-wait/**` (feature.md, ui-ux.md, evidence, tick DoD; **không** sửa design.md frozen)

Planner / design-gate scope (không phải implementer): `docs/vi/TASKS.md`, `docs/vi/design/ipc-contract.md`, `docs/vi/design/ui-shell.md`.

READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn):
- `crates/k8x-kube/tests/auth_wait.rs`, `crates/k8x-core/tests/pending_connects.rs`, `crates/k8x-core/tests/wire_connect.rs`
- mọi test Rust có sẵn (`crates/*/tests/**`, `#[cfg(test)]`)
- `ui/src/**/*.test.ts(x)` (gồm `App.authwait.test.tsx`, `lib/api.connect.test.ts`, `lib/shell/authWait.test.ts` và mọi test CS-05/06/18a)
- `ui/src/lib/mock-data.ts`

FORBIDDEN: ghi kubeconfig / current-context (DECISIONS #29); `std::env::set_var` (unsafe) kể cả `KUBE_RS_UNSTABLE_CREATE_NO_WINDOW`; `unsafe`; `unwrap`/`expect`/`panic!` ngoài test; log bất kỳ gì từ plugin (argv/env/stdout/stderr/token) hoặc `Display`/`Debug` của `kube::client::AuthError`; đổi `ContextInfo` (wire frozen — `crates/k8x-core/tests/wire.rs`); đổi `ClusterDto` / `PodRow` / `resource_*` / `cluster_server_version`; Zone A khác (`kubeconfig/**`, `capabilities/**`, `tauri.conf.json`, `k8x-config/**`, `*redact*`, `docs/agent/**`, `zones.toml`); mọi dependency mới (crate/npm); `cargo generate-lockfile`.

## Steps

- [x] 1. Planner: design.md + spec delta + acceptance tests + stub (đỏ) + `bindings.ts` regen — commit `[red]`
- [x] 2. Design gate: `feature.md` + `ui-ux.md` → `design-review.md` APPROVED (copy/testid đã pin trong test là frozen)
- [x] 3. `k8x-core`: `PendingConnects` → `pending_connects` 7/7
- [x] 4. `k8x-kube::auth`: `credential_plugin` → `BuildLimiter` (permit RAII) → `connect_kubeconfig` (thứ tự design.md 1–8) + bảng lỗi → `auth_wait` 12/12; `client.rs` `connect_with` + `connect` delegate; `get_pods`/`contexts`/… vẫn xanh
- [x] 5. `k8x-app`: `state.rs` → `cluster_connect` (command rules 1–7) → `cluster_connect_cancel` → `stop_window_connects` + hook `lib.rs`; `just gen-types && git diff --exit-code ui/src/lib/bindings.ts`
- [x] 6. UI: `authWait.ts` 3/3 → `api.connect`/`cancelConnect` 5/5 → `App.tsx` (wiring 1–9) `App.authwait` 9/9; `App.test` / `App.live` / `App.shell*` xanh **không sửa**
- [x] 7. `just check` · `just ui-check` · `BASE_REF=f4b2c29 just guard` (Zone A chỉ trong `crates/k8x-kube/src/auth/**` + `client.rs` — branch `ai/cc/*`)
- [x] 8. `security-reviewer` (Zone A: exec plugin + thông điệp lỗi + limiter + cleanup window) → xử lý finding — MERGE-OK (LOW-1..4 follow-ups, design-review.md)
- [ ] 9. Evidence EVD-cs-18b-1…3 vào `openspec/changes/cs-18b-auth-wait/evidence/` (design.md §Evidence plan; dùng **bản sao** `.tmp/kubeconfig`, không `~/.kube`)

## Verification

```
export CARGO_TARGET_DIR=…/k8x-wt/.cargo-target CARGO_BUILD_JOBS=4    # target dùng chung giữa worktree (tuần tự)
cargo nextest run -p k8x-kube -p k8x-core --locked -E 'binary(auth_wait) | binary(pending_connects) | binary(wire_connect) | binary(wire)'
just gen-types && git diff --exit-code ui/src/lib/bindings.ts
pnpm -C ui exec vitest run src/lib/shell/authWait.test.ts src/lib/api.connect.test.ts src/App
just check && just ui-check && BASE_REF=f4b2c29 just guard
just kind-up && pnpm -C ui build && KUBECONFIG=<bản sao .tmp/kubeconfig có user exec fake> cargo run -p k8x-app   # thủ công: EVD-1/2 — không có `just it` mới
```

## Trạng thái test lúc commit `[red]`

Toàn workspace: Rust **174 test: 157 xanh / 17 đỏ** (152 test có sẵn đều xanh); UI **202 test: 189 xanh / 13 đỏ** (185 test có sẵn đều xanh). `cargo clippy -D warnings`, `cargo fmt --check`, `tsc --noEmit`, `eslint` sạch.

| File | Test | Với stub |
|---|---|---|
| `crates/k8x-kube/tests/auth_wait.rs` | 12 | **đỏ 10**; xanh 2 guard (`frozen_constants`, `connect_phase_wire_value`) |
| `crates/k8x-core/tests/pending_connects.rs` | 7 | **đỏ 7** |
| `crates/k8x-core/tests/wire_connect.rs` | 3 | xanh 3 (chống drift shape: event name, payload, `cancelled`) |
| `ui/src/lib/shell/authWait.test.ts` | 3 | **đỏ 2**; xanh 1 (hằng số grace) |
| `ui/src/lib/api.connect.test.ts` | 5 | **đỏ 4** (Tauri mode); xanh 1 (mock mode) |
| `ui/src/App.authwait.test.tsx` | 9 | **đỏ 7**; xanh 2 guard (progress sai context/phase bị bỏ; connect xong trong grace không nháy) |

Fixture fake plugin đã được probe thật trên Windows (script tạm, không commit): `.cmd` in ExecCredential → client dựng được trong `spawn_blocking`; `.cmd` lỗi → `AuthExecRun` exit code 7 và **stdout marker nằm trong lỗi của kube** (xác nhận lỗ rò design.md #3); `ping -n 3` ≈ 2.1 s; binary không tồn tại → `AuthExecStart(NotFound)`.

## Definition of Done

- [x] Toàn bộ test trong bảng trên xanh; không test có sẵn nào bị sửa/skip
- [x] `just check`, `just ui-check`, `just guard` xanh; bindings không drift
- [x] Không thông điệp lỗi / log nào chứa argv/env/stdout/stderr/token của plugin (test marker + review)
- [x] Không dependency mới; không `unsafe`/`unwrap`/`expect`/`panic!` ngoài test; kubeconfig chỉ đọc
- [x] `security-reviewer` MERGE-OK (Zone A) — ghi vào `design-review.md`
- [ ] Evidence EVD-cs-18b-1…3; PR có AI disclosure
