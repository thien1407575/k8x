# CS-26 - feature.md (G1 input, DECISIONS #46)

Scope of this change after the mockup v7 approval: group colours + two-line tabs (already specified), plus the features folded in from mockup v6-v7: Terminal button, main-tab preview/pin, Inspector preview/pin, per-panel pin settings. Mockup: `mockup.html` (this folder, approved v7).

## Maintainer requests and approvals (verbatim)

- 2026-11-18: "tao muốn phần hiển thị phân tab dễ hiểu hơn, trong menu resouce từng loại có 1 màu riêng để phân biệt. phần title trên tab hiển thị cùng màu đó.phần title chia ra 2 tên resource hiển thị chính, tên kiển resource hiển thị nhỏ ở trên có thể viết tắt hoặc chỉ hiện thị 1 phần"
- 2026-11-18: "chỉ chia 7 màu cho 7 loại tab giống như trên menu resource, bảng màu cho phép user thay đổi trong setting"
- 2026-11-18 (colour design): "thiết kế đã oke"
- Terminal: "chưa có button mở terminal"
- Tab pin: "cho thêm tính năng pin tab giúp user mở cùng lúc nhiều tab cho 1 resource"
- Inspector: "phần inspector chỉ các tab inspector  được pin mới giữ lại"
- 2026-11-19 (approval of mockup v7 and DECISIONS #45): "duyệt v7 và #45"
- 2026-11-19 (recorded in mockup v7, card "Kéo tab ra thành cửa sổ"): tab tear-off stays in P2-4.

## Behaviour

### F1 Terminal button
- A `Terminal` button (keyboard hint shown) sits at the right end of the titlebar, next to the New window button. Click, or the chord (OQ-26-14), opens a NEW terminal session in the bottom panel every time; a hidden or auto-hidden bottom panel is shown (and focused).
- Disabled when no cluster is connected (same `when` as `workbench.toggleTerminal`: `clusterConnected`). Agents can never invoke it (`agentAllowed: false`, DECISIONS #34/#35).
- The existing `workbench.toggleTerminal` (never opens a second shell), the pods-table `s` shell and the Inspector Shell button are unchanged.

### F2 Main-tab preview and pin
- An unpinned tab is a PREVIEW tab: its name is italic. At most one preview tab per zone.
- Opening a resource from the Resources sidebar (click / Enter): if an unpinned tab already shows that exact resource, switch to it; otherwise REPLACE the preview tab in place (same position) with the new resource; if there is no preview tab, append a new one after the active tab.
- Pin (pin icon on the tab, visible on hover/focus and always when pinned; or context menu Pin/Unpin) keeps the tab: the next open creates a new preview tab beside it. Opening the same resource as a PINNED tab again still creates a new (preview) tab, so two tabs for the same pods list or the same pod can be open together.
- Ctrl+click / Cmd+click or middle-click on a sidebar item, and `Duplicate` in the tab context menu, always open a new tab. Duplicate pins both the source and the copy (as in the mockup) so neither is replaced.
- Pinned tabs are not auto-closed by the 20-tab LRU cap, are skipped by `Close all`, and are restored on app start (existing `pinned` flag and layout snapshot, main zone).
- Context menu on a tab: Pin / Unpin, Duplicate, Close (Ctrl+W), and a disabled `Open in new window - P2-4` entry. Existing entries (Move to, Close all) are kept.
- Session tabs (logs, terminal) are never preview tabs and never replaced.

### F3 Inspector keeps only pinned tabs
- Clicking a row (pods or generic objects) opens the object in the single PREVIEW tab of the right zone (italic name). Clicking another row REPLACES that tab; the Inspector no longer accumulates tabs.
- Pin keeps the tab; the next object opens in a new preview tab beside it. Re-opening an object that already has an Inspector tab (pinned or preview) only switches to it (dedupe by `dedupeKey`, unlike main tabs).
- Keyboard `d` / Enter on a row and the "Open inspector" command follow the same rule. At most 1 preview tab in the right zone.
- Close x and context menu (Pin/Unpin, Close) match the main tabs.
- Pin state of Inspector tabs is NOT persisted: right-zone tabs are never written to the layout snapshot, so after a restart the Inspector starts empty. (Main-zone pinned tabs keep being restored.)

### F4 Panel pin / auto-hide (Zone A settings + UI)
- Resources (left, Ctrl+B), Terminal/Logs (bottom, Ctrl+J), Inspector (right, Ctrl+Shift+Y) each get a Pin toggle and a Hide button in their header.
- Pinned (default): panel docks as today. Hide collapses it to a thin rail; the rail button or the chord restores it.
- Unpinned: auto-hide. The panel is replaced by a rail (left: 7 group-colour dots; bottom: tab labels; right: vertical "Inspector"); hovering the rail ~150 ms slides the panel OVER the content; it hides again after ~400 ms of mouse-leave, Esc, click outside, or choosing an item - but never while focus is inside it (for example typing in a terminal). Hiding never stops a shell or log stream (keep-mounted rule).
- Persisted per panel, shared by all windows: `workbench.sideBar.pinned`, `workbench.panel.pinned`, `workbench.auxBar.pinned` (boolean, default `true`). A rail is not shown when its panel has no tabs (as today).
- Accepted by the maintainer in "duyệt v7" (the mockup's section was labelled "từ v4, chưa duyệt" before v7).

### Also in mockup v7 but tracked elsewhere
- Cluster name once only (CS-27 bug fix: breadcrumb drops the cluster entry, titlebar cluster name becomes a picker button, namespace kept when switching resource). NOT part of CS-26 slices; the CS-27 owner picks it up.

## Out of scope
- Tab tear-off / open in new window (P2-4; only the disabled menu entry is shown).
- Drag-reorder of tabs, preview behaviour for bottom-zone session tabs.
- Persisting Inspector pin state; per-theme colour overrides; contrast checking of user colours; MCP exposure of any new setting.
- CS-27 items above.

## Acceptance
- A1 Terminal button opens a new bottom-panel terminal on every click, is disabled without a cluster, is absent from agent commands.
- A2 Main tabs: preview replaced by the next sidebar open; pin keeps; same pinned resource opens a second tab; Ctrl+click and Duplicate open new tabs; pinned tabs survive the 20-tab cap and Close all.
- A3 Inspector: one preview tab; replace on next row; pin keeps and next opens beside; reopen switches; `d`/Enter and the command behave the same; right-zone tabs never persisted.
- A4 Each of the 3 settings round-trips through `config_set`/`config_get`/`config-changed`; invalid values rejected; every window follows.
- A5 Panels: unpinned panel auto-hides per the timings and never while focus is inside; sessions keep running.
- A6 Colour acceptance from `proposal.md` unchanged.
- A7 a11y per `ui-ux.md`.
