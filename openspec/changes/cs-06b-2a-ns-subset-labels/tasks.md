# CS-06b-2a — Tasks

> Gate (DECISIONS #28): trước khi code phải có `feature.md` + `ui-ux.md` (chạm `ui/`) và `design-review.md` `VERDICT: APPROVED` khớp SHA. Planner KHÔNG viết các file đó; `ai/oc/*` KHÔNG được tạo/sửa `design-review.md`.
> Branch: `ai/oc/cs-06b-2-filter-slice2b` (do dispatcher đặt; base `25be880` = `ai/cc/p1-integration`).

## Allowed files (exact) — Zone per file

Rust (**Zone B**):
- `crates/k8x-kube/src/pod_table.rs` — thân `pod_labels`, `PodTableSync::with_labels`, `watch_pod_table_with` (và cho `watch_pod_table` gọi `…_with(…, false, …)`); **giữ** mọi hằng số/kiểu/chữ ký đã khai báo ở `[red]`, không đổi hành vi đường mặc định.
- `crates/k8x-kube/src/describe.rs` — **chỉ** `fn is_sensitive_name` → `pub(crate) fn` (không đổi thân).
- `crates/k8x-app/src/commands.rs` — **chỉ** `resource_watch_pods`: lấy `let include_labels = request.include_labels;` rồi feed gọi `pod_table::watch_pod_table_with(&feed_conn, &feed_req, opts, include_labels, tx)`.
- `crates/k8x-app/src/watch.rs` — không cần sửa thêm (field `include_labels` đã thêm ở `[red]`); chỉ doc nếu cần.

UI (**Zone C**):
- `ui/src/lib/filter/parse.ts` — grammar §Grammar (subset `-n a,b`, `-L`/`--label-columns`, `--show-labels`, paste mode honours them, chips, `needsLabels`); giữ kiểu/hằng số/chữ ký; field mới **vắng mặt** khi mặc định; mọi AST CS-06/06b-1 giữ nguyên.
- `ui/src/lib/filter/kubectl.ts` — subset → `ok:false`; `-L`, `--show-labels`.
- `ui/src/lib/filter/route.ts` — chỉ doc nếu cần (encode subset đã có ở `[red]`).
- `ui/src/lib/liveStore.ts` — **chỉ** `entryFrom` copy `labels` khi có (key vắng mặt khi không).
- `ui/src/lib/liveMulti.ts` — thân stub.
- `ui/src/lib/table/labels.ts` — thân stub.
- `ui/src/lib/api.ts` — `watchPods`: request `includeLabels: args.includeLabels === true`; mock labels (§UI adapter).
- `ui/src/components/PodsTable.tsx` — render `labels` (§Label columns); giữ mọi cột/test id/hành vi cũ.
- `ui/src/App.tsx` — §App wiring 1–9 (buildArgs list, serverKey, N-watch `startWatch`, multi reducer + `multiView`, `liveRef`, scope label, `Namespace` column, `ns-failures`, `PodsTable labels`).
- `openspec/changes/cs-06b-2a-ns-subset-labels/**` trừ `design.md`, `proposal.md`, `specs/**` và các mục Allowed/READ-ONLY/FORBIDDEN của file này (evidence, tick Steps/DoD).

Generated (không sửa tay): `ui/src/lib/bindings.ts` — đã sinh ở `[red]`; implementer chỉ chạy `just gen-types` và commit nếu có diff thật (không commit nhiễu CRLF).

Planner / design-gate scope (không phải implementer): `docs/vi/TASKS.md`, `docs/vi/design/ui-shell.md`, `docs/vi/design/ipc-contract.md`, `feature.md` + `ui-ux.md` (designer), `design-review.md` (Claude).

READ-ONLY (acceptance tests — không sửa, không skip; test-integrity chặn):
- mới: `crates/k8x-kube/tests/pod_labels.rs`, `crates/k8x-kube/tests/pod_table_labels_watch.rs`, `crates/k8x-core/tests/wire_watch_labels.rs`, `ui/src/lib/filter/parse.subset.test.ts`, `ui/src/lib/filter/kubectl.subset.test.ts`, `ui/src/lib/liveMulti.test.ts`, `ui/src/lib/liveStore.labels.test.ts`, `ui/src/lib/table/labels.test.ts`, `ui/src/lib/api.watch.labels.test.ts`, `ui/src/components/PodsTable.labels.test.tsx`, `ui/src/App.subset.test.tsx`
- cũ: mọi `crates/**/tests/**`, mọi `ui/src/**/*.test.ts(x)` (kể cả 4 chỗ planner đã supersede — design.md §Superseded tests), `ui/src/lib/mock-data.ts`

FORBIDDEN: **Zone A** (`crates/k8x-kube/src/{auth,kubeconfig}/**`, `crates/k8x-kube/src/client.rs`, `*redact*` — kể cả `crates/k8x-core/src/redact.rs` (chỉ được *dùng*), `crates/k8x-app/capabilities/**`, `crates/k8x-app/tauri.conf.json`, `docs/agent/**`, `zones.toml`, `AGENTS.md`, `CLAUDE.md`, `opencode.json`, `.github/**`, `scripts/ci/**`); `crates/k8x-app/src/state.rs` (cap per-cluster **giữ 8** — Open question 1); `PodWatchOptions`, `ListRequest`, `PodRow` (không thêm field); `crates/k8x-kube/src/watch.rs`, `resources.rs`, `sanitize.rs`; mọi command/event mới; `Cargo.toml`/`Cargo.lock`/`ui/package.json`/`ui/pnpm-lock.yaml` (không dependency mới); `ui/src/lib/filter/{columns,sort,regex,apply}.ts`; `ui/src/components/FilterBar.tsx`; `ui/src/lib/shell/**`; `tracing`/`console.*` của label hay namespace list; `dangerouslySetInnerHTML`; `unwrap`/`expect`/`panic!`/`todo!`/`unsafe` ở code production.

## Steps (mỗi layer xanh riêng trước khi sang layer sau)

- [x] 0. Planner: acceptance tests + stub (đỏ) + docs — commit `[red]` (SHA trong báo cáo planner). `BASE_REF=25be880 just guard` phải `zoneA=0`.
- [x] 1. Design gate: `feature.md` + `ui-ux.md` → Claude `design-review.md` APPROVED
- [x] 2. Rust `pod_labels` + `with_labels` + `watch_pod_table_with` + `describe::is_sensitive_name` `pub(crate)` → `cargo nextest run -p k8x-kube --test pod_labels --test pod_table` (9/9 + cũ)
- [x] 3. `commands.rs` truyền `include_labels` → `cargo nextest run -p k8x-core --test wire_watch_labels --test wire_watch`; `just gen-types && git diff --exit-code ui/src/lib/bindings.ts` (không drift)
- [x] 4. `just kind-up && just it pod_table_labels_watch` (EVD-2) — cluster `k8x-test` đã có sẵn; kubeconfig tái tạo bằng `kind get kubeconfig --name k8x-test > .tmp/kubeconfig` (không `kind create` lại); 1/1 PASS
- [x] 5. `parse.ts` → `pnpm -C ui exec vitest run src/lib/filter` (`parse.subset` 13/13 + mọi test filter cũ)
- [x] 6. `kubectl.ts` (+ `route.ts` nếu cần) → `pnpm -C ui exec vitest run src/lib/filter/kubectl.subset.test.ts` (4/4)
- [x] 7. `liveStore.ts` + `liveMulti.ts` → `pnpm -C ui exec vitest run src/lib/liveStore src/lib/liveMulti` (2/2 + 13/13 + cũ)
- [x] 8. `table/labels.ts` + `PodsTable.tsx` → `pnpm -C ui exec vitest run src/lib/table/labels.test.ts src/components/PodsTable` (4/4 + 4/4 + cũ)
- [x] 9. `api.ts` → `pnpm -C ui exec vitest run src/lib/api.watch` (2/2 + cũ)
- [x] 10. `App.tsx` → `pnpm -C ui exec vitest run src/App` (`App.subset` 9/9 + mọi App test cũ xanh **không sửa**)
- [x] 11. `just check` · `just ui-check` · `BASE_REF=25be880 just guard`
- [x] 12. Evidence EVD-cs-06b-2a-1…3 vào `evidence/` (EVD-1 = `deferred (pre-demo)` theo DECISIONS #32)
- [ ] 13. Claude review + **`security-reviewer`** (Zone B) — kết quả trong PR

## Verification

```
just check                       # gen-types + fmt + clippy -D warnings + nextest + cargo-deny
just ui-check                    # tsc + eslint + vitest
BASE_REF=25be880 just guard      # zone-guard (zoneA=0) + test-integrity
just kind-up && just it pod_table_labels_watch
pnpm -C ui dev                   # mock mode: -n a,b (mock ignores scope; dedupe by uid), -L app, --show-labels
```

## Trạng thái test lúc commit `[red]` (đo thật)

| Suite / file | Test | Với stub |
|---|---|---|
| `crates/k8x-kube/tests/pod_labels.rs` | 9 | **đỏ 7**; xanh 2 guard (`no_labels_is_the_empty_default`, `default_sync_never_carries_labels_and_omits_the_field`) |
| `crates/k8x-core/tests/wire_watch_labels.rs` | 2 | xanh 2 (field `includeLabels` đã thêm ở `[red]` — guard tương thích ngược) |
| `crates/k8x-kube/tests/pod_table_labels_watch.rs` | 1 | xanh-skip khi không có `K8X_E2E`; **chưa chạy trên kind** (không có cluster lúc plan) — dự kiến **đỏ** trên kind với stub (`just it pod_table_labels_watch`) |
| Rust cũ | 474 | xanh (1 literal supersede `labels: None`) |
| `ui/src/lib/filter/parse.subset.test.ts` | 13 | **đỏ 13** |
| `ui/src/lib/filter/kubectl.subset.test.ts` | 4 | **đỏ 3**; xanh 1 guard (deep link subset sai bị từ chối — parse cũ đã từ chối `,`) |
| `ui/src/lib/liveMulti.test.ts` | 13 | **đỏ 11**; xanh 2 (hằng số; batch lạ trả đúng reference) |
| `ui/src/lib/liveStore.labels.test.ts` | 2 | **đỏ 1**; xanh 1 guard (không label ⇒ shape CS-06) |
| `ui/src/lib/table/labels.test.ts` | 4 | **đỏ 3**; xanh 1 (hằng số) |
| `ui/src/lib/api.watch.labels.test.ts` | 2 | **đỏ 2** |
| `ui/src/components/PodsTable.labels.test.tsx` | 4 | **đỏ 3**; xanh 1 guard (không `labels` ⇒ cột frozen) |
| `ui/src/App.subset.test.tsx` | 9 | **đỏ 9** |
| UI cũ (gồm 3 test supersede) | 1001 | xanh, phải giữ xanh |

Tổng: **Rust 486 (7 đỏ, 479 xanh)** · **UI 1052 (45 đỏ, 1007 xanh)**. Sau implement: tất cả xanh (E2E trên kind).

## Constraints

- Rust: không `unwrap`/`expect`/`panic!`/`unsafe` ở production; không log label; caps đúng §Label policy; đường mặc định byte-identical (test `SECRET-LABEL-MARKER` cũ + `default_sync_never_carries_labels_and_omits_the_field`).
- UI: không I/O mới ngoài `watchPods`; serialize mở/đóng watch trên `watchChain` hiện có; **đóng mọi watch cũ trước khi mở watch mới**; token bị vượt ⇒ đóng mọi watch đã mở trong lượt đó; render text-only; màu qua token (eslint C1).
- Bounds: subset ≤ 6; `-L` ≤ 10 key; merged ≤ 2000 (trừ "Load anyway") và ≤ 50 000.

## Definition of Done

- [x] Toàn bộ acceptance test xanh **không sửa test**; test cũ vẫn xanh (UI 1052/1052; Rust toàn bộ 486/486; `just it pod_table_labels_watch` xanh trên kind)
- [x] `just check` + `just ui-check` + `BASE_REF=25be880 just guard` xanh (zoneA = 0, test-integrity OK, 0 manifest đổi)
- [x] Không dependency mới; không chạm file ngoài danh sách; `bindings.ts` chỉ đổi qua `just gen-types` (không drift)
- [x] Evidence EVD-cs-06b-2a-2/3 (log thật); EVD-1 `deferred (pre-demo)`
- [ ] Review Claude + `security-reviewer` (Zone B) — kết quả trong PR; PR template (AI disclosure)
