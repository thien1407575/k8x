# CS-06 — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó (design gate riêng).

## Allowed files (exact)

Rust (Zone B):
- `crates/k8x-kube/src/pod_table.rs` (stub đã có → implement)
- `crates/k8x-kube/src/watch.rs` (**chỉ** đổi `fatal_watch_error` sang `pub(crate)`; không đổi `watch_pods`/`ResourceEvent`)
- `crates/k8x-kube/src/lib.rs` (đã thêm `pub mod pod_table` — chỉ doc comment nếu cần)
- `crates/k8x-core/src/subscription.rs` (stub đã có → implement), `crates/k8x-core/src/lib.rs` (đã export)
- `crates/k8x-app/src/watch.rs` (types đã có → thêm pump), `crates/k8x-app/src/commands.rs` (implement 2 command stub + dọn watch trong `cluster_disconnect`), `crates/k8x-app/src/state.rs` (thêm `watches`), `crates/k8x-app/src/lib.rs` (đã đăng ký — chỉ `.manage`/setup nếu cần)
- `ui/src/lib/bindings.ts` (**chỉ** regen bằng `just gen-types`)

UI (Zone C, + Zone B cho manifest):
- `ui/package.json`, `ui/pnpm-lock.yaml` — **chỉ** thêm `@tanstack/react-virtual@3.14.26` (`pnpm -C ui add @tanstack/react-virtual@3.14.26 --save-exact`)
- `ui/src/lib/api.ts`, `ui/src/lib/mock-data.ts`, `ui/src/lib/liveStore.ts`, `ui/src/lib/filter/parse.ts`, `ui/src/lib/filter/regex.ts`, `ui/src/lib/filter/apply.ts`
- `ui/src/components/FilterBar.tsx`, `ui/src/components/PodsTable.tsx`, `ui/src/App.tsx`, `ui/src/index.css` (token/density nếu cần — chỉ token, không hex)
- `openspec/changes/cs-06-live-table/**` (evidence, tick DoD; **không** sửa design/frozen interfaces)

Planner / design-gate scope (not the implementer): `docs/vi/TASKS.md`, `docs/vi/design/ipc-contract.md`, `docs/vi/design/ui-shell.md`.

Security-review hardening (Claude, after the implementer — see design-review.md §Post-implementation):
- `crates/k8x-kube/src/client.rs` (`ClusterConnection::from_client`, test seam), `crates/k8x-kube/Cargo.toml` (tokio features `time`, `macros` — no new crate)
- new tests: `crates/k8x-kube/tests/pod_table_hardening.rs`, `crates/k8x-core/tests/subscriptions_cleanup.rs`, `ui/src/lib/filter/regex.redos.test.ts`

READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn):
- `crates/k8x-kube/tests/pod_table.rs`, `crates/k8x-kube/tests/pod_table_watch.rs`
- `crates/k8x-core/tests/subscriptions.rs`, `crates/k8x-core/tests/wire_watch.rs`, `crates/k8x-core/tests/wire.rs`
- `ui/src/**/*.test.ts(x)` (kể cả `App.test.tsx` đã được planner cập nhật)

FORBIDDEN: Zone A (`capabilities/**`, `tauri.conf.json`, `kubeconfig/**`, `*redact*`, `docs/agent/**`, `zones.toml`), `resource_list_pods` (frozen CS-05), `PodRow` (frozen — test CS-05 dựng literal), crate mới, npm package khác, `cargo generate-lockfile` (chỉ `cargo check`/build tối thiểu — bài học CS-03 M4).

## Steps

- [x] 1. Planner: commit acceptance tests + stub (đỏ) — commit `[red]` trên branch này
- [x] 2. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED (commit `a01da05`)
- [x] 3. `k8x-core`: `SubscriptionRegistry` → `cargo nextest run -p k8x-core --locked` (14/14, commit `4b55b06`)
- [x] 4. `k8x-kube`: `size_gate`, `validate_selector`, `refine_selector_error`, `DeltaCoalescer`, `PodTableSync`, rồi `watch_pod_table` → `cargo nextest run -p k8x-kube --locked` (71/71 crate, commit `d15187a`)
- [x] 5. `k8x-app`: state + commands + pump; `just gen-types`; commit `bindings.ts` (commit `0b1b88c`, không drift)
- [x] 6. UI thuần: `regex.ts` → `parse.ts` → `apply.ts` → `liveStore.ts` → `api.watchPods` (+ mock) (56 test, commit `0cc39ed`)
- [x] 7. UI component: thêm dep TanStack Virtual → `PodsTable` → `FilterBar` → `App` (bỏ poll 30 s) (commit `20f9912`, 85/85 UI test xanh)
- [x] 8. `just check` · `just ui-check` · `just kind-up && just it pod_table_watch` · `just guard` (check EXIT 0 133/133; ui-check EXIT 0; it 4/4; guard: zoneA=0, chỉ 1 finding manifest dependency cho dep đã duyệt `@tanstack/react-virtual@3.14.26` → cần reviewer gắn `integrity-ack`) — log: EVD-cs-06-live-table-5.txt
- [ ] 9. Chạy `security-reviewer` (Zone B: IPC mới + watch lifecycle) — ghi kết quả vào PR
- [x] 10. Evidence EVD-cs-06-1…5 vào `openspec/changes/cs-06-live-table/evidence/` (EVD-5 log thật; EVD-1…4 = "manual check needed" + capture procedure theo rule 8 — agent không quay video/chụp app thật, không commit binary)

