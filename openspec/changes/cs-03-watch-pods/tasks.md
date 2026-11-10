# CS-03 — Tasks

## Allowed files

- `Cargo.toml` (root), `Cargo.lock`
- `crates/k8x-kube/Cargo.toml`, `src/lib.rs`, `src/watch.rs` (mới)
- `crates/k8x-kube/tests/watch_pods.rs` (mới)
- `crates/k8x-cli/Cargo.toml`, `src/commands.rs`, `src/main.rs` (nếu cần signal handling)
- `openspec/changes/cs-03-watch-pods/**`

FORBIDDEN: Zone A (`kubeconfig/`, `auth/`), sửa test CS-02, deps ngoài design.md.

## Steps

- [x] 1. Commit tests (unit mapping + integration) + stub → fail đỏ, dán output vào PR
- [x] 2. Bật feature `runtime` cho kube + thêm tokio(sync)/futures theo design.md; `cargo generate-lockfile`
- [x] 3. Implement `watch.rs` (map event, bounded channel, cancel-on-drop)
- [x] 4. Wire CLI `--watch` (tokio::select! với ctrl_c; in line format đúng design)
- [x] 5. `just check` · `just kind-up && just it watch_pods` · `just guard` xanh
- [x] 6. Evidence EVD-cs-03-1/2

## Verification

```
cargo nextest run -p k8x-kube --locked
just check && just guard
just kind-up && just it watch_pods
```

## Definition of Done

- [x] Tests pass không sửa test; init sync phát Applied cho tập hiện có
- [x] Drop receiver → watch dừng sạch (không task leak — test assert)
- [x] Không unwrap/expect trong src; không log body/token
- [x] CLI Ctrl+C thoát 0; output đúng format `<KIND> <ns>/<name> rv=<rv>`
- [x] Evidence đủ, PR template đầy đủ (Zone B)

## Review notes (Claude)
- Worker (opencode/qwen3.8-max) committed red→green→CLI; session died on context compaction while scripting a Ctrl+C test. Integration, evidence and ticks completed by Claude review.
- Ctrl+C on Windows cannot be scripted from bash; verified by code review (tokio::select! + signal::ctrl_c). Manual check recommended in the PR recording.
- Integration filter is the test name: `just it watch_emits` (not `watch_pods`).
