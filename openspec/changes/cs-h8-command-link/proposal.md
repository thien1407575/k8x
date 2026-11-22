# cs-h8-command-link — Proposal

## Why
Maintainer request (2026-11-22, after CS-H7): "thay vì hiện chip tao muốn mày chỉ gắn link vào câu lệnh người dùng
click vào thì nó sẽ đồng bộ lên ui, còn khi trỏ chuột di chuyển tới nó sẽ hiện câu giải thích".

In English: drop the "Open in …" chip at the right edge of the command row. Instead, the typed command text itself is
a link. A click syncs the UI (same navigation the chip did). Hovering it shows a short explanation.

## What changes
- The CS-30 chip (xterm decoration + `ChipDecoration` button) is removed.
- A detected navigation command (same gates as the chip: pin applied, normal buffer, cap 200) gets a **command link**
  spanning the command text the user typed: from the end of the prompt (OSC 133;B position) to the end of the
  command's last row. Underlined, pointer cursor.
- Plain click → `onNavigate(target)` (same `ChipTarget` as before). Never writes to the PTY.
- Hover → a text-only tooltip (`role="tooltip"`), e.g. `List pods in namespace checkout — click to open in Workloads`.
  Leaving the link, clicking it, resize or unmount hides it.
- `terminal.focusLastChip` (`mod+shift+h`) keeps its id and key; it now opens the last command link's target directly
  ("Open Last Terminal Command in UI"), since there is no chip button to focus.
- Name links on `get` output (Ctrl/Cmd+click → Inspector, D6) are unchanged.

## Zone
Zone C (UI only). No backend, no IPC, no new dependency.
