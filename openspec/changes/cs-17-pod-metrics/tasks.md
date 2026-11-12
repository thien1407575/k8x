# CS-17 — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` và `design-review.md` `VERDICT: APPROVED` khớp SHA — **tách theo bước** (design.md Q8): gate A ngay; gate B = addendum `ui-ux.md` + design-review lại sau rebase CS-08a. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.
>
> Change chia **2 bước**: **Bước A** (backend + helper UI thuần + adapter) làm ngay trên base `ai/cc/p1-integration` @ `389acea`. **Bước B** (inspector + cột bảng) **chỉ bắt đầu sau khi CS-08a đã merge** vào `ai/cc/p1-integration` và branch này đã rebase — planner bổ sung acceptance test UI của Bước B trong một commit `[red]` riêng lúc đó (danh sách file B dưới đây là dự kiến, sẽ được chốt lại cùng commit đó).

## Allowed files — Bước A (exact)

Rust (Zone B):
- `crates/k8x-kube/src/metrics.rs` — thân mọi hàm stub + helper **private** mới trong file; giữ hằng số/chữ ký/kiểu wire/derive/`#[specta(type = ..)]`
- `crates/k8x-app/src/metrics.rs` — thân `validate_usage_args` / `validate_usage_list_request` / `resource_pod_usage` / `resource_pod_usage_list` + helper private; giữ chữ ký/hằng số/kiểu
- `ui/src/lib/bindings.ts` (**chỉ** regen; đã regen ở `[red]` — phải không drift)

UI (Zone C):
- `ui/src/lib/metrics/usage.ts` (thân hàm/lớp; giữ export/hằng số)
- `ui/src/lib/api.ts` — **chỉ** thân `podUsage` / `podUsageList` (+ import `MOCK_POD_USAGE`, `MOCK_METRICS_UNAVAILABLE_CLUSTERS`, `MOCK_METRICS_HINT`, `EMPTY_FIGURES` từ `./metrics/fixtures`); không đổi adapter khác
- `openspec/changes/cs-17-pod-metrics/**` trừ `design.md` và phần Allowed/READ-ONLY/FORBIDDEN của `tasks.md` (evidence, tick DoD, hiệu chỉnh số test)

## Allowed files — Bước B (dự kiến; chốt lại ở commit `[red]` Bước B)

- `ui/src/components/inspector/InspectorView.tsx` — **chỉ** prop optional `loadUsage` + render section Usage (+ file con mới `ui/src/components/inspector/UsageSection.tsx`)
- `ui/src/components/PodsTable.tsx` — **chỉ** 2 cột usage tuỳ chọn qua cơ chế cột của CS-06b-1
- `ui/src/App.tsx` — truyền `loadUsage={podUsage}`; vòng `podUsageList` + `RefreshGate` cho view pods live
- `ui/src/index.css` (chỉ token nếu cần — không hex)

Planner / design-gate scope (không phải implementer): `docs/vi/TASKS.md` (dòng CS-17), `docs/vi/design/ipc-contract.md` (§5.2, §6.3, §17), `docs/vi/design/ui-shell.md` (§17), `feature.md` + `ui-ux.md` (designer), `design-review.md` (Claude).

## READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn)

- `crates/k8x-kube/tests/pod_metrics.rs`, `crates/k8x-core/tests/wire_metrics.rs`
- `ui/src/lib/metrics/usage.test.ts`, `ui/src/lib/api.metrics.test.ts`
- `ui/src/lib/metrics/fixtures.ts` (fixture đã commit)
- `crates/k8x-kube/src/lib.rs`, `crates/k8x-app/src/lib.rs` (đã wire `metrics` + `collect_commands!` ở `[red]`)
- Mọi test cũ: `crates/*/tests/*.rs`, `mod tests` trong `crates/*/src`, `ui/src/**/*.test.ts(x)` (CS-05/06/15/18a/18b)

## FORBIDDEN

