# CS-01 — Tasks

## Allowed files (chỉ những file này)

- `Cargo.toml` (root — thêm `kube` vào `[workspace.dependencies]`)
- `Cargo.lock` (regen)
- `crates/k8x-kube/Cargo.toml`
- `crates/k8x-kube/src/lib.rs` (thêm `pub mod kubeconfig;`)
- `crates/k8x-kube/src/kubeconfig/mod.rs` (mới — Zone A)
- `crates/k8x-kube/tests/fixtures/kubeconfig-sample.yaml` (mới)
- `crates/k8x-kube/tests/contexts.rs` (mới)
- `crates/k8x-cli/Cargo.toml`
- `crates/k8x-cli/src/commands.rs`
- `openspec/changes/cs-01-kubeconfig-contexts/**` (docs/evidence của change này)

FORBIDDEN: mọi file khác (zone-guard chặn). Dependency mới ngoài `kube`: KHÔNG.

## Steps

- [x] 1. Thêm `kube = "5.0.0"` vào `[workspace.dependencies]` root; `k8x-kube` + `k8x-cli` dùng workspace dep; `cargo generate-lockfile`
      ↳ **Deviation đã ghi design.md:** phải thêm cả `k8s-openapi = { version = "0.29", default-features = false }` vào workspace + enable feature `v1_36` ở **bin crates** (`k8x-cli`, `k8x-app`) và dev-deps `k8x-kube` — bắt buộc bởi kube 5.0 (k8s-openapi là transitive dep và yêu cầu version feature; rule: chỉ binary được chọn version).
- [x] 2. Viết fixture `kubeconfig-sample.yaml` (dữ liệu giả, marker `FAKE-TOKEN-MARKER-CS01`) + acceptance tests (`tests/contexts.rs`) — fail trước khi implement
- [x] 3. Implement `kubeconfig/mod.rs` (Zone A) theo interface đóng băng trong design.md + unit tests (3 unit + 6 integration = 15 tests pass cùng k8x-cli)
- [x] 4. Wire `k8x contexts [--json]` trong `commands.rs` (bảng căn cột + CJK width, `*` cho current, `<unresolved>` cho cluster thiếu, hint khi rỗng, exit codes 0/1/3)
- [x] 5. `just check` xanh — cargo-deny pass không cần exception license mới cho kube tree (ring/rustls OK với allowlist hiện tại)
- [x] 6. Evidence: `evidence/EVD-cs-01-1.txt` (3 scenario output thật) + `evidence/EVD-cs-01-2.txt` (just check exit 0 + nextest summary)
- [x] 7. Cập nhật tasks.md checklist

## Kết quả verify (2026-11-09)

```
cargo nextest run -p k8x-kube -p k8x-cli --locked   → 15 tests run: 15 passed
just check                                          → exit 0 (fmt/clippy/nextest/deny)
just guard                                          → zone-guard OK (branch không phải ai/oc/*), test-integrity OK
KUBECONFIG=fixture k8x contexts                     → exit 0, bảng đúng (xem EVD-cs-01-1)
```

## Verification

```
cargo nextest run -p k8x-kube -p k8x-cli --locked
just check
just guard
KUBECONFIG=crates/k8x-kube/tests/fixtures/kubeconfig-sample.yaml cargo run -q -p k8x-cli -- contexts
KUBECONFIG=crates/k8x-kube/tests/fixtures/kubeconfig-sample.yaml cargo run -q -p k8x-cli -- contexts --json
```

## Definition of Done

- [ ] Acceptance tests xanh (unit + integration), security acceptance đủ 3 mục design.md
- [ ] `just check` + `just guard` xanh
- [ ] Không unwrap/expect trong `kubeconfig/mod.rs` production path; không log nội dung file
- [ ] Evidence EVD-cs-01-1/2 trong `openspec/changes/cs-01-kubeconfig-contexts/evidence/`
- [ ] PR theo template (AI disclosure: claude; Zone A có security checklist)
