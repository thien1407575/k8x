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
- [x] 7. Security fix round M1/M2/L1–L4: tests 699f4f0 [red] → fix 52b9fcb [green] (EVD-cs-04-3)
- [x] 8. Design-review fix round (design-review.md): khôi phục NGUYÊN VĂN assertion Q3(b) + test G1 (defa3b8 [red]) → chunking B17 không rơi nội dung (ad970cb [green]); Q1/Q2 ghi vào design.md; G2/L5 ghi vào DoD/Follow-ups; evidence cập nhật trong EVD-cs-04-3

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
- [x] Review-only (design-review G2 — không có test tự động, nghiệm thu bằng code review + evidence EVD-cs-04-3): B8 "log stream stopped" chuyển sang **stderr**; B20 diagnostic text trên stderr cho lỗi stdout không phải EPIPE; B21 log content không bao giờ vào tracing/audit; B22 backpressure tự nhiên (on_line đồng bộ, không buffer nội bộ); B23 connect-failure path ("connect failed: …", exit 3)
- [x] Evidence đủ, PR template (Zone B)

## Follow-ups

- **L5** (design-review, security — KHÔNG làm trong CS-04): timeout mở stream cho chế độ non-follow (`log_stream` có thể treo vô hạn nếu apiserver không phản hồi); cần change riêng.
- **Q1** (design-review — follow-up change riêng, Zone B `k8x-core`): thêm variant invalid-input chuyên biệt thay cho `K8xError::Config` khi tên đến từ argv + sửa wording "config error at" (đã ghi nhận trong design.md).

## Review notes (Claude)
- Fixed: `println!` in log callback panicked on closed stdout (`k8x logs pod | head`) → `emit_log_line` (writeln!, exit 0 on EPIPE). Verified exit 0.
- Ctrl+C: single-shot `select!` (listener created once) — OK; exit-0 on Ctrl+C still MANUAL CHECK NEEDED on Windows.
- Test edit `planned_commands_report_not_implemented` (logs→apply) is legitimate: `logs` is now implemented.
- Follow-up (security, Medium): `AsyncBufReadExt::lines()` buffers an entire line — a pod emitting a huge line without newline can exhaust memory. Add a max line length (e.g. 1 MiB, truncate + marker) in a later change; frozen interface unchanged. → DONE trong security fix round: `MAX_LINE_BYTES` + bounded lossy pump (52b9fcb) + chunking không rơi nội dung theo B17 (design-review Q3(b), ad970cb).

## Follow-ups from final security review (Claude security-reviewer, 2026-11-11 — verdict MERGE-OK)
- [ ] [MINOR] `status.reason` echoed unvalidated in 401/403 branch (`logs.rs` ~279) and CS-02 `k8x-kube/src/error.rs:16-19` — shared helper: accept only `^[A-Za-z]{1,64}$`, else `http {code}` (separate change, Zone B).
- [ ] [MINOR] Add a memory-bound test for `pump_lines` (multi-MiB line without `\n`) next time this file is touched.
- [ ] L5 open-stream timeout (non-follow) — still open (see above).
