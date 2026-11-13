# CS-06b-2a — Filter kubectl lát 2b-a: tập con namespace (UXR-12) + `-L` / `--show-labels`

## Why

CS-06b-1 đã cho filter bar nói ngôn ngữ kubectl (lọc cột, `--sort-by`, dán `kubectl get …`, Copy as kubectl). Hai việc hằng ngày còn thiếu đều nằm trên **đường watch** (args → subscription → store → bảng):

- **UXR-12** — xem pod của **vài** namespace cùng lúc (`web`, `api`, `jobs`), không chỉ "1 ns hoặc all" ([k9s#1679](https://github.com/derailed/k9s/issues/1679)). User có RBAC theo namespace **không list được toàn cluster**, nên `-A` + lọc local là không dùng được.
- **`-L app,tier` / `--show-labels`** — thói quen kubectl; cần label đi từ Rust lên UI (hiện `PodUpsert` cố ý **không** mang label).

## Split (quyết định planner — dòng CS-06b-2 quá lớn cho 1 lượt)

- **CS-06b-2a (change này) — B+C:** (1) grammar `-n a,b,c` → scope `namespaces` (≤ 6); (2) **N watch pods hiện có, mỗi namespace 1 watch**, gộp + dedupe ở UI (`lib/liveMulti.ts`), lỗi từng namespace **cô lập**, ngưỡng UXR-10 trên **tập gộp**; (3) `-L`/`--label-columns`/`--show-labels` (typed + paste), label **opt-in** trong envelope `PodUpsert` (Rust sanitize + cap + redact), cột label trong `PodsTable`; (4) Copy as kubectl / route cho subset.
- **CS-06b-2b (còn lại — `../cs-06b-2b-columns-views/proposal.md`) — Zone C thuần:** resize/ẩn cột (UXR-11), sort click header/giảm dần, autocomplete từ cache, shape "view có tên", nối route vào history/deep link (+ param route cho `-L`/`--show-labels`), picker namespace multi-select ở titlebar.

Lý do thứ tự: 2a gom **toàn bộ** phần Zone B + phần đụng đường watch của `App.tsx` vào một lần review bảo mật; 2b là UI thuần, làm song song/nối tiếp an toàn.

## What Changes

- **Rust (Zone B):** `k8x-kube::pod_table` — `PodLabels`, `pod_labels()` (sanitize/cap/redact), `PodUpsert.labels` (bỏ qua khi `None` → wire CS-06 không đổi), `PodTableSync::with_labels`, `watch_pod_table_with(…, include_labels, …)`; `k8x-kube::describe` — `is_sensitive_name` thành `pub(crate)`; `k8x-app` — `WatchPodsRequest.includeLabels` (`#[serde(default)]`), `resource_watch_pods` truyền cờ. **Không** command/event mới; per-cluster cap (8) **không đổi**.
- **UI (Zone C):** `parse.ts` (scope `namespaces`, `labelColumns`, `showLabels`, `needsLabels`), `kubectl.ts`, `route.ts`, `liveStore.ts` (label additive), `liveMulti.ts` (mới), `table/labels.ts` (mới), `PodsTable.tsx` (cột label), `api.ts` (`includeLabels` + mock), `App.tsx` (N watch, notice `ns-failures`, cột label).
- `bindings.ts` sinh lại bằng `just gen-types` (chỉ thêm `PodLabels`, `labels?`, `includeLabels`).
- Docs: `TASKS.md` (tách CS-06b-2a/-2b), `ui-shell.md` §24, `ipc-contract.md` §25.

## Impact

- Zone **B** (`crates/k8x-kube/src/{pod_table,describe}.rs`, `crates/k8x-app/src/{watch,commands}.rs`) + **C**. Zone A: **không** chạm.
- Superseded tests (planner, design.md §Superseded tests): 3 chỗ trong `parse.test.ts` / `parse.kubectl.test.ts` (`-L`/`--show-labels` hết là "unsupported"), 1 dòng `labels: None` trong `crates/k8x-kube/tests/pod_table.rs` (field additive).
- Implementer đề xuất: **Sonnet** (Claude `implementer`) cho phần Rust + `App.tsx` (Zone B + đường watch nhạy: serialize/unwatch/token); phần thuần (`parse`/`liveMulti`/`labels`/`PodsTable`/`kubectl`/`route`) model rẻ được. Design gate DECISIONS #28: cần `feature.md` + `ui-ux.md` + `design-review.md` APPROVED trước khi code. Chạy `security-reviewer` trước merge (Zone B).
