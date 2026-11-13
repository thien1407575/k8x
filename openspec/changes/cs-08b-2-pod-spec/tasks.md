# CS-08b-2 — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.

## Allowed files (exact)

Rust (**Zone B**):
- `crates/k8x-kube/src/pod_spec.rs` — thân `pod_spec_of` / `describe_pod_spec` + kiểu `Raw*` / Visitor / helper **private** mới trong file; giữ hằng số, chữ ký, kiểu wire, derive, `serde` rename, module doc. Chỉ **gọi** (không sửa): `crate::discovery::{fetch_capped, CappedGet, FetchError}`, `crate::describe::{sanitize_text, TRUNCATION_MARKER, MAX_DESCRIBE_CONTAINERS, MAX_NAME_BYTES, MAX_QUANTITY_BYTES, KeyValue}`, `crate::events::sanitize_event_text`, `crate::error::map_kube_error`, `crate::logs::{is_dns1123_label, is_dns1123_subdomain}`, `crate::log_stream::ContainerKind`. JSON qua `k8s_openapi::serde_json`; `IgnoredAny`/`Visitor` qua `serde::de`.
- `crates/k8x-app/src/inspect.rs` — **chỉ** thân `resource_describe_pod_spec` (mirror `resource_describe_pod`); giữ chữ ký; **không đổi** code CS-08a/08b-1 trong file.
- `ui/src/lib/bindings.ts` (**chỉ** regen; đã regen ở `[red]` — phải không drift)

UI (**Zone C**):
- `ui/src/lib/inspect/podSpec.ts` (thân hàm; giữ export + header contract)
- `ui/src/lib/api.ts` — **chỉ** thân `describePodSpec` (khối CS-08b-2 cuối file); không đổi adapter/import khác
- `ui/src/components/inspector/InspectorPodSpec.tsx` (thân component; giữ props/export `LoadPodSpec`, header contract)
- `ui/src/components/inspector/InspectorView.tsx` — **chỉ**: mặc định `loadPodSpec = describePodSpec`, `copyName = copyText` (import `copyText` từ `lib/clipboard`), render `<InspectorPodSpec … reloadToken={loadTick} />` trong nội dung describe, nút `inspector-copy-name` + `inspector-copy-status`; cập nhật header comment. Không đổi testid/copy/hành vi 08a/08b-1/17
- `ui/src/index.css` (chỉ token nếu cần — không hex)
- `openspec/changes/cs-08b-2-pod-spec/**` trừ `design.md` và phần Allowed/READ-ONLY/FORBIDDEN của `tasks.md` (evidence, tick DoD, hiệu chỉnh số test)

Planner / design-gate scope (không phải implementer): `docs/vi/TASKS.md` (dòng CS-08), `docs/vi/design/ipc-contract.md` (§24), `docs/vi/design/ui-shell.md` (§23), `feature.md` + `ui-ux.md` (designer), `design-review.md` (Claude).

READ-ONLY (acceptance tests + fixture — không sửa, không skip; test-integrity chặn):
- `crates/k8x-kube/tests/pod_spec.rs`, `crates/k8x-kube/tests/pod_spec_amplification.rs`, `crates/k8x-core/tests/wire_pod_spec.rs`
- `ui/src/lib/inspect/podSpec.test.ts`, `ui/src/lib/api.podSpec.test.ts`, `ui/src/components/inspector/InspectorView.podSpec.test.tsx`, `ui/src/components/inspector/InspectorPodSpec.loading.test.tsx`
- `ui/src/lib/inspect/podSpec.fixtures.ts` (fixture `MOCK_POD_SPEC` / `EMPTY_POD_SPEC`)
- Mọi test cũ: `crates/*/tests/*.rs`, `mod tests` trong `crates/*/src`, `ui/src/**/*.test.ts(x)` — đặc biệt `InspectorView.test.tsx`, `InspectorView.events.test.tsx`, `InspectorView.usage.test.tsx`, `InspectorEvents.*.test.tsx`, `App.inspector.test.tsx` phải xanh **không sửa**
- `crates/k8x-kube/src/lib.rs`, `crates/k8x-app/src/lib.rs` (đã wire `pod_spec` + `collect_commands!` ở `[red]`)

