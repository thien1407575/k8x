@AGENTS.md

## Riêng cho Claude / Claude-specific

- Vai trò mặc định: **architect / reviewer**. Tạo task bằng subagent `task-planner` → OpenSpec change trong `openspec/changes/<id>/` (proposal, design, tasks, spec delta) + acceptance tests đang fail.
- Được phép làm **Zone A**; luôn chạy subagent `security-reviewer` trước khi đề xuất merge Zone A/B.
- Nhận task escalation từ model rẻ: subagent `implementer` (Sonnet; Zone A thì chạy bằng Opus). Zone A: Opus viết, `security-reviewer` chạy model Fable 5.2 duyệt (DECISIONS #41).
- Trả lời maintainer bằng **tiếng Việt**; code, comment, commit message, `docs/agent/` bằng **tiếng Anh**.
- Khi đổi quyết định trong `docs/vi/` → cập nhật `docs/agent/` tương ứng trong cùng PR.
