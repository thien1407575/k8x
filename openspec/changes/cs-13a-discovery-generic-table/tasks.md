# CS-13a-1 — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.
>
> Phạm vi = **CS-13a-1** (backend + IPC + lib UI thuần + adapter). `ResourceTable.tsx`, `App.tsx`, nav = **CS-13a-2** (design.md §Bước 2) — KHÔNG làm ở đây.

**Implementer:** OpenCode (Zone B + C). Branch `ai/oc/cs-13a-discovery-generic-table`.

## Allowed files (exact)

Rust (Zone B):
- `crates/k8x-kube/src/discovery.rs` — thân `parse_aggregated`, `discover`, `DiscoveryCache::{new,get,insert,invalidate,len}` + helper private mới; giữ hằng số / chữ ký / kiểu wire / doc comment hợp đồng. `fetch_capped`, `FetchError`, `invalid_discovery_response`, `response_too_large` (planner viết) — **dùng lại, không đổi chữ ký**; chỉ sửa thân nếu có bug thật (ghi vào EVD).
- `crates/k8x-kube/src/table.rs` — thân `validate_table_request`, `plan_table_request`, `parse_table`, `cell_text`, `sanitize_text`, `list_table` + struct/hàm private (vd struct metadata hẹp); giữ hằng số / chữ ký / kiểu wire.
- `crates/k8x-app/src/discovery.rs` — thân 2 command (+ helper private); giữ chữ ký, `MAX_CLUSTER_ID_LEN`.
- `ui/src/lib/bindings.ts` — **chỉ** regen (`just gen-types`); đã regen ở `[red]` — phải không drift.

(Đã sửa xong ở `[red]`, implementer **không** đụng nữa: `crates/k8x-kube/src/lib.rs` (2 `pub mod`), `crates/k8x-app/src/lib.rs` (`pub mod discovery` + 2 dòng `collect_commands!`), `crates/k8x-app/src/state.rs` (field `discovery`).)

UI (Zone C):
- `ui/src/lib/discovery/kinds.ts`, `ui/src/lib/discovery/table.ts` — thân hàm; giữ export/hằng số/kiểu/header hợp đồng.
- `ui/src/lib/api.ts` — **chỉ** thân `discoverResources` / `listResourceTable` (+ helper private trong khối CS-13a-1 cuối file, xoá các dòng `void MOCK_…` của stub); không đổi adapter khác, không đổi khối import header.
- `openspec/changes/cs-13a-discovery-generic-table/evidence/**`, tick checkbox trong file này.

Planner / design-gate scope (không phải implementer): `docs/vi/TASKS.md` (dòng CS-13a), `docs/vi/design/ipc-contract.md` (§18), `docs/vi/design/ui-shell.md` (§18), `feature.md` + `ui-ux.md` (designer), `design-review.md` (Claude).

READ-ONLY (acceptance tests + fixtures — không sửa, không skip; test-integrity chặn):
- `crates/k8x-kube/tests/{discovery,resource_table}.rs`, `crates/k8x-kube/tests/support/mod.rs`
- `ui/src/lib/discovery/{kinds,table}.test.ts`, `ui/src/lib/api.discovery.test.ts`, `ui/src/lib/api.discovery.tauri.test.ts`, `ui/src/lib/discovery/fixtures.ts`
- Mọi test cũ (`crates/*/tests/*.rs`, `mod tests` trong src, `ui/src/**/*.test.ts(x)`), `ui/src/lib/mock-data.ts`

