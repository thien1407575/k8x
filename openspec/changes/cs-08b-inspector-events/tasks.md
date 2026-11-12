# CS-08b-1 — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.

## Allowed files (exact)

Rust (Zone B):
- `crates/k8x-kube/src/events.rs` — thân `sanitize_event_text` / `events_of` / `pod_events` + helper **private** mới trong file; giữ hằng số/chữ ký/kiểu wire/derive. Dùng lại (không sửa): `crate::describe::{sanitize_text, mask_url_userinfo, TRUNCATION_MARKER}`, `crate::logs::{is_dns1123_label, is_dns1123_subdomain}`, `crate::error::map_kube_error`. JSON qua `k8s_openapi::serde_json`; đọc body qua `futures::AsyncReadExt` (`take` + `read_to_end`)
- `crates/k8x-app/src/inspect.rs` — **chỉ** thân `validate_events_args` / `resource_events` (+ helper private); giữ chữ ký, `EVENTS_KIND_POD`, và **không đổi** code CS-08a trong file (`validate_describe_args`, `resource_describe_pod`, `preview`, `is_dns1123_*`)
- `ui/src/lib/bindings.ts` (**chỉ** regen; đã regen ở `[red]` — phải không drift)

UI (Zone C):
- `ui/src/lib/inspect/events.ts` (thân hàm; giữ export)
- `ui/src/lib/api.ts` — **chỉ** thân `podEvents`; không đổi adapter khác/import khác
- `ui/src/components/inspector/InspectorEvents.tsx` (thân component; giữ props/export `LoadEvents`)
- `ui/src/components/inspector/InspectorView.tsx` — **chỉ**: mặc định `loadEvents = podEvents`, render `<InspectorEvents … reloadToken={loadTick} />` trong nội dung describe; được `export` hàm `errorText` để InspectorEvents dùng lại. Không đổi testid/copy/hành vi 08a
- `ui/src/index.css` (chỉ token nếu cần — không hex)
- `openspec/changes/cs-08b-inspector-events/**` trừ `design.md` và phần Allowed/READ-ONLY/FORBIDDEN của `tasks.md` (evidence, tick DoD, hiệu chỉnh số test)

Planner / design-gate scope (không phải implementer): `docs/vi/TASKS.md` (dòng CS-08), `docs/vi/design/ipc-contract.md` (§19), `docs/vi/design/ui-shell.md` (§19), `feature.md` + `ui-ux.md` (designer), `design-review.md` (Claude).

READ-ONLY (acceptance tests + fixture — không sửa, không skip; test-integrity chặn):
- `crates/k8x-kube/tests/pod_events.rs`, `crates/k8x-core/tests/wire_events.rs`
- `ui/src/lib/inspect/events.test.ts`, `ui/src/lib/api.events.test.ts`, `ui/src/components/inspector/InspectorView.events.test.tsx`
- `ui/src/lib/inspect/events.fixtures.ts` (fixture `MOCK_POD_EVENTS` đã commit)
- Mọi test cũ: `crates/*/tests/*.rs`, `mod tests` trong `crates/*/src`, `ui/src/**/*.test.ts(x)` (CS-05/06/06b-1/08a/15/18a/18b) — đặc biệt `InspectorView.test.tsx`, `App.inspector.test.tsx` phải xanh **không sửa**
- `crates/k8x-kube/src/lib.rs`, `crates/k8x-app/src/lib.rs` (đã wire `events` + `collect_commands!` ở `[red]`), `crates/k8x-kube/src/describe.rs` (planner đã đổi `mask_url_userinfo` → `pub(crate)`; không sửa gì thêm)

