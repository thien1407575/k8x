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

- [ ] 1. Commit acceptance tests TRƯỚC (unit resources + integration get_pods + error mapping) + stub `todo!()`-free (trả `Err(unimplemented)` KHÔNG dùng macro panic — dùng `Err(K8xError::...)` tạm để compile); chạy `cargo nextest run -p k8x-kube` → **fail đỏ** (dán output vào PR)
- [ ] 2. Root Cargo.toml + justfile theo design.md; `cargo generate-lockfile`
- [ ] 3. Implement `error.rs` → `client.rs` → `resources.rs` (pod_row pure trước, list sau)
- [ ] 4. Wire CLI `get pods` (dispatch `get` + subcommand `pods`; flag parse thủ công, chưa clap)
- [ ] 5. `just check` xanh · `just kind-up && just it get_pods` xanh · `just guard` xanh
- [ ] 6. Evidence EVD-cs-02-1/2 vào `openspec/changes/cs-02-connect-get-pods/evidence/`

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