FORBIDDEN:
- Zone A (`crates/k8x-kube/src/{auth,kubeconfig}/**`, `crates/k8x-kube/src/client.rs`, `crates/k8x-app/capabilities/**`, `crates/k8x-app/tauri.conf.json`, `crates/k8x-config/**`, `*redact*`, `docs/agent/**`, `zones.toml`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`, `.github/**`, `.claude/**`).
- `crates/k8x-app/src/commands.rs` (cache không cần hook disconnect — design.md lệch #4), `crates/k8x-kube/src/{resources,pod_table,watch,logs,log_stream,error,version}.rs` (chỉ **gọi** `map_kube_error`, `pod_table::validate_selector`, `pod_table::refine_selector_error`; không đổi), `crates/k8x-registry/**`.
- `ui/src/App.tsx`, `ui/src/components/**`, `ui/src/lib/shell/**`, `ui/src/lib/filter/**`, `ui/src/lib/mock-data.ts` (CS-13a-2 / change song song).
- `Client::request`, `request_text`, `Api::list/get`, `Client::list_api_groups_aggregated`, `Discovery::run_aggregated` cho discovery/Table (log body không trần — design.md sự thật #1); fallback `application/json` thường cho Table.
- Đặt `includeObject` hay sửa path để thêm query; đọc/forward bất kỳ field metadata nào ngoài uid/name/namespace/resourceVersion/creationTimestamp.
- Mọi dependency mới (crate/npm), `cargo generate-lockfile`, `Cargo.toml`/`package.json`.
- `unwrap`/`expect`/`panic!`/`unsafe`/`todo!` trong src; `#[allow]`/`eslint-disable` mới; `tracing` tên/selector/continue token/body.

## Steps (mỗi layer xanh riêng trước khi sang layer sau)

```
export CARGO_TARGET_DIR=…/k8x-wt/.cargo-target CARGO_BUILD_JOBS=2
```

- [x] 0. Planner: acceptance tests + stub (đỏ) + `bindings.ts` regen + docs — commit `[red]`
- [ ] 1. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED
- [ ] 2. `k8x-kube` discovery (thuần trước: `parse_aggregated`, `DiscoveryCache`; rồi `discover`) → `cargo nextest run -p k8x-kube --locked -E 'binary(discovery)'`
- [ ] 3. `k8x-kube` table (`sanitize_text`, `cell_text`, `validate_table_request`, `plan_table_request`, `parse_table`, rồi `list_table`) → `cargo nextest run -p k8x-kube --locked -E 'binary(resource_table)'`
- [ ] 4. `k8x-app` 2 command → `cargo clippy --workspace --all-targets --locked -- -D warnings`
- [ ] 5. Bindings: `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` (BINDINGS-NO-DRIFT)
- [ ] 6. UI thuần: `pnpm -C ui exec vitest run src/lib/discovery`
- [ ] 7. Adapter: `pnpm -C ui exec vitest run src/lib/api.discovery.test.ts src/lib/api.discovery.tauri.test.ts`
- [ ] 8. `just check` · `just ui-check` · `BASE_REF=ai/cc/p1-integration just guard` · `just it "-E 'binary(discovery) | binary(resource_table)'"` (kind v1.33 — filter theo binary; filter trần khớp tên test, không phải binary)
- [ ] 9. `security-reviewer` (Zone B: discovery/Table untrusted vào IPC, path building, metadata hẹp, trần body)
- [ ] 10. Evidence EVD-cs-13a-1/2 vào `openspec/changes/cs-13a-discovery-generic-table/evidence/`

## Verification

```
cargo nextest run --workspace --locked
just gen-types && git diff --exit-code ui/src/lib/bindings.ts
pnpm -C ui exec vitest run
just check && just ui-check && BASE_REF=ai/cc/p1-integration just guard
just kind-up && just it "-E 'binary(discovery) | binary(resource_table)'"
```

## Trạng thái test lúc commit `[red]` (đo thật — nextest + vitest)

| File | Test | Với stub |
|---|---|---|
| `crates/k8x-kube/tests/discovery.rs` | 20 | **đỏ 17**; xanh 3 (hằng số; garbage → stub trả đúng lỗi tĩnh = guard; e2e skip không `K8X_E2E`) |
| `crates/k8x-kube/tests/resource_table.rs` | 27 | **đỏ 21**; xanh 6 (hằng số; deserialize request; wire shape; non-table → lỗi tĩnh = guard; 0-request = guard; e2e skip) |
| Rust cũ | 211 | xanh, phải giữ xanh |
| `ui/src/lib/discovery/kinds.test.ts` | 17 | **đỏ 15**; xanh 2 guard (parse key xấu → null; resolve không khớp → []) |
| `ui/src/lib/discovery/table.test.ts` | 11 | **đỏ 10**; xanh 1 (hằng số) |
| `ui/src/lib/api.discovery.test.ts` | 10 | **đỏ 10** |
| `ui/src/lib/api.discovery.tauri.test.ts` | 3 | **đỏ 3** |
| UI cũ | 287 | xanh, phải giữ xanh |

Tổng: **Rust 258 test (38 đỏ)** · **UI 328 test (38 đỏ)**. Sau implement: Rust 258/258 · UI 328/328.

## Constraints

- Không `unwrap`/`expect`/`panic!`/`unsafe`/`todo!` trong src; không `#[allow]` mới.
- Không bao giờ log/echo body, `Status.message`, selector, continue token, tên từ discovery; `tracing` chỉ cluster id + số đếm + latency.
- Bounds: design.md §Bounds & caps (16 MiB body, 5 000 resource, 500 hàng/trang, 32 cột, 256 ký tự/ô, 8 KiB token, 15/30 s timeout, cache 32 cluster/300 s).
- Lock: không giữ `connections`/`discovery` qua await mạng; không lồng hai lock.
- UI: chỉ `lib/api.ts` chạm Tauri; lib thuần không I/O; mock mode không network; không mutate input (test đóng băng).

## Definition of Done

- [ ] Toàn bộ acceptance test xanh **không sửa test**; test cũ vẫn xanh (Rust 258/258, UI 328/328)
- [ ] `just check` + `just ui-check` + `BASE_REF=ai/cc/p1-integration just guard` xanh (zoneA = 0, test-integrity OK)
- [ ] `bindings.ts` không drift; `ipc-contract.md` §18 khớp shape thực tế (implementer báo nếu lệch)
- [ ] Không dependency mới; không chạm file ngoài danh sách
- [ ] `just it "-E 'binary(discovery) | binary(resource_table)'"` xanh trên kind (EVD-cs-13a-1)
- [ ] Đo trang đầu 500 object CRD < 1 s qua app thật (EVD-cs-13a-2) — hoặc ghi "manual check needed" + lệnh tái hiện
- [ ] `security-reviewer` đã chạy, finding HIGH/MEDIUM đã sửa
- [ ] PR template (Zone B+C, AI disclosure, evidence)