FORBIDDEN: Zone A (`crates/k8x-kube/src/{auth,kubeconfig}/**`, `crates/k8x-kube/src/client.rs`, `crates/k8x-app/capabilities/**`, `crates/k8x-app/tauri.conf.json`, `crates/k8x-config/**`, `*redact*`, `docs/agent/**`, `zones.toml`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`, `.github/**`, `scripts/ci/**`); sửa `crates/k8x-kube/src/{describe,events,discovery,metrics,table,sanitize,logs,log_stream,resources,error,pod_table,watch,version}.rs`; `crates/k8x-app/src/{commands,state,logs,watch,connect,ipc_error,metrics,discovery}.rs`; `ui/src/App.tsx`; `ui/src/lib/mock-data.ts`; `ui/src/lib/inspect/{inspect,events}.ts`; `ui/src/lib/clipboard.ts`; `ui/src/components/inspector/{InspectorEvents,InspectorUsage}.tsx`; `Api::get` / `Api::list` / `Client::request*` / `describe::describe_pod` cho pod spec; `serde_json::Value` hoặc `k8s_openapi::api::core::v1::Pod` toàn phần trong đường decode; mọi verb ghi; đọc object Secret; mọi dependency mới (crate/npm); `cargo generate-lockfile`; `dangerouslySetInnerHTML`; `tracing` tên pod/namespace/payload/body; hiện argv exec ngoài basename argv[0], giá trị header, query/fragment path, `volumeAttributes`, `options`, `audience`, `items`.

## Zone theo file

| File | Zone |
|---|---|
| `crates/k8x-kube/src/pod_spec.rs`, `crates/k8x-kube/src/lib.rs` (1 dòng) | B |
| `crates/k8x-app/src/inspect.rs`, `crates/k8x-app/src/lib.rs` (1 dòng) | B |
| `crates/k8x-kube/tests/pod_spec.rs`, `crates/k8x-kube/tests/pod_spec_amplification.rs`, `crates/k8x-core/tests/wire_pod_spec.rs` | B (test, READ-ONLY) |
| `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `ui/src/lib/inspect/podSpec*.ts`, `ui/src/components/inspector/*` | C |
| `openspec/changes/cs-08b-2-pod-spec/**`, `docs/vi/**` | C |

## Steps (mỗi layer xanh riêng trước khi sang layer sau)

```
export CARGO_TARGET_DIR=…/k8x-wt/.cargo-target CARGO_BUILD_JOBS=2   # KHÔNG tăng jobs (RAM hạn chế)
```

- [x] 0. Planner: acceptance tests + stub (đỏ) + `bindings.ts` regen + docs — commit `[red]`
- [x] 1. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED
- [x] 2. `k8x-kube`: `pod_spec.rs` → `cargo nextest run -p k8x-kube --locked -E 'binary(pod_spec) | binary(pod_spec_amplification)'`
- [x] 3. `k8x-app`: `inspect.rs` → `cargo nextest run -p k8x-core --locked -E 'binary(wire_pod_spec)'`; rồi `cargo clippy --workspace --all-targets --locked -- -D warnings`
- [x] 4. Bindings: `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` (BINDINGS-NO-DRIFT; CRLF-only noise: `git update-index --really-refresh`)
- [x] 5. UI thuần: `pnpm -C ui exec vitest run src/lib/inspect`
- [x] 6. Adapter: `pnpm -C ui exec vitest run src/lib/api.podSpec.test.ts src/lib/api.describe.test.ts`
- [x] 7. `InspectorPodSpec` + `InspectorView`: `pnpm -C ui exec vitest run src/components/inspector src/App` (08a/08b-1/17 + mọi App test xanh **không sửa**)
- [x] 8. `just check` · `just ui-check` · `BASE_REF=26c8a77 just guard` (zoneA = 0; test-integrity: chỉ được có 10 finding `unsafe` dự kiến của `pod_spec_amplification.rs` ⇒ Claude `integrity-ack` — design §Sự thật 11) · `just kind-up && just it "-E 'binary(pod_spec)'"`
- [ ] 9. `security-reviewer` (Zone B: pod object untrusted, allow-list secret — `Raw*` không khai báo field secret —, mảng/map cắt **khi** deserialize (test `pod_spec_amplification`), đường body có trần, sanitize lên DOM, clipboard) — vai trò reviewer (Claude), implementer không tự chạy
- [x] 10. Evidence: EVD-cs-08b-2-3 (log thật mọi gate, **bắt buộc**); EVD-cs-08b-2-1/2 (GUI) ghi `deferred (pre-demo)` (DECISIONS #32) + quy trình chụp

## Verification

```
cargo nextest run --workspace --locked
just gen-types && git diff --exit-code ui/src/lib/bindings.ts
pnpm -C ui exec vitest run
just check && just ui-check && BASE_REF=26c8a77 just guard
just kind-up && just it "-E 'binary(pod_spec)'"
```

## Trạng thái test lúc commit `[red]` (đo thật — `cargo nextest run … --no-fail-fast` + `pnpm -C ui exec vitest run`, base `26c8a77`)

| File | Test | Với stub |
|---|---|---|
| `crates/k8x-kube/tests/pod_spec.rs` | 31 | **đỏ 26**; xanh 5 guard (`frozen_constants`, `empty_spec_is_empty_not_truncated`, `missing_spec_is_an_empty_payload`, `invalid_names_make_zero_requests`, `e2e_pod_spec_of_coredns` — bỏ qua khi không `K8X_E2E`) — guard phải **giữ** xanh |
| `crates/k8x-core/tests/wire_pod_spec.rs` | 1 | xanh (shape — chống drift) |
| `crates/k8x-kube/tests/pod_spec_amplification.rs` | 8 | **đỏ 8** (decode có trần: body hợp lệ ~100k phần tử ⇒ đỉnh bộ nhớ < 1 MiB + đúng trần + `truncated`) |
| Rust cũ | 434 | xanh, phải giữ xanh (`cargo nextest run --workspace --no-fail-fast`: 474 test, 34 đỏ đều mới) |
| `ui/src/lib/inspect/podSpec.test.ts` | 11 | **đỏ 11** |
| `ui/src/lib/api.podSpec.test.ts` | 5 | **đỏ 5** |
| `ui/src/components/inspector/InspectorView.podSpec.test.tsx` | 18 | **đỏ 17**; xanh 1 guard (không gọi pod spec khi describe lỗi / target lạ) |
| `ui/src/components/inspector/InspectorPodSpec.loading.test.tsx` | 6 | **đỏ 6** |
| UI cũ | 961 | xanh, phải giữ xanh |

Tổng UI: **1001 test (39 đỏ, 962 xanh)**. Sau implement: Rust toàn xanh · UI **1001/1001** (đã chứng minh khả thi bằng spike bỏ đi — design §Sự thật 8). `k8x-app` không có test chạy (autotests = false, tauri#14580).

## Constraints

- Không `unwrap`/`expect`/`panic!`/`unsafe` trong src; không `#[allow]` mới; không `todo!`/`unimplemented!`.
- Không bao giờ log tên pod/namespace/payload/body; không đọc Secret; chỉ `GET` một pod (không query, không subresource).
- Bounds: timeout 10 s bao gửi + đọc body; body 2xx ≤ 4 MiB, 4xx/5xx ≤ 64 KiB; caps danh sách/byte theo hằng số trong `pod_spec.rs`; decode hẹp, mảng cắt khi deserialize, không `Value`.
- UI: chỉ `lib/api.ts` chạm Tauri; text-only (không `dangerouslySetInnerHTML`); chuỗi cluster qua `podSpec.ts`/`displayText`; màu qua token; hostPath = chữ + icon (D3); Retry/Copy name là `<button>` thật; mock mode không network; vòng đời section = `InspectorEvents` (in-flight cap + StrictMode).

## Definition of Done

- [x] Toàn bộ acceptance test xanh **không sửa test**; test cũ vẫn xanh (UI 1001/1001; Rust toàn workspace)
- [ ] `just check` + `just ui-check` + `BASE_REF=26c8a77 just guard` xanh (zoneA = 0; test-integrity: chỉ finding `unsafe` dự kiến của `pod_spec_amplification.rs`, đã `integrity-ack`)
- [x] `bindings.ts` không drift; `ipc-contract.md` §24 khớp shape thực tế (implementer báo nếu lệch)
- [x] Không dependency mới; không chạm file ngoài danh sách; `App.tsx` không đổi
- [x] `just it "-E 'binary(pod_spec)'"` xanh trên kind (gồm e2e CoreDNS, EVD-3)
- [ ] `security-reviewer` đã chạy; finding HIGH/MEDIUM đã sửa
- [x] Evidence EVD-cs-08b-2-3 (log thật); EVD-1/2 `deferred (pre-demo)`; PR template (Zone B+C, AI disclosure)

> Ghi chú implementer (2026-11-13, commit `dfdc1a6` + `196c7ee` + evidence):
> `just check` exit 0 (474/474, deny ok) · `just ui-check` exit 0 (1001/1001) ·
> guard: zoneA=0, test-integrity đúng 10 finding `unsafe` dự kiến (DECISIONS #31) —
> exit 1 cho tới khi Claude gắn `integrity-ack` (nên ô DoD thứ 2 chưa tick).
> `just it "-E 'binary(pod_spec)'"` 31/31 gồm e2e CoreDNS (kind k8x-test v1.33.12).
> Còn chờ vai trò reviewer (Claude): bước 9 `security-reviewer` + `integrity-ack`;
> mở PR (Zone B+C, AI disclosure) do maintainer — implementer không push.
> Log thật: `evidence/EVD-cs-08b-2-3.txt`.
