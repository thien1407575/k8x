# CS-08a — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.

## Allowed files (exact)

Rust (Zone B):
- `crates/k8x-kube/src/describe.rs` — thân `sanitize_text` / `describe_of` / `describe_pod` + helper **private** mới trong file; giữ hằng số/chữ ký/kiểu wire/derive
- `crates/k8x-app/src/inspect.rs` — thân `validate_describe_args` / `resource_describe_pod` + helper private; giữ chữ ký. **Lưu ý validate:** `is_dns1123_*` là `pub(crate)` trong `k8x-kube` ⇒ không gọi được từ `k8x-app`. Được dùng `k8x_kube::log_stream::check_log_request` / `k8x_kube::resources::validate_namespace` **chỉ như phép kiểm hợp lệ** (bỏ message trả về — message CS-04 echo toàn bộ input bằng `{:?}`, sẽ trượt test `validate_rejects_bad_pod_without_echoing_long_input`), hoặc tự viết kiểm DNS-1123 private trong `inspect.rs`. Message lỗi tự dựng trong `inspect.rs`: chứa tên field (`clusterId`/`namespace`/`pod`), echo ≤ 64 ký tự đã `escape_default`; thứ tự clusterId → namespace → pod
- `ui/src/lib/bindings.ts` (**chỉ** regen; đã regen ở `[red]` — phải không drift)

UI (Zone C):
- `ui/src/lib/table/rowKeys.ts`, `ui/src/lib/table/selection.ts` (thân hàm; giữ export/hằng số)
- `ui/src/lib/inspect/inspect.ts` (thân hàm)
- `ui/src/lib/api.ts` — **chỉ** thân `describePod`; không đổi adapter khác
- `ui/src/components/PodsTable.tsx` — **chỉ** selection/phím/hint khi có `rowActions` (+ `id` row, `tabIndex`/`aria-activedescendant` trên `pods-scroll`); không đổi cột/header/nút Logs/hành vi khi prop vắng. `virtualizer.scrollToIndex` phải an toàn trong jsdom (không layout) — nếu ném lỗi thì bọc/guard, không sửa test
- `ui/src/components/inspector/InspectorView.tsx` (+ file con mới trong `ui/src/components/inspector/` nếu cần, không test mới; được thêm prop **optional** cho focus)
- `ui/src/App.tsx` — **chỉ** 5 điểm nối dây ở design.md §"App wiring" (callback `openInspector`, prop `rowActions`, nhánh `inspector` trong `renderTabBody` sau kiểm stale, nới điều kiện `onViewKeyDown`, focus inspector cho `d`)
- `ui/src/index.css` (chỉ token nếu cần — không hex)
- `openspec/changes/cs-08a-row-keys-describe/**` trừ `design.md` và phần Allowed/READ-ONLY/FORBIDDEN của `tasks.md` (evidence, tick DoD, hiệu chỉnh số test)

Planner / design-gate scope (không phải implementer): `docs/vi/TASKS.md` (dòng CS-08), `docs/vi/design/ipc-contract.md` (§6.3 + §16), `docs/vi/design/ui-shell.md` (§16), `feature.md` + `ui-ux.md` (designer), `design-review.md` (Claude).

READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn):
- `crates/k8x-kube/tests/describe.rs`, `crates/k8x-core/tests/wire_describe.rs`
- `ui/src/lib/table/{rowKeys,selection}.test.ts`, `ui/src/lib/inspect/inspect.test.ts`, `ui/src/lib/api.describe.test.ts`, `ui/src/components/PodsTable.select.test.tsx`, `ui/src/components/inspector/InspectorView.test.tsx`, `ui/src/App.inspector.test.tsx`
- `ui/src/lib/mock-data.ts` (fixture `MOCK_POD_DESCRIBE` đã commit)
- Mọi test cũ: `crates/*/tests/*.rs`, `mod tests` trong `crates/*/src`, `ui/src/**/*.test.ts(x)` (CS-05/06/15/18a/18b)
- `crates/k8x-kube/src/lib.rs`, `crates/k8x-app/src/lib.rs` (đã wire `describe`/`inspect` + `collect_commands!` ở `[red]`)

