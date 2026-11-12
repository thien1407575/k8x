# CS-18a — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó (design gate riêng).

## Allowed files (exact)

Rust (Zone B):
- `crates/k8x-kube/src/version.rs` (stub đã có → implement `sanitize_version`, `server_version`; **không** đổi hằng số/chữ ký/`ServerVersion`)
- `crates/k8x-app/src/commands.rs` — **chỉ** thân `cluster_server_version` (+ `use` cần thiết); không đổi command khác
- `ui/src/lib/bindings.ts` (**chỉ** regen bằng `just gen-types`; đã regen ở commit `[red]` — phải không drift)

UI (Zone C):
- `ui/src/lib/shell/activity.ts`, `ui/src/lib/shell/shellStore.ts` (giữ nguyên `initialShellState`), `ui/src/lib/shell/layout.ts`
- `ui/src/components/shell/TabStrip.tsx`
- `ui/src/lib/api.ts` (**chỉ** thân `serverVersion`)
- `ui/src/App.tsx`
- `ui/src/index.css` (chỉ token nếu cần — không hex)
- `openspec/changes/cs-18a-shell-foundation/**` (evidence, tick DoD; **không** sửa design/frozen interfaces)

Planner / design-gate scope (not the implementer): `docs/vi/TASKS.md`, `docs/vi/design/ipc-contract.md`, `docs/vi/design/ui-shell.md`, `openspec/changes/cs-18b-auth-wait/**`.

Security-review hardening (Claude, after the implementer — see design-review.md §Post-implementation): `crates/k8x-kube/src/version.rs`, `ui/src/App.tsx`; new tests `crates/k8x-kube/tests/server_version_hardening.rs`, `ui/src/App.shell.hardening.test.tsx`.

READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn):
- `crates/k8x-kube/tests/server_version.rs`, `crates/k8x-core/tests/wire_version.rs`
- `ui/src/**/*.test.ts(x)` (gồm `App.test.tsx`, `App.live.test.tsx` của CS-05/06 — phải xanh không sửa)
- `ui/src/lib/mock-data.ts` (fixture `MOCK_SERVER_VERSIONS` đã commit)

FORBIDDEN: Zone A (`crates/k8x-kube/src/{auth,kubeconfig}/**`, `crates/k8x-kube/src/client.rs` luồng connect, `capabilities/**`, `tauri.conf.json`, `crates/k8x-config/**`, `*redact*`, `docs/agent/**`, `zones.toml`); `cluster_connect` / `ClusterDto` / `PodRow` / `resource_*` (frozen CS-05/06); persist `layout.json` (CS-07); auth-wait (CS-18b); mọi dependency mới (crate/npm); `cargo generate-lockfile`.

## Steps

- [x] 1. Planner: acceptance tests + stub (đỏ) + `bindings.ts` regen — commit `[red]` trên branch này
- [x] 2. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED (VERDICT: APPROVED, Reviewed-Commit `b9c1fb8`; implementer tuân thủ đủ 4 corrections + Q1)
- [x] 3. `k8x-kube`: `sanitize_version` → `server_version` → 11/11 xanh (`just check` nextest — EVD-4)
- [x] 4. `k8x-app`: thân `cluster_server_version`; `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` → BINDINGS-NO-DRIFT (EVD-4)
- [x] 5. UI thuần: `activity.ts` → `shellStore.ts` → `layout.ts` — 52/52 xanh (12+33+7; EVD-4)
- [x] 6. `TabStrip.tsx` 10/10 → `api.serverVersion` 2/2 (EVD-4)
- [x] 7. `App.tsx` nối dây (design.md §App wiring 1–10) → `App.shell` 14/14 + `App.live` 12/12 + `App.test` 4/4 đều xanh KHÔNG sửa test (EVD-4)
- [x] 8. `just check` (150/150 Rust) · `just ui-check` (181/181 UI) · `BASE_REF=44769bb just guard` (zoneA=0, test-integrity OK) — EVD-4
- [x] 9. `security-reviewer` (Zone B: command IPC mới + dữ liệu cluster untrusted lên banner) — MERGE-OK; hardening M1/L1/L3/L4 (Claude) — Rust 152/152, UI 185/185
- [x] 10. Evidence EVD-cs-18a-1…4 vào `openspec/changes/cs-18a-shell-foundation/evidence/` (EVD-4 log thật; EVD-1/2/3 = MANUAL CHECK NEEDED + capture script + real backing)

## Verification

