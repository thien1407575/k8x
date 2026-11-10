# docs/ — Hai nhóm tài liệu / Two document groups

| Folder | Dành cho / Audience | Ngôn ngữ / Language | Nội dung / Content |
|---|---|---|---|
| [`vi/`](./vi/) | Người — maintainer, người đọc quyết định | Tiếng Việt | **Quyết định đã chốt (DECISIONS)**, kế hoạch (PLAN), **task breakdown (TASKS)**, kiến trúc (ARCHITECTURE), nguyên tắc (PRINCIPLES), quy trình dev (DEV-WORKFLOW), nghiên cứu (research/), design drafts (design/ — có demo HTML) |
| [`agent/`](./agent/) | AI agent — OpenCode, Claude Code, Codex... | English | Chỉ dẫn vận hành enforce được: rules, workflow, conventions, security, evidence, task template |

## Quy tắc đồng bộ / Sync rules

1. **`vi/` là nguồn sự thật** (ratified). `agent/` là bản dẫn xuất — nếu mâu thuẫn, làm theo `vi/` và báo maintainer sửa `agent/`.
2. PR thay đổi quyết định trong `vi/` **phải cập nhật `agent/` trong cùng PR** (CI review checklist).
3. Tài liệu `agent/` viết ngắn, imperative, không giải thích dài — rationale nằm ở `vi/`.

`vi/` is the source of truth; `agent/` is derived from it. Keep them in sync in the same PR.
