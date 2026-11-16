# CS-23 — Window per cluster (W4 kéo lên từ P3)

> Nguồn: DECISIONS #43 (maintainer 2026-11-16: "tao muốn có thể mở mỗi cluster là 1 cửa sổ độc lập không phải dạng tab" · "thêm button mở cửa sổ mới, việc có giữ lại các tab khi switch cluster hoặc việc tự động chuyển window cho vào setting để user tự quyết định"); #33/#34 (agent gắn 1 cửa sổ, không bao giờ đổi cluster/context); `docs/vi/design/windowing-panels.md` §2/§3/§4.3/§7/§8; PLAN ADR-010; follow-up bảo mật **F1** của CS-21 (`review-21-2b`: `resource_object_view`/`resource_object_events`/`resource_manifest_view` và mọi lệnh nhận `clusterId` từ client chưa bị ràng buộc vào cluster của cửa sổ gọi). Base: `ai/cc/p1-integration` @ `f2f0a93` (đã gồm CS-21). Thứ tự đã chốt: sau CS-21, **trước** code CS-22.

## Vấn đề

Hiện chỉ có 1 cửa sổ `main`; đổi cluster = đổi pin ngay trong cửa sổ. Maintainer muốn mỗi cluster là một cửa sổ độc lập xem song song (prod ∥ staging). Đồng thời code hiện tại **chưa an toàn cho nhiều cửa sổ**:

1. Mọi lệnh gắn cluster nhận `cluster_id` từ client (webview) và tra thẳng `AppState.connections` — cửa sổ B có thể đọc cluster của cửa sổ A (F1; còn `terminal_open` nhận `contextName` từ client).
2. `cluster_disconnect(cluster_id)` và nhánh reconnect của `cluster_connect` (`replaced.is_some()`) gọi `remove_by_cluster` **xuyên mọi cửa sổ** — cửa sổ B reconnect/disconnect giết watch/log/exec/port-forward của cửa sổ A.
3. Chưa có registry cửa sổ, label cố định `main`, capability chỉ cho `main`.

## Quyết định đã chốt (#43) — không còn là câu hỏi

1. Nút **New window** (titlebar + lệnh `workbench.newWindow`, `mod+shift+n`, `agentAllowed: false`) mở cửa sổ **trống** có ContextPicker; cửa sổ chưa gắn cluster connect tại chỗ.
2. Setting `window.onClusterSwitch`: `"newWindow"` (**mặc định**; mở cửa sổ mới gắn cluster đó, hoặc focus cửa sổ đã gắn cluster đó, cửa sổ hiện tại giữ nguyên) | `"keepTabs"` (đổi tại chỗ; tab cũ giữ `clusterId` gốc + nhãn context + `stale`, UXR-1).
3. Mỗi cửa sổ có cluster banner + accent riêng (W6/D10). Agent vẫn gắn 1 cửa sổ, không đổi cluster (#34).
4. Phân zone: **A** = sơ đồ label `main`/`cw-<n>` + capability theo label + `window_open` async + schema setting (`k8x-config`); **B** = `WindowManager` route event/watch/stream theo window + mọi lệnh gắn cluster resolve cluster từ **cửa sổ gọi** (F1); **C** = nút + setting UI + banner/accent.

## Slice (mỗi slice merge độc lập)

| Slice | Nội dung | Zone | Implementer |
|---|---|---|---|
| **23-0** | Capability `windows:["main","cw-*"]` + `SettingKey::WindowOnClusterSwitch` (+ pin tests) — chỉ spec ở change này, code làm sau | **A** | **Claude Opus** viết, **Fable 5.2** `security-reviewer` duyệt (#41) |
| **23-1** | `k8x_core::window::WindowManager` thuần (label, binding, orphan, resolve) — **test đỏ đã commit** | B | Sonnet / model rẻ |
| **23-2a** | Nối `WindowManager` vào `AppState`; `cluster_connect` bind; `resolve_cluster` trong **mọi** lệnh gắn cluster (F1) + guard test | B | Sonnet + `security-reviewer` |
| **23-2b** | Vòng đời: disconnect/reconnect theo cửa sổ + refcount kết nối; cleanup theo (window, cluster) khi rebind; hook destroy/reload | B | Sonnet + `security-reviewer` |
| **23-3** | `window_open` async (focus-or-open, cap, label do Rust cấp) + `window_take_intent` + title | **A** | **Claude Opus** + **Fable 5.2** |
| **23-4** | UI: nút New window, lệnh + phím, setting UI, `decideClusterSwitch`, banner/accent, stale tab (keepTabs) | C | Model rẻ; escalation Sonnet (`App.tsx`) |

Thứ tự: 23-0 → 23-1 → 23-2a → 23-2b → 23-3 → 23-4 (23-1 không phụ thuộc code 23-0; 23-3 phụ thuộc 23-0 + 23-2b; 23-4 phụ thuộc 23-3). Chỉ 23-1 có test đỏ ở thời điểm lập spec; test các slice sau do planner viết khi xếp lịch.

## Ngoài phạm vi (hoãn — KHÔNG kéo vào)

Fleet window (read-only đa cluster) · restore multi-window / `window.restorePrevious` · tray menu · agent pause khi không còn window · Sessions panel + re-attach session giữa các window (W5/W7) · "Open in other window" context-menu · pop-out/re-dock (P2-4) · `layout.json` per-window · setting `windows.maxParallel` (dùng hằng 4, chỉ cảnh báo, không chặn — xem OQ) · deep link `k8x://` · MCP/ACP (CS-19/20 đang hoãn) · persist vị trí cửa sổ.

## Câu hỏi mở

Xem `design.md` mục "Open questions" (OQ-1…OQ-10, mỗi câu có default đề xuất). Không câu nào chặn 23-1.

## Impact

- Dependency mới: không. Test cũ bị supersede (integrity-ack): `keybindings.test.ts` (nếu OQ-4 giữ default), số lệnh registry 28 → 29, `app_settings_pin.rs`/`wire_settings.rs` (23-0).
- Evidence: web demo (DECISIONS #32 miễn EVD GUI thủ công đến demo đầu); 2 cửa sổ thật chạy trên `kind` ở lần review gộp của CS-23.
