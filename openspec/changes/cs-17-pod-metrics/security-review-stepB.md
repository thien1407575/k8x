# CS-17 Bước B — implementer SELF-ASSESSMENT (tasks.md 14, phần security)

Date: 2026-11-13 · Author: implementer (opencode/qwen4-max-preview) · commit `bdb4057`.

> **KHÔNG phải review độc lập.** Precedent Bước A (`security-review-stepA.md`):
> security-reviewer là persona độc lập (Claude), implementer tự review không được
> tính. File này là self-assessment để chuẩn bị cho review độc lập Bước B
> (DOM, polling) — checkbox 14 / DoD B phần security-reviewer vẫn CHỜ review đó.

Scope: `git diff 1da0f13..bdb4057` — 6 file Zone C (`listScope.ts`,
`usePodUsageList.ts`, `PodsTable.tsx`, `PodsUsageTable.tsx`, `InspectorUsage.tsx`,
`App.tsx`); zone-guard: zoneA=0, zoneB=0; 0 manifest đổi; không IPC/bindings mới.

## Checklist đã tự kiểm (đối chiếu code thật, không phải suy đoán)

### 1. DOM text-only — SẠCH

- Không `dangerouslySetInnerHTML` trong bất kỳ file nào của `ui/src/components`
  (grep toàn thư mục); không `console.*` trong 6 file Bước B.
- Mọi chuỗi từ cluster render qua React text node hoặc attribute `title`:
  nhãn container qua `displayText()` → `sanitizeLogText` (strip control/bidi —
  precedent CS-15); số qua formatter frozen `formatCpuMillis` / `formatMemoryBytes`
  / `formatPercent` (số nguyên, null → `—` / "no request" / "no limit", không bao
  giờ `0`); `reasonLabel` / hint là token tĩnh.
- Notice + truncated note (`PodsUsageTable`) và unavailable line (`InspectorUsage`)
  đều là text node trong `role="status"`; không raw HTML.

### 2. Không rò text lỗi — ĐÚNG FROZEN RULE

- **`podUsageList` reject** (FORBIDDEN Bước B): `usePodUsageList.ts` nhánh reject
  chỉ đặt `state = { state: "unavailable", reason: "error", hint:
  USAGE_LIST_ERROR_HINT }` — object lỗi bị bỏ hoàn toàn, không bao giờ vào view
  (test `usePodUsageList.test.tsx` pin).
- **`podUsage` (1 pod) reject**: `InspectorUsage` dùng `errorText(err)` +
  `displayText()` — đúng pattern frozen của InspectorView/InspectorEvents (CS-08a,
  `InspectorEvents.tsx` cũng import `errorText` từ InspectorView): kind `k8s` →
  `reason — hint` là token tĩnh từ `map_kube_error` (không phải apiserver body);
  kind khác → `message` do Rust sinh (đã escape ở IPC boundary — review Bước A);
  không nhận dạng → "Unexpected error". Acceptance test Bước B pin hành vi này.
- Notice khi list unavailable: `reasonLabel(reason) — hint`; hint từ backend là
  `&'static str` (đã xác minh ở review Bước A: "hint `&'static str`", MARKER
  không lọt wire) hoặc `USAGE_LIST_ERROR_HINT` tĩnh. Không có server body text.

### 3. Polling / DoS — ĐÚNG RefreshGate CONTRACT

- 1 `RefreshGate`/scope (gate frozen Bước A trong `usage.ts`): sàn auto 15 s,
  sàn thủ công 1 s, **1 in-flight**; start bị từ chối = DROP, không queue.
- Tick 1 s (`USAGE_TICK_MS`) chỉ là nhịp kiểm tra; auto load chỉ khi
  `document.visibilityState !== "hidden"`; thủ công (token) hoạt động cả khi hidden.
- Dispose khi unmount / đổi scope / `args → null`: `clearInterval` + `gate.dispose()`
  + bump epoch → kết quả muộn bị bỏ, không `setState` sau unmount (test epoch/scope).
- Scope identity = `usageScopeKey` string: args nội dung bằng nhau không reload
  (không polling churn); Dismiss theo scope (Q10).
- `InspectorUsage`: KHÔNG auto refresh (Superseded S2 — mỗi load kéo theo GET pod);
  in-flight cap + đúng 1 follow-up gộp (pattern CS-H1 của InspectorEvents);
  StrictMode-safe (CS-H1c L3: cleanup reset bookkeeping — test strictmode cũ xanh);
  age tick 1 s chỉ re-render display, không gọi mạng.
- Polling tiếp tục khi unavailable (Q11) — chỉ 1 request/15 s, không nhân bản.

### 4. Không IPC/deps mới; không log; không sort theo usage

- Chỉ 2 command có sẵn `podUsageList` / `podUsage` qua `lib/api.ts` (adapter đóng
  băng Bước A); không capability/tauri.conf.json mới; 0 manifest đổi (guard).
- Không logging nào trong 6 file (không tên pod/namespace/body/quantity).
- `ui/src/lib/filter/**` không chạm (S3 — không sort theo usage); `index.css`,
  `InspectorEvents.tsx` không chạm (FORBIDDEN Bước B).
- `App.tsx` đúng 3 thay đổi frozen (import; `usageRefreshToken` + bump trong
  `refresh`; `PodsTable` → `PodsUsageTable` trong `renderPodsView`); test cũ 62/62
  nhóm App xanh không sửa.

## Điểm cần reviewer độc lập xác nhận (không phải finding)

1. Circular import `InspectorView ↔ InspectorUsage` (`errorText`): giống hệt
   precedent `InspectorEvents` (CS-08a) — function declaration hoisted, dùng lúc
   runtime, không đánh giá lúc module init; reviewer nên xác nhận không có vấn đề
   bundler/ESM mới.
2. `elapsedMs = max(0, Date.now() - receivedAt)` (list) và age tick (inspector):
   đồng hồ hệ thống, không phải giá trị cluster — không có injection surface.
3. Text `message` của IpcError kind không phải `k8s` trong `errorText` (inspector
   1 pod): residual đã chấp nhận từ Bước A/CS-08a (message do Rust sinh, đã
   escape); Bước B không mở rộng surface này beyond pattern frozen.

## Kết luận self-assessment

Không finding HIGH/MEDIUM trong self-assessment; các frozen rule (text-only,
static hint cho list, RefreshGate, không log, không deps) đều được kiểm chứng bằng
code + 81 test chấp nhận xanh. **Review độc lập Bước B vẫn CHỜ Claude** — file
này không thay thế và không được dùng để tick phần security-reviewer của 14/DoD B.
