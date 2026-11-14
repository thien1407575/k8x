# CS-09 — YAML view/edit + dry-run diff + SSA apply

## Why

Sửa object là thao tác ghi đầu tiên của P1 (PLAN §P1: "YAML edit + diff + SSA"; nguyên tắc "mọi thao tác ghi:
dry-run → diff → approval → apply"). Hiện `y` trên dòng pod chỉ báo "YAML (y) is not available yet" (CS-08a). User
phải ra terminal `kubectl edit` — mất ngữ cảnh window/cluster (UXR-1/2, DECISIONS #29/#34) và không thấy diff thật của
server trước khi ghi.

## What Changes

- `k8x-kube` (Zone B): module `manifest` — xem object theo GVR (GET có trần 4 MiB qua `fetch_capped`, bỏ
  `managedFields`/`resourceVersion`, **Secret bị che** `data`/`stringData`/annotation last-applied, escape ký tự
  bidi/ẩn không mất dữ liệu); sửa → **server-side dry-run** (`dryRun=All`, SSA `fieldManager=k8x`, `force=false`,
  `fieldValidation=Strict`) → trả `live` + `result` để diff → **ticket dùng một lần** gắn window/cluster/body/force →
  apply đúng cái đã diff. 409 ⇒ danh sách field + manager đang sở hữu (không echo message server); force chỉ qua
  dry-run thứ hai có confirm riêng. 422 ⇒ field + mã lỗi. Secret: chỉ xem (từ chối dry-run/apply theo GVR và `kind`).
- `k8x-app` (Zone B): `resource_manifest_view` / `resource_manifest_dry_run` / `resource_manifest_apply` trên
  connection của window (`state.connections[clusterId]`); dọn ticket khi đóng/reload window, disconnect/reconnect.
- `ui/` (Zone C): lệnh `resource.editYaml` (`y`, `mutating: true`, `agentAllowed: false`), tab `yaml` ở main zone
  (`YAML · pod/<name>`), editor `<textarea>` + diff dòng (TS thuần) + confirm Apply + luồng conflict/override.
- Tách 2 lát: **09-1** backend + IPC (Zone B), **09-2** UI (Zone C, sau design gate #28).

## Lệch có chủ đích (chờ maintainer)

- **Định dạng JSON thay cho YAML trong 09-1** (Q1): chưa có crate YAML là dependency trực tiếp. `serde-saphyr 2.1.1`
  đã có trong `Cargo.lock` (qua kube-client) nhưng dùng trực tiếp = thêm dependency ⇒ cần maintainer duyệt. Wire
  trung lập định dạng (`text` + `format`), JSON là YAML 1.2 hợp lệ và là body `apply-patch+yaml` hợp lệ ⇒ đổi sang
  YAML không đổi wire/test.
- **Editor là `<textarea>`, chưa Monaco** (Q2): `monaco-editor` + `monaco-yaml` có trong locked stack nhưng chưa
  cài; thêm cần duyệt dependency + sửa CSP worker (Zone A). Monaco + `diffEditor` để lát **09-3**.
- **Không làm CLI-first** (`k8x get … -o yaml`, `k8x apply --dry-run`): CLI chưa có mô hình window/ticket/confirm và
  đọc context của user — cần design riêng.
- **UI chỉ nối cho pods** (backend đã generic theo GVR); bảng generic `ResourceTable` giữ hint — follow-up.

## Impact

Zone B + C, không Zone A trong code. Không thêm dependency (`Cargo.lock`, `ui/package.json` không đổi). 49 acceptance
test (Rust 28 gồm 3 e2e kind, UI 21), trong đó 6 test frozen đã merge được planner tiến hoá (registry, goto,
keybindings, cheatsheet, App.inspector). Phụ thuộc CS-08 (đã merge), CS-11 (pattern ticket/cleanup).
