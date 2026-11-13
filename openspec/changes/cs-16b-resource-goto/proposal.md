# CS-16b — Go-to resource 1 bước + đường dẫn dán được + breadcrumb sửa được + recent/ghim

> Tách từ hàng CS-16 (`docs/vi/TASKS.md`); CS-16a (`cs-16a-palette-registry`) và CS-13a-2 (`cs-13a-2-generic-table`) đã merge vào `ai/cc/p1-integration` (`4cfccc3`). Spec đầy đủ: `design.md` (frozen interfaces, supersede S1/S2, câu hỏi mở), `tasks.md`, `specs/resource-goto/spec.md`.

## Why

UXR-26/27 (P0): ô palette mặc định (Ctrl+P) phải tìm tới **object** chứ không chỉ loại resource — gõ `nginx` → kết quả trộn mọi kind/namespace (`kind · namespace · name · status`), `Enter` mở thẳng inspector (pod) hoặc bảng đã chọn sẵn dòng (kind khác); dán `pod/nginx-abc -n web`, `deployment.apps/api` hoặc `ctx/ns/kind/name` → mở thẳng; breadcrumb `cluster ▸ ns ▸ kind ▸ name` sửa được ở mọi cấp (đổi 1 cấp giữ các cấp còn lại); recent + ghim hiện khi chưa gõ gì.

## Scope (1 lát dọc, Zone C, UI-only, không IPC mới)

- `ui/src/lib/commands/goto.ts` (mới, thuần): grammar go-to dùng chung cho Ctrl+P và `:` (`nginx`, `po nginx`, `-n prod api`, `-A`, `kind/name`, `ctx/…/ns/kind/name`), danh sách list cần tải (9 kind phổ biến lọc theo discovery, hoặc đúng kind được gõ — Secret chỉ khi gõ rõ, **chỉ tên**), lập lịch fan-out có trần (UXR-10: 1 trang 200/kind, ≤ 3 in-flight, ≤ 1/kind, ≤ 18 list/lần mở palette), chuyển trang Table / pods cache → entry.
- `ui/src/lib/commands/recent.ts` (mới, thuần): recent + ghim trong phiên, theo cluster của window (persist = CS-07, Zone A).
- `ui/src/lib/commands/breadcrumb.ts` (mới, thuần) + `ui/src/components/shell/Breadcrumb.tsx` (mới): breadcrumb titlebar, mỗi cấp dispatch lệnh registry có sẵn (source `menu`).
- `jump.ts` (biến thể `object` — **supersede có chủ đích** lỗi "object names after a kind are not supported yet" của CS-16a), `palette.ts` (object hits, exact items, recent, scope), `registry.ts`/`schema.ts` (arg additive: `view.showResource {select?}`, `workbench.showPalette {namespace?, gvr?}`), `CommandPalette.tsx` (prop optional: `loadObjects`, `recent`, `scope`, `onTogglePin`), `ResourceTable.tsx` (prop optional `select` — chọn + focus dòng khi đã list), `App.tsx` (nối dây).
- Docs: `ui-shell.md` §22, `ipc-contract.md` §23 (không đổi IPC), `TASKS.md` hàng CS-16.

**Không làm:** watch kind khác pods; cache index object giữa các lần mở palette; mở object sau khi đổi context (chỉ đề nghị đổi context — DECISIONS #34); describe/YAML cho kind generic (Zone B — CS-13a-2 Q1); sắp kind theo tần suất / nhớ vị trí theo cluster (persist CS-07); chord `g *`; đếm object lười (UXR-28).

## Impact

- Zone **C** toàn bộ. Không Zone A/B, không Rust, không `bindings.ts`, không dependency mới. Không lệnh registry mới (18 ID giữ nguyên, `agentAllowed` không đổi).
- Test cũ: **2 supersede có chủ đích** ghi trong design.md (S1 `jump.test.ts` — `:po nginx` thành object jump; S2 `palette.test.ts` — cùng quy tắc lỗi parser, đổi input sang `:ns a b`); mọi test UI cũ khác xanh không sửa.
- Implementer: **OpenCode**; escalation **Sonnet** (subagent `implementer`) cho điều phối bất đồng bộ của CommandPalette / nối App nếu 2 lần CI đỏ.