## Verification

```
export CARGO_TARGET_DIR=…/.cargo-target CARGO_BUILD_JOBS=4    # worktree dùng chung target
cargo nextest run -p k8x-core --locked -E 'binary(subscriptions) | binary(wire_watch) | binary(wire)'
cargo nextest run -p k8x-kube --locked -E 'binary(pod_table)'
just gen-types && git diff --exit-code ui/src/lib/bindings.ts
just check && just ui-check && just guard
just kind-up && just it pod_table_watch
pnpm -C ui dev    # mock mode: bảng live, filter, density
```

## Trạng thái test lúc commit `[red]`

| File | Test | Trạng thái với stub |
|---|---|---|
| `crates/k8x-core/tests/subscriptions.rs` | 5 test | **đỏ** cả 5 |
| `crates/k8x-core/tests/wire_watch.rs` | 4 test (event name, WatchBatch/WatchStatus/Handle+Request shape) | xanh (type = interface đã chốt; chống drift) |
| `crates/k8x-kube/tests/pod_table.rs` | 18 test | **đỏ** 15; xanh 3 guard: `pods_without_uid_are_skipped`, `selector_validation_rejects_blank_oversized_and_control_chars`, `pod_delta_wire_shape_is_op_tagged_camel_case` |
| `crates/k8x-kube/tests/pod_table_watch.rs` | 4 test e2e | skip khi không có `K8X_E2E`; **đỏ** dưới `just it pod_table_watch` |
| `ui/src/lib/filter/regex.test.ts` | 10 | **đỏ** 2 (compile hợp lệ, length cap); 8 case từ chối/syntax xanh với stub (guard) |
| `ui/src/lib/filter/parse.test.ts` | 23 | **đỏ** 20; xanh 3 guard (lỗi label/field malformed, regex rỗng/`!`) |
| `ui/src/lib/filter/apply.test.ts` | 6 | **đỏ** 5; xanh 1 (không term) |
| `ui/src/lib/liveStore.test.ts` | 9 | **đỏ** 8; xanh 1 (không mutate) |
| `ui/src/lib/api.watch.test.ts` | 2 | **đỏ** 2 |
| `ui/src/components/FilterBar.test.tsx` | 5 | **đỏ** 5 |
| `ui/src/components/PodsTable.live.test.tsx` | 4 | **đỏ** 3; xanh 1 (list nhỏ render đủ) |
| `ui/src/App.live.test.tsx` | 12 | **đỏ** 12 |
| CS-05 cũ (`App.test.tsx`, `PodsTable.test.tsx`, `api.test.ts`, `wire.rs`) | — | xanh, phải giữ xanh |

## Constraints

- Không `unwrap`/`expect`/`panic!`/`unsafe` trong src; không `#[allow]` mới (test-integrity) — dùng struct arg thay vì `too_many_arguments`.
- Không log payload/selector/body/token; `tracing` chỉ field đã redact (subscription id, cluster id, count).
- Buffer: mpsc 256, batch ≤ 500 delta, coalesce 50 ms, hard cap 50 000 row, cap 8 watch/cluster, regex ≤ 256, selector ≤ 4096.
- UI: chỉ `lib/api.ts` chạm Tauri; không `dangerouslySetInnerHTML`; màu qua token (eslint C1).
- Mock mode không network.

## Definition of Done

- [x] Toàn bộ acceptance test xanh **không sửa test**; CS-05 test vẫn xanh (133/133 Rust + 85/85 UI — EVD-5)
- [x] `just check` + `just ui-check` + `just guard` xanh; `just it pod_table_watch` xanh trên kind (guard: zoneA=0; 1 finding "manifest dependency" cho dep đã duyệt — chờ `integrity-ack` của reviewer; EVD-5)
- [x] `bindings.ts` regen, không drift; `ipc-contract.md` khớp shape thực tế (planner đã cập nhật §5.2/§6.3/§6.4/§7.1 — implementer báo nếu lệch: **không lệch**)
- [x] Dep mới đúng 1: `@tanstack/react-virtual@3.14.26` (exact); không crate mới
- [x] Unwatch/disconnect dừng task (log/metric hoặc test thủ công trong EVD-1: không còn batch sau unwatch) — automated: `pod_table_watch_initial_sync_then_live_and_clean_stop` (e2e PASS) + `api.watch.test.ts` (unwatch stops delivery) + `remove_by_cluster` (core); manual trong EVD-1
- [ ] `security-reviewer` đã chạy (Zone B) — kết quả trong PR
- [ ] Evidence EVD-cs-06-1…5; PR template (Zone B+C, AI disclosure) — EVD-5 log thật đã commit; EVD-1…4 = manual check needed (capture procedure trong evidence/*.txt); PR template điền khi mở PR
- [x] Không action/command registry mới ngoài `table.filter`, `table.filter.clear`, `workbench.refresh` (ui-shell §6.3 — binding `/`, `Esc`, `r` cứng trong view tới CS-16 registry)