Zone A (`crates/k8x-kube/src/{auth,kubeconfig}/**`, `crates/k8x-kube/src/client.rs`, `crates/k8x-app/capabilities/**`, `crates/k8x-app/tauri.conf.json`, `crates/k8x-config/**`, `*redact*`, `docs/agent/**`, `zones.toml`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`); mọi `Cargo.toml`/`Cargo.lock`/`package.json`/`pnpm-lock.yaml` (không dependency mới — JSON qua `k8s_openapi::serde_json`, stream qua `futures` sẵn có); `cargo generate-lockfile`; sửa `crates/k8x-kube/src/{logs,log_stream,resources,error,pod_table,watch,version}.rs` (chỉ **dùng lại** `is_dns1123_label`/`is_dns1123_subdomain` (`pub(crate)`), `validate_namespace`, `pod_table::validate_selector`, `map_kube_error`); `crates/k8x-app/src/{commands,state,logs,watch,connect,ipc_error}.rs`; **file của CS-08a/CS-06b-1 ở Bước A**: `crates/k8x-kube/src/describe.rs`, `crates/k8x-app/src/inspect.rs`, `ui/src/components/inspector/**`, `ui/src/lib/inspect/**`, `ui/src/lib/table/**`, `ui/src/lib/filter/**`, `ui/src/components/PodsTable.tsx`, `ui/src/App.tsx`, `ui/src/lib/mock-data.ts`; `crates/k8x-metrics/**` (dành cho Prometheus P2); mọi verb ghi / task Rust dài / event mới; `Client::request`, `Client::request_text`, `Api::<PodMetrics>` hay bất kỳ đường đọc body không trần cho metrics; `dangerouslySetInnerHTML`; `tracing` tên pod/namespace/body/quantity.

## Steps (mỗi layer xanh riêng trước khi sang layer sau)

```
export CARGO_TARGET_DIR=C:/Users/tutat/workspace/k8x-wt/.cargo-target CARGO_BUILD_JOBS=4
```

- [x] 0. Planner: acceptance tests + stub (đỏ) + `bindings.ts` regen + docs — commit `[red]`
- [x] 1. Design gate A: `feature.md` + `ui-ux.md` (phần A) → Claude `design-review.md` APPROVED
- [x] 2. `k8x-kube` thuần: quantity / `percent_of` / window / classify / hint / `pod_usage_of` / `usage_summary_of` → `cargo nextest run -p k8x-kube --locked -E 'binary(pod_metrics)'` (các test thuần xanh)
- [x] 3. `k8x-kube` mạng: `fetch_pod_metrics` / `pod_usage` / `pod_usage_list` → cùng lệnh, cả binary xanh (32/32, sau ruling `conn_for` 6ba9271)
- [x] 4. `k8x-app`: validate + 2 command → `cargo nextest run -p k8x-core --locked -E 'binary(wire_metrics)'` (9/9); rồi `cargo clippy --workspace --all-targets --locked -- -D warnings` (sạch)
- [x] 5. Bindings: `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` (BINDINGS-NO-DRIFT)
- [x] 6. UI thuần: `pnpm -C ui exec vitest run src/lib/metrics` — **23/23 xanh** sau architect ruling `2cf76e8` (no-digits bỏ qua token `metrics.k8s.io`, copy pin giữ nguyên; `BLOCKED-reasonlabel-no-digits.md` RESOLVED)
- [x] 7. Adapter: `pnpm -C ui exec vitest run src/lib/api.metrics.test.ts` — **6/6 xanh** (commit `e73d389`; full vitest 458/458)
- [x] 8. `just check` · `just ui-check` · `BASE_REF=ai/cc/p1-integration just guard` · `just kind-up && just it "-E 'binary(pod_metrics)'"` (filter trần khớp tên test, không theo binary — dùng `-E`) — tất cả xanh, chạy lại sau fix M1 `d3829c1` (EVD-cs-17-1)
- [x] 9. `security-reviewer` Bước A (Zone B: endpoint mới, body untrusted có trần, parser số) — 2 review độc lập: 1 MEDIUM (M1 unchecked u128 add) → sửa `d3829c1`; review xác minh **VERDICT: PASS**; L1/L2 accepted (`security-review-stepA.md`)
- [x] 10. Evidence EVD-cs-17-1 vào `openspec/changes/cs-17-pod-metrics/evidence/`
- [ ] 11. **(chờ CS-08a merge)** Rebase lên `ai/cc/p1-integration` mới. Xung đột dự kiến: `crates/k8x-app/src/lib.rs` (`pub mod` + `collect_commands!` — giữ cả hai dòng), `ui/src/lib/api.ts` (import + khối adapter cuối file — giữ cả hai), `ui/src/lib/bindings.ts` (**không** merge tay: lấy bản của base rồi `just gen-types`), `docs/vi/design/{ipc-contract,ui-shell}.md` (section mới — giữ cả hai), `docs/vi/TASKS.md`. Chạy lại toàn bộ test.
- [ ] 12. **(Bước B)** Planner: acceptance test UI Bước B (`InspectorView.usage.test.tsx`, `PodsTable.usage.test.tsx`, `App.usage.test.tsx`) + chốt lại Allowed files B — commit `[red]` riêng; designer viết addendum `ui-ux.md` Bước B → Claude design-review lại (gate B) trước khi code B
- [ ] 13. **(Bước B)** Implement inspector section + cột bảng + App wiring → `pnpm -C ui exec vitest run` (mọi test CS-05/06/08a/15/18 xanh **không sửa**)
- [ ] 14. **(Bước B)** `just ui-check` · guard · `security-reviewer` (DOM) · EVD-cs-17-2/3

## Verification

```
cargo nextest run --workspace --locked
just gen-types && git diff --exit-code ui/src/lib/bindings.ts
pnpm -C ui exec vitest --run
just check && just ui-check && BASE_REF=ai/cc/p1-integration just guard
just kind-up && just it "-E 'binary(pod_metrics)'"
```

## Trạng thái test lúc commit `[red]` (đo thật — nextest + vitest)

| File | Test | Với stub |
|---|---|---|
| `crates/k8x-kube/tests/pod_metrics.rs` | 32 | **đỏ 29**; xanh 3 (`frozen_constants`, `invalid_or_overflowing_quantities_are_none` — stub trả `None`, guard chống nới lỏng; e2e trả sớm khi không có `K8X_E2E` — xanh "giả", chạy thật ở `just it`) |
| `crates/k8x-core/tests/wire_metrics.rs` | 9 | **đỏ 3** (validate); xanh 6 (shape wire / deserialize / `accepts_valid_names` guard — chống drift) |
| Rust cũ | 211 | xanh, phải giữ xanh |
| `ui/src/lib/metrics/usage.test.ts` | 23 | **đỏ 22**; xanh 1 (hằng số) |
| `ui/src/lib/api.metrics.test.ts` | 6 | **đỏ 6** |
| UI cũ | 287 | xanh, phải giữ xanh |

Tổng: **Rust 252 test (32 đỏ)** · **UI 316 test (28 đỏ)** — đo sau `cargo fmt` trên base cũ lúc `[red]`. Sau Bước A: Rust 252/252 · UI 316/316.

> **Sau rebase lên `ai/cc/p1-integration` @ `5510717`** (đo thật 2026-11-13, nextest + vitest): base đã thêm test của CS-06b-1/CS-08a/retry-fix ⇒ **Rust 286 test · UI 458 test**. Mục tiêu Bước A: **Rust 286/286 · UI 458/458**. **Kết quả Bước A (2026-11-13, HEAD `d3829c1`): Rust 286/286 · UI 458/458 — ĐẠT** (sau ruling `2cf76e8` + adapter `e73d389` + fix security M1 `d3829c1`; xem EVD-cs-17-1).

## Constraints

- Không `unwrap`/`expect`/`panic!`/`unsafe` trong src; không `#[allow]` mới; không `todo!`.
- Không bao giờ log tên pod/namespace, body, quantity; `tracing` (nếu có) chỉ số đếm/thời gian.
- Bounds: body 256 KiB (1 pod) / 8 MiB (list); ≤ 2000 item; ≤ 64 hàng/pod; quantity ≤ 64 byte; timeout 10 s mỗi request (bao cả đọc body); stale 300 s; grace pod mới 90 s; UI refresh ≥ 15 s tự động / ≥ 1 s thủ công, 1 request đang bay.
- Số học Quantity: chỉ số nguyên (không `f64`), checked/saturating — không panic với mọi input.
- UI: chỉ `lib/api.ts` chạm Tauri; text-only render; thiếu số = `—`/"no request"/"no limit", **không bao giờ `0`**.

## Definition of Done (Bước A)

- [x] Toàn bộ acceptance test xanh **không sửa test**; test cũ vẫn xanh (Rust 286/286, UI 458/458 — đo tại HEAD `d3829c1`; mâu thuẫn spec `reasonLabel` đã giải quyết bằng architect ruling `2cf76e8`)
- [x] `just check` + `just ui-check` + `BASE_REF=ai/cc/p1-integration just guard` xanh (zoneA = 0, test-integrity OK)
- [x] `bindings.ts` không drift; `ipc-contract.md` §17 khớp shape thực tế (đã đối chiếu — không lệch)
- [x] Không dependency mới; không chạm file ngoài danh sách (0 manifest đổi)
- [x] `just it "-E 'binary(pod_metrics)'"` xanh trên kind (EVD-cs-17-1)
- [x] `security-reviewer` đã chạy, finding HIGH/MEDIUM đã sửa (M1 → `d3829c1`; review xác minh VERDICT: PASS — `security-review-stepA.md`)
- [x] Evidence EVD-cs-17-1; PR template (Zone B+C, AI disclosure) — `pr-body.md` soạn sẵn, dán khi mở PR (agent không push)

## Definition of Done (Bước B — sau CS-08a)

- [ ] Inspector hiện usage/request/limit/%req/%lim theo container + tổng pod, nhãn nguồn + tuổi mẫu, `—` + lý do khi không có metrics
- [ ] Cột CPU/MEM tuỳ chọn trong bảng pods (header ghi nguồn, tooltip `usageCell`)
- [ ] Polling bị chặn bởi `RefreshGate` (không chồng, sàn 15 s, dừng khi unmount/disconnect)
- [ ] Test Bước B + mọi test cũ xanh; `security-reviewer`; EVD-cs-17-2/3
