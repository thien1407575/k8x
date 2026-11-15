# cs-za-guard-2 — Vá guard Zone A vòng 2 theo review Fable 5.2 của cs-za-guard

## Why

Fable 5.2 review `cs-za-guard` (bản ghi: `openspec/changes/cs-za-guard/security-review-fable.md`) **APPROVE**, nhưng
tìm thêm các đường vòng qua guard có từ trước:

- **M1:** path bị git C-quote (`"`, `\`, TAB, ký tự điều khiển) không được zone-guard phân loại; test-integrity không
  parse được header `+++` của chúng ⇒ bỏ qua kiểm tra dòng thêm.
- **M2:** symlink/gitlink đặt tên như thư mục Zone A (`.cargo` → thư mục Zone C) không bị coi là Zone A.
- **M3:** kiểm tra dòng thêm của test-integrity bị né bằng dấu cách trong tên file (git thêm TAB cuối header),
  `.gitattributes` `-diff` / textconv, hoặc byte NUL (file thành "binary"); `diff.noprefix=true` cục bộ cũng làm hỏng
  việc parse.
- **L1:** pin token bỏ sót `cargo tauri -v build`, `cargo +stable install`, `tauri-cli@x`, `--config` trên dòng install.
- **L2:** pin N3 không giải mã escape TOML trong key/header của `Cargo.toml` app.
- **L3:** pin `generate_context!` né được từ Zone B (`generate_context !`, alias, `config_mut`).
- **Info:** `.justfile`, justfile lồng nhau, `.gitattributes` ở mọi cấp nên là Zone A; harness test chưa xoá
  `GIT_CONFIG_COUNT`/`GIT_CONFIG_PARAMETERS`/`GIT_EXTERNAL_DIFF`/`GIT_TEMPLATE_DIR`.

## What Changes

- **zone-guard.sh:** đọc `git diff --raw -z` (path thô, kèm mode); symlink (120000) / gitlink (160000) luôn là Zone A;
  so khớp cả `"$f/"` (tên trùng thư mục Zone A); lỗi git ⇒ fail (không còn "0 file thay đổi" khi base-ref sai).
- **test-integrity.sh:** mọi `git diff` dùng `-z` hoặc `--text --no-ext-diff --no-textconv --src-prefix=a/
  --dst-prefix=b/`; bỏ TAB cuối header; header không parse được ⇒ finding (fail closed); chỉ coi là header trong khối
  header của diff; lỗi git ⇒ fail.
- **Zone A + CODEOWNERS:** `.justfile`, `*/justfile`, `*/.justfile`, `.gitattributes`, `*/.gitattributes`,
  `.gitmodules`.
- **Pin mới (packaging.rs):** allowlist chính xác các dòng nhắc tới Tauri / `cargo … install` / binstall theo từng
  file; key/header `Cargo.toml` app phải "bare", không có key ở root; `generate_context` xuất hiện đúng 1 lần dạng
  `tauri::generate_context!()`, cấm `config_mut` / `tauri_build_context` / `set_config`; `.cargo` ở root (nếu có) là
  thư mục thật.
- **Harness:** xoá mọi biến `GIT_*` kế thừa.
- `docs/agent/03-security.md` cập nhật tương ứng. Không dependency mới, không đổi API, không đổi UI.

## Không làm (follow-up ghi nhận)

- Chạy script/zones.toml của base-ref trong `guard.yml` (CODEOWNERS là kiểm soát thật).
- Case folding Unicode / tên 8.3 (lý thuyết).
- `build.rs` của crate Zone B khác có thể ghi đè input Tauri.
- Làm rối ở mức shell (`ta''uri`, biến) — ngoài tầm pin văn bản; justfile/workflow là Zone A.
