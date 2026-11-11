# CS-05 — Tasks

## Allowed files

- `crates/k8x-core/Cargo.toml` (+specta), `crates/k8x-core/tests/wire.rs` (mới)
- `crates/k8x-kube/Cargo.toml` (+specta), `src/kubeconfig/mod.rs` (**chỉ thêm derive** — Zone A), `src/resources.rs` (chỉ thêm derive + `validate_namespace` — security fix 2026-11-12), `tests/validate_names.rs` (mới, security fix)
- `crates/k8x-app/Cargo.toml` (+tokio sync+time, k8x-kube), `src/lib.rs`, `src/state.rs`, `src/ipc_error.rs`, `src/commands.rs` (mới)
- `ui/src/**` (api.ts, mock-data.ts, ContextPicker, PodsTable, App, tests)
- `ui/src/lib/bindings.ts` (regen bằng `just gen-types`, không sửa tay)
- `Cargo.lock`, `openspec/changes/cs-05-ipc-ui-pods/**`

FORBIDDEN: `tauri.conf.json`, `capabilities/**` (Zone A — không cần đổi), logic `kubeconfig/mod.rs` ngoài derive, deps mới.

## Steps

- [x] 1. Commit acceptance tests (wire.rs + 3 file test TS) + stub → fail đỏ
- [x] 2. Thêm derive `specta::Type` (2 file k8x-kube — Zone A: chạy `security-reviewer` trước khi mở PR)
- [x] 3. Implement k8x-app: ipc_error → state → commands → đăng ký vào specta_builder (collect_commands!)
- [x] 4. `just gen-types` → commit bindings.ts mới
- [x] 5. Implement ui/: api.ts (+mock mode) → mock-data → PodsTable → ContextPicker → App nối dây
- [x] 6. `just check` + `just ui-check` + `just guard` xanh
- [ ] 7. Manual E2E: `just kind-up` + `cargo tauri dev` (hoặc `cargo run -p k8x-app`) → quay EVD-cs-05-1/2 — **manual check needed** (sandbox không có GUI; script quay + precondition đã capture trong `evidence/EVD-cs-05-1.txt`/`EVD-cs-05-2.txt`)
- [x] 8. Evidence vào `openspec/changes/cs-05-ipc-ui-pods/evidence/`

## Verification

```
cargo nextest run -p k8x-core --locked        # wire tests
just gen-types && git diff --exit-code ui/src/lib/bindings.ts   # bindings không drift
just check && just ui-check && just guard
KUBECONFIG=.tmp/kubeconfig cargo run -p k8x-app   # manual: connect kind → pods table
```

## Definition of Done

- [ ] 5 commands hoạt động end-to-end trong app thật (video EVD-1 chứng minh) — **manual check needed** (xem `evidence/EVD-cs-05-1.txt`)
- [x] Wire types: 1 nguồn Rust, TS không khai báo type tay (trừ mock fixture import từ bindings)
- [x] Error state UI hiển thị hint actionable; không "Error occurred" chung chung
- [x] Mock mode chạy được bằng `pnpm dev` thuần (không cần Tauri) — nền cho Playwright/Storybook sau này
- [ ] `security-reviewer` đã chạy cho phần Zone A (derive) — ghi kết quả vào PR
- [ ] Evidence đủ 3 mục; PR template (Zone B+C, AI disclosure)
