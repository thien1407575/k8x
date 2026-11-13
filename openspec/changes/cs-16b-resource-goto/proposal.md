# CS-16b — Go-to resource 1 bước + breadcrumb sửa được + recent/ghim (proposal only)

> Tách từ hàng CS-16 (`docs/vi/TASKS.md`); CS-16a (`cs-16a-palette-registry`) làm trước. Spec đầy đủ + test đỏ do planner viết khi CS-16a và CS-13a-2 đã merge.

## Why

UXR-26/27 (P0): ô palette mặc định (Ctrl+P) phải tìm tới **object** chứ không chỉ loại resource — gõ `nginx` → kết quả trộn mọi kind/namespace (`kind · namespace · name · status`), `Enter` mở thẳng inspector/bảng đã chọn dòng; dán `pod/nginx-abc -n web` hoặc `ctx/ns/kind/name` → mở thẳng; breadcrumb `cluster ▸ ns ▸ kind ▸ name` sửa được ở mọi cấp; recent + ghim hiện khi chưa gõ gì.

## Scope dự kiến

- Mở rộng `paletteItems` kinds mode (CS-16a) thêm object hits: index tên object từ cache các kind đang watch + list theo yêu cầu cho nhóm phổ biến (pods, deploy, sts, ds, svc, ing, cm, job, cronjob) trong ns hiện tại; all-namespaces chịu ngưỡng UXR-10 (2000); **Secret chỉ index tên**.
- `parseJump` mở rộng `:po nginx`, `deploy/api`, `-n ns` (thay lỗi "object names after a kind are not supported yet" của CS-16a — supersede có chủ đích test `jump.test.ts` tương ứng, ghi trong design của 16b).
- Breadcrumb titlebar (component mới) dispatch qua registry (`view.showWorkloads` / `view.showResource` / `workbench.switchNamespace` / `workbench.switchContext`).
- Recent/ghim: state UI trong phiên; persist = CS-07 (Zone A).
- Phụ thuộc: CS-16a (registry/palette), CS-13a-2 (view `resources` để mở bảng/chọn dòng).
