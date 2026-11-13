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

## Allowed files — Bước B (exact — CHỐT ở commit `[red]` Bước B; Zone C; design.md §"Bước B")

> Gate B (DECISIONS #28): designer viết addendum `ui-ux.md` (Bước B: section Usage, cột bảng, notice Q7, copy đã pin trong test) → Claude `design-review.md` gate B `VERDICT: APPROVED` khớp SHA → mới code. `ai/oc/*` KHÔNG tạo/sửa `design-review.md`.

- `ui/src/lib/metrics/listScope.ts` — thân `usageListArgsOf` / `usageScopeKey` (+ helper private); giữ chữ ký
- `ui/src/lib/metrics/usePodUsageList.ts` — thân hook (+ helper private); giữ export/hằng số/kiểu (`USAGE_TICK_MS`, `USAGE_LIST_ERROR_HINT`, `IDLE_USAGE_VIEW`, `PodUsageListView`, `LoadUsageList`)
- `ui/src/components/PodsTable.tsx` — **chỉ** render 2 cột khi có prop `usage` (header + `title`, ô `pod-cpu-*`/`pod-mem-*`); giữ export/hằng số đã thêm; không đổi hành vi khi không có `usage`
- `ui/src/components/PodsUsageTable.tsx` — thân component (hook + notice/dismiss + ghi chú cắt + truyền `usage`); giữ props
- `ui/src/components/inspector/InspectorUsage.tsx` — thân component; giữ export/hằng số/props
- `ui/src/components/inspector/InspectorView.tsx` — **chỉ** phần đã thêm ở `[red]` (prop `loadUsage`, chỗ render `InspectorUsage`) nếu cần chỉnh; không đổi phần CS-08a/08b
- `ui/src/App.tsx` — **chỉ** 3 thay đổi ở design.md §"Bước B" App wiring (import; state `usageRefreshToken` + bump trong `refresh`; `<PodsTable>` → `<PodsUsageTable usageArgs usageRefreshToken>` trong `renderPodsView`)
- `openspec/changes/cs-17-pod-metrics/**` trừ `design.md`, `design-review.md` và phần Allowed/READ-ONLY/FORBIDDEN của `tasks.md` (evidence, tick DoD, hiệu chỉnh số test)

READ-ONLY Bước B (acceptance tests): `ui/src/lib/metrics/listScope.test.ts`, `ui/src/lib/metrics/usePodUsageList.test.tsx`, `ui/src/components/PodsTable.usage.test.tsx`, `ui/src/components/PodsUsageTable.test.tsx`, `ui/src/components/inspector/InspectorView.usage.test.tsx`, `ui/src/App.usage.test.tsx` + mọi test cũ (đặc biệt `InspectorView*.test.tsx`, `InspectorEvents*.test.tsx`, `PodsTable*.test.tsx`, `App*.test.tsx`) + `ui/src/lib/metrics/{usage.ts,fixtures.ts}` + `ui/src/lib/api.ts` + `ui/src/lib/bindings.ts`.

FORBIDDEN Bước B: mọi file Rust/`Cargo.*`/`package.json`/`pnpm-lock.yaml`; `ui/src/lib/filter/**` (không sort theo usage — design.md S3); `ui/src/components/inspector/InspectorEvents.tsx`; `ui/src/index.css`; IPC/bindings mới; `dangerouslySetInnerHTML`; hiện text `IpcError` của `podUsageList` (chỉ hint tĩnh).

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
- [x] 11. Rebase lên integration (CS-08a/08b-1/06b-1/13a-1/H1/H1c) — branch fast-forward tới `9d03055`; UI 570/570 xanh trước `[red]` B.
- [x] 12. **(Bước B)** Planner: acceptance test UI Bước B (6 file, 81 test — design.md §Test strategy) + stub + chốt Allowed files B — commit `[red]` riêng
- [x] 12b. **(Gate B)** Designer: addendum `ui-ux.md` Bước B → Claude `design-review.md` gate B APPROVED khớp SHA (trước khi code) — APPROVED @ `1da0f13`, Reviewed-Commit `47aaa6b` khớp SHA commit cuối chạm `ui-ux.md`/`feature.md`; code Bước B bắt đầu sau gate (`bdb4057`)
- [x] 13. **(Bước B, theo thứ tự — mỗi bước xanh trước bước sau)** — ĐẠT: cả 6 layer xanh riêng trước khi sang layer kế; full vitest 651/651 (EVD-cs-17-2)
  - 13.1 `listScope.ts` → `pnpm -C ui exec vitest run src/lib/metrics/listScope.test.ts` (7/7) — xanh 7/7
  - 13.2 `usePodUsageList.ts` → `pnpm -C ui exec vitest run src/lib/metrics/usePodUsageList.test.tsx` (18/18) — xanh 18/18
  - 13.3 `PodsTable.tsx` cột usage → `pnpm -C ui exec vitest run src/components/PodsTable` (mới 13/13 + CS-05/06/08a/15 không đổi) — xanh: cả nhóm PodsTable 36/36 (13 mới + 23 cũ)
  - 13.4 `PodsUsageTable.tsx` → `pnpm -C ui exec vitest run src/components/PodsUsageTable.test.tsx` (16/16) — xanh 16/16
  - 13.5 `InspectorUsage.tsx` → `pnpm -C ui exec vitest run src/components/inspector` (mới 21/21 + CS-08a/08b-1/H1/H1c không đổi) — xanh: cả nhóm inspector 52/52 (21 mới + 31 cũ, gồm InspectorEvents)
  - 13.6 `App.tsx` wiring → `pnpm -C ui exec vitest run src/App` (mới 6/6 + mọi `App*.test.tsx` không đổi) — xanh: cả nhóm App 68/68 (6 mới + 62 cũ)
- [ ] 14. **(Bước B)** `just ui-check` · `BASE_REF=<integration> just guard` · `security-reviewer` (DOM, polling) · EVD-cs-17-2 (log tự động; GUI EVD-cs-17-2/3 **deferred — DECISIONS #32**) — ui-check + guard + EVD-cs-17-2 XONG @ `bdb4057` (zoneA=0, test-integrity OK); **security-review độc lập CHỜ Claude** (self-assessment implementer: `security-review-stepB.md` — không thay thế review độc lập)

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

## Trạng thái test Bước B lúc commit `[red]` (đo thật 2026-11-13, vitest, HEAD trước = `9d03055`)

| File | Test | Với stub |
|---|---|---|
| `ui/src/lib/metrics/listScope.test.ts` | 7 | đỏ 7 |
| `ui/src/lib/metrics/usePodUsageList.test.tsx` | 18 | đỏ 17; xanh 1 (`args null` → idle — guard) |
| `ui/src/components/PodsTable.usage.test.tsx` | 13 | đỏ 12; xanh 1 (không `usage` → cột frozen — guard) |
| `ui/src/components/PodsUsageTable.test.tsx` | 16 | đỏ 14; xanh 2 (không ghi chú cắt khi list đủ; `usageArgs null` → 0 call) |
| `ui/src/components/inspector/InspectorView.usage.test.tsx` | 21 | đỏ 20; xanh 1 (describe lỗi / target lạ → 0 call) |
| `ui/src/App.usage.test.tsx` | 6 | đỏ 6 |
| UI cũ | 570 | xanh, phải giữ xanh (stub không đổi hành vi) |

Tổng UI: **651 test (76 đỏ)**. Mục tiêu Bước B: **UI 651/651**. Rust không đổi ở Bước B (không chạm crate; số đo cuối của Bước A + CS-H1/H1c giữ nguyên — implementer chạy `just check` để xác nhận không hồi quy). **Kết quả Bước B (2026-11-13, HEAD `bdb4057`): UI 651/651 — ĐẠT (81 mới + 570 cũ, không sửa test); `just check` Rust 434/434 (1 leaky có sẵn) — không hồi quy; `just ui-check` + guard xanh (zoneA=0, test-integrity OK); xem EVD-cs-17-2.**

## Definition of Done (Bước B)

- [x] Gate B: addendum `ui-ux.md` + `design-review.md` gate B APPROVED khớp SHA trước khi code (`1da0f13`, Reviewed-Commit `47aaa6b` khớp)
- [x] Inspector: section Usage (usage | request | limit | % req | % lim, CPU + memory working set, sidecar `(sidecar)`, `Pod total`), nhãn `metrics-server · <w>s window · <age> ago` có tick, `—` + `reasonLabel — hint` khi không có mẫu, ghi chú cắt; nạp sau describe, Refresh chung, 1 in-flight + gộp, StrictMode-safe, không tự refresh (21/21 test mới + 31 cũ nhóm inspector xanh — EVD-cs-17-2)
- [x] Bảng pods: cột `CPU (metrics-server)` / `MEM (metrics-server)` sau `Restarts` khi list từng `available` trong scope; ẩn + 1 notice (Dismiss theo scope) khi chưa từng available; ghi chú cắt; không sort theo usage (S3) (13/13 + 16/16 test mới, 23 cũ PodsTable xanh — EVD-cs-17-2)
- [x] Polling: `RefreshGate` (15 s auto chỉ khi bảng hiển thị + document visible, 1 s thủ công qua `r`/Refresh, không chồng, dispose khi unmount/đổi scope/args null), kết quả muộn bị bỏ, reject → hint tĩnh (18/18 test hook xanh — EVD-cs-17-2)
- [x] App: chỉ 3 thay đổi đã chốt; mọi test cũ xanh **không sửa**; UI 651/651; `just ui-check` + guard xanh (zoneA = 0, test-integrity OK) (@ `bdb4057` — EVD-cs-17-2)
- [ ] `security-reviewer` (DOM text-only, polling, không rò text lỗi); EVD-cs-17-2 (log tự động); GUI EVD deferred (DECISIONS #32) — EVD-cs-17-2 XONG (log tự động, GUI deferred #32); **review độc lập CHỜ Claude** (self-assessment implementer: `security-review-stepB.md` — không thay thế review độc lập, precedent Bước A)
