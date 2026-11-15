# CS-14 — Packaging 3 OS (icon thật, tauri build, CI build-check)

## Why

PLAN §10 / P1 hứa bản cài cho Windows (NSIS/MSI), macOS (`.dmg`) và Linux (AppImage/`.deb`/`.rpm`), DEV-WORKFLOW §6.2
có job `build-check` (`tauri build --debug` trên 3 OS) nhưng **chưa ai từng chạy `tauri build`** trong repo:
- icon hiện là placeholder (1 ảnh 32×32 trong `icon.ico`, không có `icon.icns` ⇒ macOS bundle thiếu icon), không có
  nguồn SVG (nguyên tắc DECISIONS #36: SVG, không glyph, không thư viện icon; nguồn SVG cho icon app là quyết định mới của CS-14);
- `identifier` = `dev.k8x.app` — đuôi `.app` trùng phần mở rộng bundle macOS (Tauri cảnh báo);
- `bundle.targets = "all"`, chưa có `minimumSystemVersion` (PLAN: macOS 11+), chưa có `license`;
- CI chỉ build Linux qua `cargo`; không có kiểm tra build trên Windows/macOS ⇒ lỗi nền tảng chỉ lộ lúc release.
- tauri-cli không có trong repo (không có `@tauri-apps/cli`, không có `cargo tauri`).

## What Changes

- **14-0 (Zone A — Claude):** nguồn icon `crates/k8x-app/icons/source/k8x.svg` (SVG trơ: không script/ảnh nhúng/
  tham chiếu ngoài, không dùng tên/logo Kubernetes) → sinh bộ icon desktop bằng `cargo tauri icon` (tauri-cli cài
  pinned **ngoài repo**, không phải dependency), chỉ commit bộ desktop (32, 128, 128@2x, 512 PNG + `.ico` đa kích thước
  + `.icns`). `tauri.conf.json`: identifier `dev.k8x.desktop`, `bundle.icon` đúng 5 file, `bundle.targets` liệt kê
  tường minh, `macOS.minimumSystemVersion = "11.0"`, `license = "Apache-2.0"`; CSP / capabilities / window **giữ
  nguyên**; không updater, không ký số. Recipe `just icons` + `just bundle`.
- **14-1 (Zone A — Claude):** workflow mới `.github/workflows/build-check.yml` — matrix `windows-latest`,
  `macos-14`, `ubuntu-22.04`, `cargo tauri build --debug --bundles <theo OS>`; chỉ dùng action đã pin trong
  `ci.yml` (cùng SHA), `permissions: contents: read`, `persist-credentials: false`, không secret, không upload
  artifact, rust-cache chỉ ghi từ `main`.
- **Ngoài phạm vi (follow-up cần maintainer):** ký số Authenticode / Developer ID + notarization, updater (ed25519),
  workflow release (tag `v*`, SBOM, provenance), macOS universal, Flatpak, ARM64 (DECISIONS E).
- Không có UI ⇒ không cần `ui-ux.md`; `feature.md` vẫn cần (DECISIONS #28 — change còn phải code).

## Impact

- Zone A: `crates/k8x-app/tauri.conf.json`, `.github/workflows/build-check.yml`.
- Zone B: `crates/k8x-core/tests/packaging.rs` (test chấp nhận, planner sở hữu).
- Zone C: `justfile`, `crates/k8x-app/icons/**` (`zones.toml` không liệt kê ⇒ C; review cùng conf Zone A ở 14-0).
- Không dependency mới (crate/npm). Tool mới **ngoài repo**: `tauri-cli` pinned (Q3 — cần maintainer xác nhận).
- Đổi identifier ⇒ thư mục dữ liệu WebView (`%LOCALAPPDATA%\<identifier>` …) đổi; settings/overlay của k8x dùng
  thư mục cứng `k8x` nên không ảnh hưởng (chưa có bản phát hành).
