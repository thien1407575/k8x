# CS-04 — Tasks

## Allowed files

- `crates/k8x-kube/Cargo.toml` (chỉ khi cần bật feature tokio — ghi lý do trong PR), `src/lib.rs`, `src/logs.rs` (mới)
- `crates/k8x-kube/tests/logs.rs` (mới)
- `crates/k8x-cli/src/commands.rs`
- `Cargo.lock`, `openspec/changes/cs-04-logs/**`

FORBIDDEN: Zone A, root `Cargo.toml` (không dep mới), sửa code CS-02/03 (trừ khi interface bug — escalate).

## Steps

- [ ] 1. Commit tests + stub → fail đỏ
- [ ] 2. Implement `log_params` (pure) → unit xanh
- [ ] 3. Implement `stream_logs` (log_stream + lines, error mapping actionable)
- [ ] 4. Wire CLI `logs` (flag parsing thủ công; `-f` dùng tokio::select! + ctrl_c)
- [ ] 5. `just check` · `just it logs` · `just guard` xanh
- [ ] 6. Evidence EVD-cs-04-1/2

## Verification

```
cargo nextest run -p k8x-kube -p k8x-cli --locked
just check && just guard
just kind-up && just it logs
```

## Definition of Done

- [ ] Unit + integration pass, không sửa test
- [ ] 4 tình huống lỗi trong design.md có message actionable đúng mẫu
- [ ] Không unwrap/expect trong src; log content không vào tracing/audit
- [ ] CLI: exit codes đúng; `-f` dừng sạch bằng Ctrl+C (exit 0)
- [ ] Evidence đủ, PR template (Zone B)
