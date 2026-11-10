## Tóm tắt
<!-- Thay đổi gì, vì sao. Link OpenSpec change: openspec/changes/<id>/ -->

## AI disclosure
- Tool: <!-- OpenCode / Claude Code / Aider / không dùng AI -->
- Model: <!-- vd openrouter/<model>, claude-opus, claude-sonnet -->
- OpenSpec change: <!-- id -->
- Escalation: <!-- không / từ model rẻ lên Sonnet sau N lần fail -->

## Zone
- [ ] A (auth, kubeconfig, policy/approval, redaction, store/audit, MCP HTTP, Tauri capabilities, CI, cấu hình agent)
- [ ] B (domain crate khác)
- [ ] C (UI, CLI output, docs, test, xtask)
<!-- Implementer là model giá rẻ (branch ai/oc/*) thì KHÔNG được tick A. -->

## Checklist
- [ ] `just check` xanh (dán output rút gọn bên dưới)
- [ ] `just guard` không có finding (hoặc đã giải thích + cần label `integrity-ack`)
- [ ] Không thêm dependency (hoặc đã giải thích lý do + người duyệt)
- [ ] Không `unwrap`/`expect`/`unsafe` mới ở production path
- [ ] Không log body/header auth/token/Secret
- [ ] Dữ liệu từ cluster/MCP/LLM/IPC được coi là untrusted (validate, giới hạn kích thước, escape khi render)
- [ ] Zone A/B: có mini threat model trong `design.md` + security acceptance test
- [ ] Đã chạy subagent `security-reviewer` (Zone A/B)

## Evidence (PRINCIPLES §C)
<!-- Ảnh/video đính kèm trực tiếp PR (không commit binary). ID khớp Evidence plan trong openspec/changes/<id>/.
     UI bugfix: before–after. Feature AI: video full vòng đời prompt→plan→approval→execute→verify.
     Không áp dụng: gắn label `evidence:n/a` + lý do. -->
- EVD-<change-id>-1:

## Kết quả kiểm tra
```
<!-- output just check / just guard -->
```
