# cs-31-layout — UI/UX

Follows `docs/vi/design/ui-shell.md` (zones, activities, tab strip), `docs/vi/design/windowing-panels.md` §4.1–§4.2 and the committed shell (`ui/src/components/shell/TabStrip.tsx`). Mockup: `mockup.html` (maintainer design gate).

## 1. Placement
- **Tab context menu** (existing TabStrip menu: Move to · Pin · Close · Close all) gains: **Pop out**, **Split right**, **Split down**, **Move to other group** (only while split), **Re-dock** (only in a pop-out window).
- **Main area:** one strip, or two strips separated by a divider when split.
- **Pop-out window:** compact chrome — cluster banner (title `<activity> — <cluster>`, PROD badge/accent as the other windows) + one tab strip + content. No activity bar, no sidebars, no status extras (windowing-panels §10.4).
- **Palette / `:` bar:** `workbench.popOutTab`, `workbench.redockTab`, `workbench.splitMain`, `workbench.unsplitMain`, `workbench.reloadLayout`, `workbench.resetLayout`.

## 2. Mockup
```
Primary window (split right)                              Pop-out window (compact)
┌ ClusterBanner  prod-eu ───────────────────────────┐    ┌ ClusterBanner  YAML — prod-eu  PROD ──┐
│ [Pods·web 📌][Resources]│[YAML api ×]             │    │ [YAML api ×]                          │
│ ┌ MainSplit group 1 ───┬ divider ┬ group 2 ───────┐│    │ ┌ content ─────────────────────────┐ │
│ │ ResourceTable        ┃         │ YAML editor    ││    │ │ ...                              │ │
│ └──────────────────────┴─────────┴────────────────┘│    │ └──────────────────────────────────┘ │
│ BottomPanel  [Logs]                  RightSidebar  │    │ [Re-dock]                             │
└────────────────────────────────────────────────────┘    └───────────────────────────────────────┘
```
(Interactive version: `mockup.html`. Note: the repo's `noGlyphIcons` test forbids glyph icons in components — the 📌 above is wireframe only; the real pin uses the existing icon component.)

## 3. Components
| Component (file) | Data source | Responsibility |
|---|---|---|
| `MainSplit` (`components/shell/MainSplit.tsx`) | `ShellState.split`, `Activity.group` | renders one or two main strips + divider; keyboard-resizable (`role="separator"`, arrows ±5 %, Home/End = 20/80 %) |
| `TabStrip` (existing) | shell state | new menu items; disabled reasons |
| Pop-out chrome (App wiring) | `layoutGet().role` | compact layout, Re-dock button |
| Layout toast (existing toast mechanism) | `LayoutView.status/dropped`, save errors | messages in feature.md §6 |
| `layoutIpc.ts` | `layout_*` commands | only IPC module for layout |

## 4. States
- loading: none visible; layout is applied before first paint of the shell when the file is small (a single IPC call). If it takes > 150 ms the default shell shows and the restored tabs appear when ready (no blocking spinner).
- empty secondary group: text "Nothing here. Move a tab to this group or open a resource." + button "Unsplit".
- populated: strips as today; divider 4 px visual / 12 px hit area; ratio exposed as `aria-valuenow`.
- error: toasts per feature.md §6 (static text, Reload layout / Reset layout actions in the defaulted toast).
- disconnected / context switched: pop-out keeps showing its tab (pinned to its cluster, `stale` rules unchanged); `keepTabs` stale tabs are not saved.
- permission denied: n/a (no cluster calls).
- long data: tabs per zone capped at 20 across both groups; Pop out refused beyond the window cap with the static message.

## 5. Interaction
- Mouse: menu items; divider drag (pointer events, clamp 20–80 %).
- Keyboard (default keybindings, all rebindable; Opus checks conflicts): `mod+alt+o` Pop out, `mod+alt+d` Re-dock, `mod+\` Split right, `mod+alt+\` Split down, `mod+alt+u` Unsplit. Reload/Reset: palette only. Focus: after Split focus goes to the active tab of group 2; after Unsplit to the active tab of group 1; after Pop out to the next tab of the source strip.
- Disabled items stay visible with the reason as `aria-describedby` text; Pop out is disabled for `logs`/`terminal` and in an unbound window.
- Reset layout requires a confirm dialog ("Reset the saved layout for {context}?" — context name rendered as text).

## 6. Accessibility
Divider is a focusable `role="separator"` with `aria-orientation`, `aria-valuenow/min/max`; groups are `role="region"` with `aria-label` "Main group 1/2"; pop-out banner conveys PROD as text + colour (not colour only); focus ring from tokens; light + dark via tokens only (C1), no hard-coded hex/px.

## 7. Untrusted content rendering
Tab titles come from cluster object names — rendered as text, truncated with a title attribute, as the existing TabStrip. Toast text is static; the file's content and paths are never displayed.

## 8. Test & evidence mapping
UI tests (planner writes after the gate): `shellStore.split.test.ts` (split/unsplit/ratio/moveToGroup/cap), `layout.context.test.ts` (snapshot excludes inspector/unpinned/other-cluster tabs; restore never throws on hostile input), `MainSplit.test.tsx` (separator a11y + keyboard), `commands/layout.test.ts` (IDs, `agentAllowed:false`, no deep link), `App.layout.test.tsx` (load on bind, debounced save, seed adoption, disabled pop-out for session tabs, toasts). Evidence EVD-cs-31-N (deferred, DECISIONS #32): split H/V, pop-out window, re-dock, restart restore, corrupt-file toast, light + dark.

## 9. Out of scope / open questions
Out of scope: drag-and-drop, left zone, nested splits. The `[doc]` items of `docs/agent/ui-quality-checklist.md` were not self-checked in this pass — to be run at the design gate. Open questions: tasks.md Q4 (pinned pop-out not restored), Q7 (keybindings).
