# CS-02 — Tasks

## Allowed files

- `Cargo.toml` (root — thêm tokio/chrono workspace deps), `Cargo.lock`
- `justfile` (recipe `it`: thêm `K8X_E2E=1`)
- `crates/k8x-kube/Cargo.toml`, `crates/k8x-kube/src/lib.rs`
- `crates/k8x-kube/src/client.rs` · `resources.rs` · `error.rs` (mới)
- `crates/k8x-kube/tests/get_pods.rs` (mới)
- `crates/k8x-cli/Cargo.toml`, `crates/k8x-cli/src/main.rs`, `crates/k8x-cli/src/commands.rs`
- `openspec/changes/cs-02-connect-get-pods/**`

FORBIDDEN: `crates/k8x-kube/src/kubeconfig/**`, `src/auth/**` (Zone A — dùng, không sửa). Dependency ngoài design.md.

## Steps

- [x] 1. Commit acceptance tests TRƯỚC + stub → **fail đỏ** (commit `13b82ef`: 4+ tests RED đúng kế hoạch)
- [x] 2. Root Cargo.toml + justfile theo design.md; `cargo generate-lockfile`
- [x] 3. Implement `error.rs` → `client.rs` → `resources.rs` (pod_row pure trước, list sau)
- [x] 4. Wire CLI `get pods` (parse cờ thủ công: -n/-A/-l/--field-selector/--context/--limit/--json)
- [x] 5. `just check` xanh · `just kind-up && just it` xanh (**58/58, 3 E2E thật trên kind**) · `just guard` (xem Deviations #2)
- [x] 6. Evidence EVD-cs-02-1/2 vào `evidence/`

## Deviations (ghi nhận lúc implement)

1. **chrono → jiff:** k8s-openapi 0.29 dùng `jiff::Timestamp` (không phải chrono). `pod_row` nhận `k8s_openapi::jiff::Timestamp` qua re-export — **không thêm dep chrono** (đã gỡ khỏi workspace). Design.md đã annotate.
2. **Guard base:** `origin/main` chưa tồn tại (repo chưa push) → `just guard` full-history flag mọi manifest từ đầu repo. Chạy scoped `BASE_REF=<pre-cs-02> just guard`: finding duy nhất = manifest deps (kube/tokio/k8s-openapi) — **pre-approved** trong design.md + user directive. Khi mở PR: gắn label `integrity-ack`.
3. **justfile (Windows):** phát hiện bug path — bash strip backslash của `{{kubeconfig}}` → kind ghi kubeconfig sai chỗ. Fix: chuẩn hoá slash (`replace(..., "\\", "/")`) + quote. Thêm `.config/nextest.toml` (profile `integration` — nextest yêu cầu profile tồn tại).
4. **kind image pin v1.33.12:** Docker Desktop máy dev chạy **cgroup v1** → kindest/node v1.37 fail kubeadm init. v1.33 = sàn hỗ trợ kube 5.0 (đúng biên skew cần test). Đã ghi chú trong justfile.
5. **`ClusterConnection` không derive Debug** (manual impl, `finish_non_exhaustive`) — tránh kube::Client dump config vào log (DEV-WORKFLOW §4.2).

## Verification

```
cargo nextest run -p k8x-kube -p k8x-cli --locked
just check && just guard
just kind-up
just it get_pods
KUBECONFIG=.tmp/kubeconfig cargo run -q -p k8x-cli -- get pods -A
```

## Definition of Done

- [ ] Tests bước 1 pass, không sửa test (trừ khi spec sai — escalate)
- [ ] `just check` + `just it get_pods` + `just guard` exit 0
- [ ] Không unwrap/expect/panic trong src (trừ `#[cfg(test)]`); không log token/body
- [ ] CLI: error 403/unreachable in message actionable; `--json` ra đúng PodRow camelCase
- [ ] Evidence đủ 2 mục, PR đúng template (AI disclosure + Zone B + security checklist)
