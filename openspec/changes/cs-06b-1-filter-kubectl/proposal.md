# CS-06b-1 — Filter kubectl lát 2a: lọc cột, `--sort-by`, `-o wide`, dán `kubectl get …`, "Copy as kubectl", route codec

## Why

UXR-29 (P0) yêu cầu filter bar "nói được ngôn ngữ kubectl" và **hai chiều** với kubectl. CS-06 mới làm lát 1 (text/regex/`!`, `-l`, `--field-selector`, `-n`, `-A`). Việc hằng ngày còn thiếu: lọc theo cột (`restarts>3`, `status:CrashLoopBackOff`, `age<10m`, `ready!=n/n` — thứ kubectl phải ghép `grep`/`jq`), sắp xếp, **dán nguyên lệnh `kubectl get …`** từ runbook/chat, và "Copy as kubectl" để mang filter ra terminal.

## Split (quyết định planner)

Toàn bộ CS-06b (TASKS.md) quá lớn cho 1 lượt worker ~3h và một phần cần Zone B (label lên UI, nhiều namespace) → tách:

- **CS-06b-1 (change này) — Zone C thuần, không IPC mới, không dep mới:** grammar v2 của filter bar: lọc cột (local), `--sort-by` (whitelist JSONPath → sort local), `-o wide` (chấp nhận, no-op), giới hạn độ dài/số token, **paste mode** `kubectl|kubecolor|oc|k get pods …` (chỉ parse text — không bao giờ thực thi), "Copy as kubectl" (builder thuần + quote POSIX + clipboard web), **codec route** `?ns=&l=&fs=&sort=&o=&q=` (thuần, chưa nối router).
- **CS-06b-2 (còn lại, spec just-in-time):** resize/ẩn cột (UXR-11), chọn tập con namespace (UXR-12 — cần ruling backend: N subscription vs `-A`+lọc local, đụng cap 8/cluster và ngưỡng UXR-10), `-L`/`--show-labels` (cần field label **additive** trong envelope `PodUpsert` — Zone B, có cap), autocomplete từ cache, shape "view có tên" (persist CS-07), nối route vào history/deep link, sort bằng click header/giảm dần.

## What Changes

- `ui/src/lib/filter/`: module mới `columns.ts` (lọc cột), `sort.ts` (whitelist + sort), `kubectl.ts` (Copy as kubectl + `shellQuote`), `route.ts` (codec); `parse.ts` thêm grammar v2 (field AST **tuỳ chọn**, vắng mặt khi mặc định — giữ nguyên shape CS-06); `apply.ts` nối nhánh `column`.
- `ui/src/lib/clipboard.ts` (mới): `copyText` bọc `navigator.clipboard.writeText` — không plugin Tauri, không capability.
- `ui/src/components/FilterBar.tsx`: notice `filter-ignored` (cờ bị bỏ khi dán — chỉ tên), nút `copy-kubectl` + `copy-kubectl-status`.
- `ui/src/App.tsx`: `sortRows(applyLocalFilter(...), ast.sort)`; truyền `kubectlTarget` (pin của activity live).
- Docs: `TASKS.md` (tách CS-06b-1/-2), `ui-shell.md` §15 (cập nhật CS-06b-1: grammar v2, route `o`/`q`, `ns=*`).

## Impact

- Zone **C** (`ui/src/**`, docs). **Không** Zone A/B: không command/event mới, không đổi `bindings.ts`, không `ui/package.json`, không capability (clipboard web API, user gesture).
- Superseded test (planner): `ui/src/lib/filter/parse.test.ts` — 1 phần tử trong danh sách "unsupported flags": `--sort-by=.metadata.name` → `--watch` (design.md §Superseded tests). Mọi assertion khác giữ nguyên.
- Implementer đề xuất: **model rẻ (OpenCode)** — logic thuần đã có test chi tiết; Claude review. Design gate (DECISIONS #28): cần `feature.md` + `ui-ux.md` + `design-review.md` APPROVED trước khi code.