FORBIDDEN: Zone A (`crates/k8x-kube/src/{auth,kubeconfig}/**`, `crates/k8x-kube/src/client.rs`, `crates/k8x-app/capabilities/**`, `crates/k8x-app/tauri.conf.json`, `crates/k8x-config/**`, `*redact*`, `docs/agent/**`, `zones.toml`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`); sửa `crates/k8x-kube/src/{describe,logs,log_stream,resources,error,pod_table,watch,version}.rs`; `crates/k8x-app/src/{commands,state,logs,watch,connect,ipc_error}.rs`; `ui/src/App.tsx` (không cần — mặc định `loadEvents`); `ui/src/lib/mock-data.ts`; `ui/src/lib/inspect/inspect.ts`; `ui/src/lib/logs/**`; `ui/src/components/PodsTable.tsx` (chỉ import được nếu cần — không, `ageText` tự có); mọi file CS-17/CS-13a (`metrics*`, `discovery*`); volumes/mounts/probes/tolerations (CS-08b-2); `Api::list` / `Client::request` / `Client::request_text` cho events; watch events; mọi verb ghi; mọi dependency mới (crate/npm); `cargo generate-lockfile`; `dangerouslySetInnerHTML`; `tracing` tên pod/namespace/payload/body.

## Steps (mỗi layer xanh riêng trước khi sang layer sau)

```
export CARGO_TARGET_DIR=…/k8x-wt/.cargo-target CARGO_BUILD_JOBS=2
```

- [x] 0. Planner: acceptance tests + stub (đỏ) + `bindings.ts` regen + docs — commit `[red]`
- [x] 1. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED
  > APPROVED (commit `5616e50`, carried sau rebase `b23615f`) — khớp SHA trước khi code.
- [x] 2. `k8x-kube`: `events.rs` → `cargo nextest run -p k8x-kube --locked -E 'binary(pod_events)'`
  > 27/27 xanh (bounded decode ngay trong deser + sanitize + lỗi tĩnh) — EVD-3 §1/§4.
- [x] 3. `k8x-app`: `inspect.rs` → `cargo nextest run -p k8x-core --locked -E 'binary(wire_events)'`; rồi `cargo clippy --workspace --all-targets --locked -- -D warnings`
  > wire_events 7/7 · clippy -D warnings sạch — EVD-3 §1.
- [x] 4. Bindings: `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` (BINDINGS-NO-DRIFT)
  > exit=0 sau regen — EVD-3 §1b.
- [x] 5. UI thuần: `pnpm -C ui exec vitest run src/lib/inspect`
  > events.test 7/7 + inspect.test 7/7 — EVD-3 §2.
- [x] 6. Adapter: `pnpm -C ui exec vitest run src/lib/api.events.test.ts src/lib/api.describe.test.ts`
  > api.events 5/5 + api.describe 5/5 — EVD-3 §2.
- [x] 7. `InspectorEvents` + `InspectorView`: `pnpm -C ui exec vitest run src/components/inspector src/App` (08a InspectorView + mọi App test xanh **không sửa**)
  > InspectorView.events 12/12 · InspectorView.test 14/14 + App.inspector 8/8 xanh KHÔNG sửa; mọi App test xanh — EVD-3 §2.
- [x] 8. `just check` · `just ui-check` · `BASE_REF=ai/cc/p1-integration just guard` · `just kind-up && just it "-E 'binary(pod_events)'"`
  > check exit=0 (367/367) · ui-check exit=0 (523/523) · guard zoneA=0 / test-integrity OK · it 27/27 trên kind (cluster k8x-test đã sẵn sàng; kubeconfig export vào .tmp/kubeconfig) — EVD-3.
- [ ] 9. `security-reviewer` (Zone B: list untrusted, đường body có trần, sanitize lên DOM) — vai trò reviewer (Claude), implementer không tự chạy
- [x] 10. Evidence EVD-cs-08b-1-1…3 vào `openspec/changes/cs-08b-inspector-events/evidence/` (EVD-3 output thật; EVD-1/2 "manual check needed" + quy trình chụp nếu sandbox không có GUI — tiền lệ cs-08a)
  > EVD-3 = log thật mọi gate; EVD-1/2 manual-check-needed + capture script (kind + mock) — commit cùng [green].

## Verification

```
cargo nextest run --workspace --locked
just gen-types && git diff --exit-code ui/src/lib/bindings.ts
pnpm -C ui exec vitest run
just check && just ui-check && BASE_REF=ai/cc/p1-integration just guard
just kind-up && just it "-E 'binary(pod_events)'"
just kind-up && pnpm -C ui build && KUBECONFIG=.tmp/kubeconfig cargo run -p k8x-app   # thủ công: EVD-1..2
```

## Trạng thái test lúc commit `[red]` (đo thật — `cargo nextest run --workspace --locked --no-fail-fast` + `pnpm -C ui exec vitest run`, base `f7bf9e1`)

| File | Test | Với stub |
|---|---|---|
| `crates/k8x-kube/tests/pod_events.rs` | 27 | **đỏ 24**; xanh 3 (`frozen_constants`, `empty_list_is_empty_not_truncated` — guard, phải **giữ** xanh; e2e skip không `K8X_E2E`) |
| `crates/k8x-core/tests/wire_events.rs` | 7 | **đỏ 5** (`validate_events_args`); xanh 2 (shape/`EVENTS_KIND_POD` + chấp nhận arg hợp lệ — chống drift) |
| Rust cũ | 244 | xanh, phải giữ xanh |
| `ui/src/lib/inspect/events.test.ts` | 7 | **đỏ 7** |
| `ui/src/lib/api.events.test.ts` | 5 | **đỏ 5** |
| `ui/src/components/inspector/InspectorView.events.test.tsx` | 12 | **đỏ 11**; xanh 1 guard (không gọi events khi describe lỗi / target lạ) |
| UI cũ | 429 | xanh, phải giữ xanh (gồm `InspectorView.test.tsx` 14, `App.inspector.test.tsx` 8) |

Tổng: **Rust 278 test (29 đỏ)** · **UI 453 test (23 đỏ)**. Sau implement: Rust 278/278 · UI 453/453. `k8x-app` không có test chạy (autotests = false, tauri#14580).

> Hiệu chỉnh số test (implementer, 2026-11-13 — được phép theo Allowed files): bảng trên đo tại base `f7bf9e1`.
> Sau rebase lên `99ef60b` (đã merge CS-13a-1 + CS-17), đo lại toàn workspace: **Rust 367/367** (44 binaries,
> gồm `mod tests`; "1 leaky" là annotation pass của nextest, không phải failure) · **UI 523/523** (56 files).
> Số test acceptance từng file không đổi (pod_events 27 · wire_events 7 · events.test 7 · api.events 5 ·
> InspectorView.events 12); test cũ không sửa — test-integrity OK. Kết quả sau implement: Rust 367/367 · UI 523/523 (EVD-3).

## Constraints

- Không `unwrap`/`expect`/`panic!`/`unsafe` trong src; không `#[allow]` mới; không `todo!`.
- Không bao giờ log tên pod/namespace/payload/body; không đọc Secret; chỉ `GET list events` (field selector + limit).
- Bounds: timeout 10 s bao gửi + đọc body; body ≤ 2 MiB; `limit=500`; trả ≤ 100 event; byte cap reason 128, message 1024, source 512, fieldPath 253 (+ marker).
- UI: chỉ `lib/api.ts` chạm Tauri; text-only (không `dangerouslySetInnerHTML`); chuỗi cluster qua helper `events.ts` (`displayText`); màu qua token; Warning = chữ + icon (D3); Retry là `<button>` thật; mock mode không network.

## Definition of Done

- [x] Toàn bộ acceptance test xanh **không sửa test**; test cũ vẫn xanh (Rust 367/367, UI 523/523 — hiệu chỉnh sau rebase, xem note dưới bảng [red])
  > pod_events 27/27 · wire_events 7/7 · events.test 7/7 · api.events 5/5 · InspectorView.events 12/12;
  > InspectorView.test 14/14 + App.inspector 8/8 xanh không sửa; test-integrity OK.
- [x] `just check` + `just ui-check` + `BASE_REF=ai/cc/p1-integration just guard` xanh (zoneA = 0, test-integrity OK)
  > check exit=0 (367/367, deny OK) · ui-check exit=0 (523/523) · guard zoneA=0 zoneB=7, test-integrity OK — EVD-3 §1–3.
- [x] `bindings.ts` không drift; `ipc-contract.md` §19 khớp shape thực tế (implementer báo nếu lệch)
  > `git diff --exit-code` = 0 sau regen; đã đối chiếu §19: chữ ký `resource_events(clusterId, ns, kind, name)`,
  > chỉ `Pod`, GET fieldSelector + limit=500 qua `request_stream`, `take(2MiB+1)`, 1 timeout 10s bao gửi+body,
  > lỗi tĩnh, payload `{events, truncated}`, cap 128/1024/512/253, loại involvedObject lạ — khớp, không lệch.
- [x] Không dependency mới; không chạm file ngoài danh sách; `App.tsx` không đổi
  > Không đụng Cargo.toml/package.json/lockfile (guard: 0 finding dependency); chỉ 6 file Allowed + tasks.md/evidence.
- [x] `just it "-E 'binary(pod_events)'"` xanh trên kind (EVD-3)
  > 27/27, gồm e2e_events_of_kube_system_pod (K8X_E2E=1, kind k8x-test) — EVD-3 §4.
- [ ] `security-reviewer` đã chạy; finding HIGH/MEDIUM đã sửa
- [ ] Evidence EVD-cs-08b-1-1…3; PR template (Zone B+C, AI disclosure)
  > EVD-1…3 đã commit cùng [green]; EVD-3 = log thật (mọi gate xanh). EVD-1/2 manual-check-needed
  > (người có desktop chụp theo script trước merge — tiền lệ cs-08a/cs-18a/cs-06b-1); PR template chờ mở PR.
