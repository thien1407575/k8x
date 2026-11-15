# cs-za-guard — Vá guard Zone A theo review Fable 5.2 của cs-za-hardening

## Why

Fable 5.2 review `cs-za-hardening` (bản ghi: `openspec/changes/cs-za-hardening/security-review-fable.md`) **APPROVE**,
không Critical/High, nhưng chỉ ra 5 lỗ hổng mới ở chính lớp bảo vệ Zone A (N0–N4) và vài mục Info:

- **N0 (Medium, có từ trước):** `scripts/ci/zone-guard.sh` dùng `git diff --name-only` có phát hiện rename ⇒ chỉ thấy
  path đích. `git mv` một file Zone A sang path Zone C trên branch `ai/oc/*` qua guard với zoneA=0. So khớp phân biệt
  hoa/thường ⇒ `.CARGO/` hay `TAURI.WINDOWS.CONF.JSON` (Windows/macOS không phân biệt hoa/thường) bị xếp Zone C.
  `test-integrity.sh` cùng lỗi: đổi tên file test đi chỗ khác không bị coi là "xoá test".
- **N1 (Low):** `crates/k8x-app/Info.plist`, `permissions/*`, `.taurignore` là input của Tauri nhưng đang là Zone C.
- **N2 (Low):** `justfile` (chạy `cargo tauri build`) là Zone C; các pin của justfile so chuỗi (`-c../x`,
  `TAURI_APP_PATH`, hai dấu cách, `cargo install --git` trong recipe đều lọt).
- **N3 (Low):** `"build" = …` / `package.build = …` trong `Cargo.toml` của app né được pin `build =`.
- **N4 (Low):** chính các pin nằm trong `crates/k8x-core/tests/packaging.rs` — Zone B, model rẻ sửa được.
- **Info:** `%LOCALAPPDATA%` trong `k8x-kube` overlay (`overlay.rs` ~dòng 260) nhận cả UNC; chưa pin
  `generate_context!()` không tham số; wording 03-security "local drive" → "drive-letter path"; nit `jsonc.rs`.

## What Changes

- **Guard scripts (Zone A — Claude Opus):** `zone-guard.sh` và `test-integrity.sh` dùng `--no-renames` (rename = xoá +
  thêm, cả path nguồn lẫn đích đều được phân loại) và so khớp path **không phân biệt hoa/thường** (chỉ phần path;
  regex dòng code của test-integrity giữ nguyên).
- **Zone A + CODEOWNERS:** thêm `crates/k8x-app/Info.plist`, `crates/k8x-app/permissions/*`,
  `crates/k8x-app/.taurignore`, `justfile`, `crates/k8x-core/tests/packaging.rs`,
  `crates/k8x-core/tests/guard_scripts.rs`.
- **Pin mới (packaging.rs):** tập entry top-level của `crates/k8x-app` đóng băng; không có `.cargo` biến thể hoa/thường;
  dòng tauri cấm mọi token bắt đầu `-c`/`--config` và các env `TAURI_APP_PATH`/`TAURI_FRONTEND_PATH`/
  `TAURI_CLI_CONFIG_DEPTH`; phát hiện `tauri build` theo token (không phụ thuộc khoảng trắng); `cargo install` trong
  justfile phải `--locked`, chỉ từ crates.io; `Cargo.toml` của app không có `package.build` ở mọi cách viết;
  `generate_context!()` không tham số.
- **Test guard (guard_scripts.rs, mới):** chạy script thật trên repo git tạm, cách ly cấu hình git.
- **overlay.rs:** `%LOCALAPPDATA%` chỉ nhận prefix ổ đĩa (`C:\`, `\\?\C:\`), giống `settings_dir`, trước mọi lời gọi
  file system.
- `docs/agent/03-security.md`: wording + các mục Zone A mới + hành vi guard. Nit `jsonc.rs`.
- Không đổi API công khai, không dependency mới, không đổi UI.

## Không làm (follow-up)

- Ép `cargo install --version =X.Y.Z` cho recipe `just setup` (cần chọn phiên bản tool — quyết định của maintainer).
- GitHub CODEOWNERS vẫn so khớp phân biệt hoa/thường; biến thể hoa/thường chỉ bị zone-guard chặn.
- Ổ đĩa map/subst vẫn qua kiểm tra lexical (L4 residual — chấp nhận, ghi trong 03-security).