```
export CARGO_TARGET_DIR=…/k8x-wt/.cargo-target CARGO_BUILD_JOBS=4    # target dùng chung giữa worktree (tuần tự)
cargo nextest run -p k8x-kube -p k8x-core --locked -E 'binary(server_version) | binary(wire_version) | binary(wire)'
just gen-types && git diff --exit-code ui/src/lib/bindings.ts
pnpm -C ui exec vitest --run src/lib/shell src/components/shell src/lib/api.version.test.ts src/App
just check && just ui-check && BASE_REF=44769bb just guard
just kind-up && pnpm -C ui build && KUBECONFIG=.tmp/kubeconfig cargo run -p k8x-app    # thủ công: banner version thật (EVD-3, như EVD-cs-05-1) — không có `just it` mới
```

## Trạng thái test lúc commit `[red]`

| File | Test | Với stub |
|---|---|---|
| `crates/k8x-kube/tests/server_version.rs` | 11 | **đỏ 10**; xanh 1 guard |
| `crates/k8x-core/tests/wire_version.rs` | 1 | xanh (chống drift shape) |
| `ui/src/lib/shell/activity.test.ts` | 12 | **đỏ 9**; xanh 3 |
| `ui/src/lib/shell/shellStore.test.ts` | 33 | **đỏ 24**; xanh 9 guard |
| `ui/src/lib/shell/layout.test.ts` | 7 | **đỏ 6**; xanh 1 |
| `ui/src/components/shell/TabStrip.test.tsx` | 10 | **đỏ 10** |
| `ui/src/lib/api.version.test.ts` | 2 | **đỏ 2** |
| `ui/src/App.shell.test.tsx` | 14 | **đỏ 14** |
| Toàn bộ test cũ | Rust 138 · UI 103 | xanh, phải giữ xanh |

Tổng: Rust 150 test (10 đỏ) · UI 181 test (65 đỏ).

> N1 (design-review): số đếm Rust hiệu chỉnh theo test files đã commit — 150 = 138 cũ + 12 mới
> (11 `server_version` + 1 `wire_version`); bản nháp ghi "140 cũ" là nhầm.
> Sau implement (green): Rust 150/150 · UI 181/181 — `just check` + `just ui-check`, log thật trong EVD-4.

## Constraints

- Không `unwrap`/`expect`/`panic!`/`unsafe` trong src; không `#[allow]` mới.
- Không log gì ở `version.rs` (không thêm `tracing`); không bao giờ log payload/body/token.
- Bounds: `/version` timeout 10 s, version ≤ 64 ký tự ASCII graphic; ≤ 20 tab/zone; history ≤ 50; layout restore: tên ≤ 253, target ≤ 512.
- UI: chỉ `lib/api.ts` chạm Tauri; không `dangerouslySetInnerHTML`; màu qua token (eslint C1); mọi phần tử tương tác là `<button>` thật, dùng được 100% bằng bàn phím.
- Mock mode không network.

## Definition of Done

- [x] Toàn bộ acceptance test xanh **không sửa test**; test CS-05/06 vẫn xanh (150/150 Rust + 181/181 UI — EVD-4)
- [x] `just check` + `just ui-check` + `BASE_REF=44769bb just guard` xanh (zoneA = 0; test-integrity: OK, không finding — EVD-4)
- [x] `bindings.ts` không drift (BINDINGS-NO-DRIFT); `ipc-contract.md` khớp shape thực tế (planner đã cập nhật — implementer báo nếu lệch: **không lệch**; wire `{gitVersion}` chốt bởi `wire_version` test + console EVD-3)
- [x] Không dependency mới (test-integrity OK, không manifest finding); không chạm file ngoài danh sách (zone-guard zoneA=0; các commit implementer chỉ touched allowed files)
- [x] Chỉ 1 subscription live tại mọi thời điểm (test `App.shell` R5 + `App.shell.hardening` M1: không chồng `watchPods` khi đổi liveId nhanh); `Alt+←/→` gọi `preventDefault` (test UXR-14)
- [ ] `Alt+←/→` không reload webview trong app thật (Windows/WebView2) + macOS Option+Arrow trong ô nhập — manual check, EVD-2
- [x] `security-reviewer` đã chạy — MERGE-OK; M1, L1, L3, L4 đã sửa (red `7ab9866` → green), L2/L5 ghi follow-up (design-review.md §Post-implementation)
- [ ] Evidence EVD-cs-18a-1…4; PR template (Zone B+C, AI disclosure) — EVD-4 log thật đã commit; EVD-1/2/3 = manual check needed (capture procedure + real backing trong evidence/*.txt); PR template điền khi mở PR
