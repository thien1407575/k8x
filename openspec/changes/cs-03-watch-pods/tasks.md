# CS-03 — Tasks

## Allowed files

- `Cargo.toml` (root), `Cargo.lock`
- `crates/k8x-kube/Cargo.toml`, `src/lib.rs`, `src/watch.rs` (mới)
- `crates/k8x-kube/tests/watch_pods.rs` (mới)
- `crates/k8x-cli/Cargo.toml`, `src/commands.rs`, `src/main.rs` (nếu cần signal handling)
- `openspec/changes/cs-03-watch-pods/**`

FORBIDDEN: Zone A (`kubeconfig/`, `auth/`), sửa test CS-02, deps ngoài design.md.

## Steps

- [ ] 1. Commit tests (unit mapping + integration) + stub → fail đỏ, dán output vào PR
- [ ] 2. Bật feature `runtime` cho kube + thêm tokio(sync)/futures theo design.md; `cargo generate-lockfile`
- [ ] 3. Implement `watch.rs` (map event, bounded channel, cancel-on-drop)
- [ ] 4. Wire CLI `--watch` (tokio::select! với ctrl_c; in line format đúng design)
- [ ] 5. `just check` · `just kind-up && just it watch_pods` · `just guard` xanh
- [ ] 6. Evidence EVD-cs-03-1/2

## Verification

```
cargo nextest run -p k8x-kube --locked
just check && just guard
just kind-up && just it watch_pods
```

## Definition of Done

- [ ] Tests pass không sửa test; init sync phát Applied cho tập hiện có
- [ ] Drop receiver → watch dừng sạch (không task leak — test assert)
- [ ] Không unwrap/expect trong src; không log body/token
- [ ] CLI Ctrl+C thoát 0; output đúng format `<KIND> <ns>/<name> rv=<rv>`
- [ ] Evidence đủ, PR template đầy đủ (Zone B)
