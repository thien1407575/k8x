# CS-04 — Tasks

## Allowed files

- `crates/k8x-kube/Cargo.toml` (chỉ khi cần bật feature tokio — ghi lý do trong PR), `src/lib.rs`, `src/logs.rs` (mới)
- `crates/k8x-kube/tests/logs.rs` (mới)
- `crates/k8x-cli/src/commands.rs`
- `Cargo.lock`, `openspec/changes/cs-04-logs/**`

FORBIDDEN: Zone A, root `Cargo.toml` (không dep mới), sửa code CS-02/03 (trừ khi interface bug — escalate).

## Steps

- [x] 1. Commit tests + stub → fail đỏ (d09f005)
- [x] 2. Implement `log_params` (pure) → unit xanh (7ec3608)
- [x] 3. Implement `stream_logs` (log_stream + lines, error mapping actionable) (7ec3608)
- [x] 4. Wire CLI `logs` (flag parsing thủ công; `-f` dùng tokio::select! + ctrl_c) (5352ebe)
- [x] 5. `just check` · `just it logs` · `just guard` xanh (EVD-cs-04-2)
- [x] 6. Evidence EVD-cs-04-1/2 (evidence/)

## Verification

```
cargo nextest run -p k8x-kube -p k8x-cli --locked
just check && just guard
just kind-up && just it logs
```

## Definition of Done

- [x] Unit + integration pass, không sửa test
- [x] 4 tình huống lỗi trong design.md có message actionable đúng mẫu (unit tests trong logs.rs; 404 demo thật ở EVD-cs-04-1)
- [x] Không unwrap/expect trong src; log content không vào tracing/audit
- [x] CLI: exit codes đúng; `-f` dừng sạch bằng Ctrl+C (exit 0) — code path select!+ctrl_c như CS-03; trên Windows không gửi được Ctrl+C từ bash → "manual check needed" (EVD-cs-04-1)
- [x] Evidence đủ, PR template (Zone B)

## Review notes (Claude)
- Fixed: `println!` in log callback panicked on closed stdout (`k8x logs pod | head`) → `emit_log_line` (writeln!, exit 0 on EPIPE). Verified exit 0.
- Ctrl+C: single-shot `select!` (listener created once) — OK; exit-0 on Ctrl+C still MANUAL CHECK NEEDED on Windows.
- Test edit `planned_commands_report_not_implemented` (logs→apply) is legitimate: `logs` is now implemented.
- Follow-up (security, Medium): `AsyncBufReadExt::lines()` buffers an entire line — a pod emitting a huge line without newline can exhaust memory. Add a max line length (e.g. 1 MiB, truncate + marker) in a later change; frozen interface unchanged.