FORBIDDEN: Zone A (`crates/k8x-kube/src/{auth,kubeconfig}/**`, `crates/k8x-kube/src/client.rs`, `crates/k8x-app/capabilities/**`, `crates/k8x-app/tauri.conf.json`, `crates/k8x-config/**`, `*redact*` — **gọi** `k8x_core::redact::{is_sensitive_key, REDACTED}` thì được, sửa thì không —, `docs/agent/**`, `zones.toml`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`); sửa `crates/k8x-kube/src/{logs,log_stream,resources,error,pod_table,watch,version}.rs` (chỉ **dùng lại** `is_dns1123_label`/`is_dns1123_subdomain` (`pub(crate)`), `pod_row`, `map_kube_error`, `ContainerKind`); đổi command/event đã frozen (CS-05/06/15/18a/18b); `activity.ts`, `shellStore.ts`, `TabStrip.tsx`, `LogsView.tsx`, `FilterBar.tsx`, `liveStore.ts`, `lib/logs/**` (chỉ import `sanitizeLogText`); `resource_events`/mục Events (CS-08b); hiện thực shell/YAML/port-forward (CS-10/09/11) hay bất kỳ verb ghi nào; persist layout (CS-07); mọi dependency mới (crate/npm); `cargo generate-lockfile`; `dangerouslySetInnerHTML`; `tracing` tên pod/namespace/payload.

## Steps (mỗi layer xanh riêng trước khi sang layer sau)

```
export CARGO_TARGET_DIR=…/k8x-wt/.cargo-target CARGO_BUILD_JOBS=2
```

- [x] 0. Planner: acceptance tests + stub (đỏ) + `bindings.ts` regen + docs — commit `[red]`
- [x] 1. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED
- [x] 2. `k8x-kube`: `describe.rs` → `cargo nextest run -p k8x-kube --locked -E 'binary(describe)'`
- [x] 3. `k8x-app`: `inspect.rs` → `cargo nextest run -p k8x-core --locked -E 'binary(wire_describe)'`; rồi `cargo clippy --workspace --all-targets --locked -- -D warnings`
- [x] 4. Bindings: `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` (BINDINGS-NO-DRIFT)
- [x] 5. UI thuần: `pnpm -C ui exec vitest run src/lib/table src/lib/inspect`
- [x] 6. Adapter: `pnpm -C ui exec vitest run src/lib/api.describe.test.ts`
- [x] 7. `PodsTable` + `InspectorView`: `pnpm -C ui exec vitest run src/components/PodsTable src/components/inspector` (CS-05/06/15 PodsTable test xanh **không sửa**)
- [x] 8. `App.tsx` nối dây → `pnpm -C ui exec vitest run src/App` (App.inspector + mọi App test cũ xanh **không sửa**)

> **BLOCKED — mâu thuẫn spec đóng băng (bước 8, 2026-11-12):** `App.inspector.test.tsx:165-166,183-184`
> (`tabsIn` = `within(getByTestId("zone-…"))`) đòi `zone-right`/`zone-bottom` **hiện diện trong DOM** khi zone rỗng
> (chưa mở tab nào). Nhưng B93 (`cs-18a-shell-foundation/feature.md:160`) đóng băng zone-bottom/right "render **only
> when `visible && tabs.length > 0`** (hidden or empty ⇒ absent from the DOM)"; `App.logs.test.tsx:180` đòi
> `zone-bottom` null sau khi đóng tab logs cuối; `App.shell.test.tsx:184,198` đòi zone hidden null. State shell của
> cả hai kịch bản là identical (`{tabs:[], active:null, visible:true}` — `shellStore.ts:90-92`; close không đổi
> `visible`) ⇒ không hàm render thuần theo shell state nào thỏa mãn cả hai. Sửa điều kiện zone-render
> (`App.tsx:1399-1400`) nằm ngoài 5 điểm nối dây (design.md §"App wiring"); acceptance tests là READ-ONLY ⇒ dừng,
> bàn giao planner/architect (01-workflow.md rule 3). Wiring `App.tsx` đã hoàn tất về chức năng (App 60/62 — chỉ 2
> test mâu thuẫn đỏ, mọi assertion hint/inspect khác xanh), để **uncommitted** trong worktree chờ quyết định.
>
> **Vòng sửa 1 (2026-11-12, verifier FAIL):** vẫn chưa có ruling (đã kiểm mọi branch + DECISIONS.md + ui-shell §16
> + feature §9). Giữ nguyên trạng thái escalate theo finding MAJOR. Đã sửa trong wiring uncommitted: nhận diện grid
> bằng class ngữ nghĩa `pods-grid` (PodsTable interactive) thay `data-testid` trong `onViewKeyDown` (finding MINOR;
> testid vẫn giữ cho test; App+PodsTable 83/85 — chỉ 2 test BLOCKED đỏ). Evidence EVD-1…3 đã có (EVD-3 log thật;
> EVD-1/2 manual-check-needed + quy trình chụp/quay theo tiền lệ cs-18a/cs-06b-1).
>
> **RESOLVED (vòng sửa 2, 2026-11-12):** architect ruling = commit `4fe93ec` (spec owner Claude, KHÔNG phải
> implementer): helper `tabsIn` của test `[red]` dùng `queryByTestId` — zone vắng mặt = 0 tab, đúng B93
> (zone rỗng/ẩn absent khỏi DOM); ngữ nghĩa assertion "không tab nào mở" giữ nguyên, không skip/weaken.
> Implementer commit wiring `03d6e40` `[green]` (5 điểm nối dây design.md + class ngữ nghĩa `pods-grid`).
> Kết quả: App 62/62 · toàn bộ UI 429/429 · Rust 240/240 — không implementer sửa acceptance test nào.
- [x] 9. `just check` · `just ui-check` · `BASE_REF=ai/cc/p1-integration just guard` · `just kind-up && just it "-E 'binary(describe)'"` (filter trần `describe` khớp theo tên test, không theo binary — dùng `-E`)
  > Vòng sửa 2 (2026-11-12, log thật EVD-3 §R2, HEAD `03d6e40` sau ruling `4fe93ec`): `just check` exit=0
  > (240/240, bindings no-drift) · `just ui-check` exit=0 (tsc+eslint+vitest **429/429**) · `just guard` exit=0
  > (zoneA=0, test-integrity OK, 0 finding dependency) · `just it "-E 'binary(describe)'"` exit=0 (23/23, e2e
  > thật trên kind k8x-test đang chạy — không cần `kind-up` lại) · `pnpm -C ui build` exit=0.
  > (Vòng sửa 1: ui-check 427/429 — 2 test BLOCKED, đã resolved bằng ruling; xem note bước 8.)
- [ ] 10. `security-reviewer` (Zone B: IPC đọc object untrusted, quy tắc Secret, sanitize lên DOM)
  > Vai trò reviewer (Claude) — implementer không tự chạy; chờ review trước merge (như cs-06b-1 bước 11).
- [x] 11. Evidence EVD-cs-08a-1…3 vào `openspec/changes/cs-08a-row-keys-describe/evidence/` (EVD-3 output thật; EVD-1/2 = "manual check needed" + quy trình chụp/quay — sandbox không có GUI capture, không thêm dependency Playwright; tiền lệ cs-18a/cs-06b-1)

## Verification

```
cargo nextest run --workspace --locked
just gen-types && git diff --exit-code ui/src/lib/bindings.ts
pnpm -C ui exec vitest run
just check && just ui-check && BASE_REF=ai/cc/p1-integration just guard
just kind-up && just it "-E 'binary(describe)'"
just kind-up && pnpm -C ui build && KUBECONFIG=.tmp/kubeconfig cargo run -p k8x-app   # thủ công: EVD-1..2
```

## Trạng thái test lúc commit `[red]` (đo thật — `cargo nextest run --workspace --locked --no-fail-fast` + `pnpm -C ui exec vitest --run`)

| File | Test | Với stub |
|---|---|---|
| `crates/k8x-kube/tests/describe.rs` | 23 | **đỏ 20**; xanh 3 (`frozen_constants`, e2e skip không `K8X_E2E`, guard `no_secret_marker_ever_serialized` — phải **giữ** xanh sau implement) |
| `crates/k8x-core/tests/wire_describe.rs` | 6 | **đỏ 4** (`validate_describe_args`); xanh 2 (shape/tag — chống drift) |
| Rust cũ | 211 | xanh, phải giữ xanh |
| `ui/src/lib/table/rowKeys.test.ts` | 8 | **đỏ 3**; xanh 5 guard (phím bị bỏ qua/không bind, tập hợp label) |
| `ui/src/lib/table/selection.test.ts` | 8 | **đỏ 5**; xanh 3 (`rowKey`, bảng rỗng, không selection) |
| `ui/src/lib/inspect/inspect.test.ts` | 7 | **đỏ 7** |
| `ui/src/lib/api.describe.test.ts` | 5 | **đỏ 5** |
| `ui/src/components/PodsTable.select.test.tsx` | 12 | **đỏ 7**; xanh 5 guard (không prop = bảng cũ, không selection thì không gì, chord/`g`/`Delete`, `/`/`r` không bị prevent, Enter trên nút Logs) |
| `ui/src/components/inspector/InspectorView.test.tsx` | 14 | **đỏ 14** |
| `ui/src/App.inspector.test.tsx` | 8 | **đỏ 8** |
| UI cũ | 287 | xanh, phải giữ xanh |

Tổng: **Rust 240 test (24 đỏ)** · **UI 349 test (49 đỏ)**. Sau implement: Rust 240/240 · UI 349/349. `k8x-app` không có test chạy (autotests = false, tauri#14580).

> Hiệu chỉnh sau rebase lên `ai/cc/p1-integration` (đo 2026-11-12): UI tổng **429 test** (+80 test từ integration base).
> Vòng sửa 2 (sau ruling `4fe93ec` + wiring `03d6e40`): Rust **240/240** · UI **429/429** — toàn bộ acceptance
> test xanh, mọi test cũ giữ nguyên không implementer sửa (helper `tabsIn` của test `[red]` do spec owner sửa
> trong ruling, đúng B93).

## Constraints

- Không `unwrap`/`expect`/`panic!`/`unsafe` trong src; không `#[allow]` mới; không `todo!`.
- Không bao giờ log tên pod/namespace/payload/body; không đọc Secret; chỉ `GET pod`.
- Bounds: timeout 10 s; labels/annotations 64; conditions 16; containers 64; env 128, envFrom 32, ports 32, resources 16 / container; byte cap: tên 253, image 512, value/message 1024, env value 256, quantity 64 (+ marker).
- UI: chỉ `lib/api.ts` chạm Tauri; text-only render (không `dangerouslySetInnerHTML`); chuỗi cluster qua `displayText`/`stateText`/`envSourceText`; màu qua token; OOMKilled = chữ + icon (không chỉ màu — D3); mọi control là phần tử thật dùng được 100% bằng bàn phím; mock mode không network.

## Definition of Done

- [x] Toàn bộ acceptance test xanh **không sửa test**; test cũ vẫn xanh (Rust 240/240, UI 429/429)
  > Rust 240/240 ✓ · UI 429/429 ✓ (vòng sửa 2). Implementer không sửa acceptance test; ruling `4fe93ec`
  > (spec owner) sửa helper `tabsIn` của test `[red]` theo B93 — xem note RESOLVED bước 8.
- [x] `just check` + `just ui-check` + `BASE_REF=ai/cc/p1-integration just guard` xanh (zoneA = 0, test-integrity OK)
  > check ✓ (240/240) · ui-check ✓ (429/429) · guard ✓ (zoneA=0, test-integrity OK, 0 finding dependency) — EVD-3 §R2.
- [x] `bindings.ts` không drift; `ipc-contract.md` §16 khớp shape thực tế (implementer báo nếu lệch)
  > `git diff ui/src/lib/bindings.ts` = 0 dòng sau regen; §16 khớp (shape test wire_describe xanh).
- [x] Không dependency mới; không chạm file ngoài danh sách
- [x] `just it "-E 'binary(describe)'"` xanh trên kind (EVD-3)
- [ ] `security-reviewer` đã chạy; finding HIGH/MEDIUM đã sửa
- [ ] Evidence EVD-cs-08a-1…3; PR template (Zone B+C, AI disclosure)
  > EVD-1…3 đã commit; EVD-3 §R2 = log thật vòng sửa 2 (mọi gate xanh). EVD-1/2 vẫn manual-check-needed
  > (người có desktop chụp/quay theo script trước merge — tiền lệ cs-18a/cs-06b-1); PR template chờ mở PR.
