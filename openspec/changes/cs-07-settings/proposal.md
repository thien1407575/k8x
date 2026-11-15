# CS-07 — Settings L1: config IPC + Settings UI hai chiều

## Why

PLAN §P1 / ADR-008 tầng 1 hứa "Settings UI hai chiều, JSON là nguồn sự thật" và nhiều change đã merge để lại
`TODO(CS-07)`: theme đang cố định `auto` (`main.tsx`), density chỉ sống trong phiên (`App.tsx`), và quan trọng nhất
**`MutationDialog typedDeleteConfirm={true}` là hằng số** — DECISIONS #40 (2) hứa một option `confirm.typedDelete`
cho phép delete chỉ cần bấm Confirm. `k8x-config` hiện chỉ có spike JSONC (parse + sửa giữ comment + layered merge),
chưa có file thật, chưa có IPC, chưa có UI.

## What Changes

- `k8x-config` (**Zone A — Claude implement**): module `settings` — store **`settings.json` (JSONC, key phẳng kiểu
  VS Code, `"settingsVersion": 1`)** trong thư mục cấu hình **per-user local** (Windows `%LOCALAPPDATA%\k8x\config`,
  macOS `~/Library/Application Support/k8x`, Linux `$XDG_CONFIG_HOME/k8x` → `~/.config/k8x`; không bao giờ trong
  `~/.kube`/`.ssh`/`.aws`/`.gnupg`). Tập key **đóng** 3 key L1: `workbench.theme` (`auto|k8x-dark|k8x-light`),
  `table.density` (`compact|comfortable`), `confirm.typedDelete` (bool, mặc định `true`). Load **không bao giờ lỗi /
  panic / ghi đĩa**: key lạ → cảnh báo, giá trị sai → mặc định + cảnh báo, file hỏng / quá 256 KiB → mặc định (lần ghi
  sau backup `settings.json.bak`), file từ bản mới hơn → chỉ đọc, file là link / ghi được bởi user khác → bỏ qua (mặc
  định an toàn) + chỉ đọc. Ghi **giữ comment**, **atomic** (temp `create_new` 0600 + rename), thư mục 0700 (Unix).
  Không lưu bí mật; không log giá trị.
- `k8x-app` (Zone B glue): `config_get` / `config_set(patch)` / `config_reset(keys)` + event broadcast
  **`config-changed {keys, snapshot}`** tới mọi window (hai chiều: window khác cập nhật ngay). Patch **typed**
  (`deny_unknown_fields`) — renderer/agent không thể nêu key/đường dẫn tuỳ ý.
- `ui/` (Zone C): adapter `lib/settings`, **`SettingsPanel`** (overlay modal — mở được cả khi chưa kết nối cluster),
  lệnh `workbench.openSettings` (`Ctrl/Cmd+,`, `agentAllowed: false`), áp theme/density lúc khởi động và khi nhận
  broadcast, nút Density ghi setting, **nối `confirm.typedDelete` vào `MutationDialog`** (bỏ `TODO(CS-07)`). Tắt
  typed delete cần bước xác nhận riêng trong panel; force delete vẫn luôn bắt gõ.
- Tách: **07-0** store (Zone A, Claude), **07-1** IPC glue (Zone B), **07-2** UI (Zone C, sau design gate #28).

## Lệch / thu hẹp có chủ đích (cần maintainer xác nhận — design §8)

- **Không hot reload qua file watcher** và **không `config_schema` / `schemars`** — cần crate mới (`notify`,
  `schemars`), vi phạm "không thêm dependency". Sửa tay `settings.json` có hiệu lực ở lần khởi động / lần mở panel sau.
- **Không `config_source_of`**: L1 chỉ có tầng Default + User → `snapshot.modified` (key nào đến từ file) thay thế.
  Tầng cluster profile / workspace / CLI để sau.
- **Tên IPC giữ họ `config_*`** theo ipc-contract §6.3 (draft) nhưng payload là typed patch, không phải
  `path/value`; event `config-changed` mang **toàn bộ snapshot** thay vì `{paths[]}`.
- **Settings là overlay, không phải activity `settings`** — activity buộc `clusterId` khác rỗng (shellStore),
  Settings phải dùng được khi chưa kết nối.
- **Chưa làm** (follow-up, mỗi cái một change): `layout.json` (CS-18a), persist cột (CS-06b-2c), recent + ghim
  (CS-16b), named views (CS-06b-2c-3), `keybindings.json`, `cluster.profiles.<ctx>.readOnly` (ui-shell §108),
  connect timeout (CS-18b), logs tail mặc định, cỡ chữ terminal, themes/*.json, "Open settings.json" trong editor.

## Impact

- Code: `crates/k8x-config/{Cargo.toml,src/settings.rs,src/error.rs,src/jsonc.rs,src/lib.rs}`,
  `crates/k8x-app/src/{settings.rs,state.rs,lib.rs}`, `crates/k8x-core/Cargo.toml` (dev-dep cho wire test),
  `ui/src/lib/settings/*`, `ui/src/components/settings/*`, `ui/src/lib/commands/{registry,keybindings}.ts`,
  `ui/src/App.tsx`, `ui/src/lib/bindings.ts` (sinh).
- Dependency: **không crate mới** — `k8x-config` dùng `specta` (đã có trong lock qua `k8x-kube`/`k8x-term`);
  `cargo deny check` xanh.
- Test đóng băng bị tiến hoá: `registry.test.ts`, `registry.goto.test.ts`, `keybindings.test.ts`.
- Docs (spec owner khi merge): ipc-contract §6.3/§6.4 + §31, ui-shell §13 #7 (key `workbench.theme` chốt), TASKS.md,
  DECISIONS (nếu maintainer chốt câu hỏi §8), `docs/agent/03-security.md` (Zone A — dòng settings store).
