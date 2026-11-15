# cs-za-hardening — Zone A hardening theo 2 bản re-review độc lập của Fable 5.2

## Why

DECISIONS #41: code Zone A do Claude Opus viết, Claude Fable 5.2 security-review độc lập. Fable re-review lại hai
change Zone A đã merge vào `ai/cc/p1-integration` và đều **APPROVE** (không Critical/High), nhưng chỉ ra các lỗ hổng
mà test chấp nhận hiện tại **không pin được** (bản ghi: `openspec/changes/cs-14-packaging/security-review-fable.md`,
`openspec/changes/cs-07-settings/security-review-fable.md`):

- **CS-14 (packaging):** Tauri tự merge `tauri.{windows,linux,macos}.conf.json` / `Tauri.toml` đè lên
  `tauri.conf.json` — các file đó là Zone C, không ai pin ⇒ một sửa Zone C có thể bỏ CSP mà mọi test vẫn xanh (M1;
  cùng lớp: `build.rs`, `Cargo.toml` của app, `--config`/`TAURI_CONFIG`). `appimage` vẫn nằm trong
  `bundle.targets` ⇒ `just bundle` trên Linux tải và chạy linuxdeploy/AppRun/plugin-appimage **không kiểm hash**
  (tag release đổi được, plugin `continuous`) (M2). Các test L1–L6 nói "pin" nhưng logic OR/substring cho qua biến
  thể nguy hiểm (tauri-cli 2.x bất kỳ, `--git`, `secrets['X']`, permissions cấp job, `uses` kiểu flow, cache thứ hai,
  field conf chưa pin, justfile không ép phiên bản CLI).
- **CS-07-0 (settings store):** khoá trùng `confirm.typedDelete` ⇒ serde lấy cái cuối, splice sửa cái đầu ⇒ an toàn
  có thể tắt mà không cảnh báo và không reset được (65 bản trùng) (L1). `skip_trivia` chỉ hiểu whitespace ASCII,
  parser hiểu cả VT và Unicode whitespace ⇒ reset fail-closed vô lý (L2). `settings_dir` nhận UNC/device path
  (`\\host\share` ⇒ chạm SMB/NTLM) (L4). Chưa có test đường tin cậy trên Windows (junction, hardlink, `.bak` là thư
  mục) (L5).

## What Changes

- **za-14 (Zone A — Claude Opus):** mở rộng Zone A + CODEOWNERS cho `crates/k8x-app/tauri*`, `Tauri*`, `build.rs`,
  `Cargo.toml` và `.cargo/` ở mọi cấp thư mục; bỏ `appimage` khỏi `bundle.targets` (tập đóng băng 7 → 6 — ruling của spec owner); mọi
  `cargo tauri build` đều có `--bundles` tường minh; recipe `just icons`/`just bundle` fail nếu CLI không phải
  `tauri-cli 2.12.4`; cập nhật dòng Packaging trong `docs/agent/03-security.md`. Test pin chặt thêm (L1–L5) đã xanh,
  đã kiểm bằng đột biến.
- **za-07 (Zone A — Claude Opus):** khoá đã biết bị trùng ⇒ `Corrupt` (defaults, typedDelete ON, ghi lần sau backup
  rồi viết lại); `skip_trivia` dùng đúng bộ whitespace của parser; Windows `settings_dir` chỉ nhận prefix ổ đĩa
  (`C:\`, `\\?\C:\`), từ chối UNC/device **trước** mọi lời gọi file system; thêm test pin junction/hardlink/`.bak`.
- Không đổi API công khai, không dependency mới, không đổi UI.

## Không làm (ghi nhận follow-up)

- CS-07 L3 (settingsVersion mới hơn + typedDelete false ⇒ read-only với typed=false): **đã giảm thiểu** — UI ép
  `confirmTypedDelete || !writable` (CS-07 07-2 M2). Không đổi store.
- CS-07 L6 (lỗi ghi lâu dài, file tmp mồ côi không được dọn), I1, I2, I3; CS-14 Info (NSIS SHA-1, paths filter thiếu
  `.cargo/config.toml`, cache PR lạnh vs timeout 60', CSP thiếu `base-uri`/`form-action`/`object-src`).

## Impact

- Zone A: `zones.toml`, `.github/CODEOWNERS`, `crates/k8x-app/tauri.conf.json`, `crates/k8x-config/src/*`,
  `docs/agent/03-security.md`. Zone C: `justfile`. Test: `crates/k8x-core/tests/packaging.rs` (Zone B, planner),
  `crates/k8x-config/tests/settings.rs` (Zone A, planner).
- Người dùng: không thấy thay đổi, trừ (a) file settings có khoá trùng giờ hiện cảnh báo "corrupt" và dùng mặc định
  an toàn; (b) `just bundle` trên Linux không còn build AppImage.
