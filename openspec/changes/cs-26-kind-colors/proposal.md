# CS-26 - Group colours, two-line tabs, tab/inspector pin, Terminal button, panel pin

> Maintainer request (2026-11-18), verbatim: "tao muốn phần hiển thị phân tab dễ hiểu hơn, trong menu resouce từng loại có 1 màu riêng để phân biệt. phần title trên tab hiển thị cùng màu đó.phần title chia ra 2 tên resource hiển thị chính, tên kiển resource hiển thị nhỏ ở trên có thể viết tắt hoặc chỉ hiện thị 1 phần"
>
> Maintainer spec change (2026-11-18), verbatim: "chỉ chia 7 màu cho 7 loại tab giống như trên menu resource, bảng màu cho phép user thay đổi trong setting"
>
> Design APPROVED by the maintainer 2026-11-18, verbatim: "thiết kế đã oke" (after mockup v3 https://claude.ai/artifact/TSfF4GbMPJkNeH2VqfbtNS). Relayed to the planner by the coordinator agent.
>
> Mockup v7 APPROVED by the maintainer 2026-11-19, verbatim: "duyệt v7 và #45". v7 adds the features below (R-26-5..9): Terminal button, main-tab preview/pin, Inspector preview/pin, per-panel pin settings. Earlier requests: "chưa có button mở terminal", "cho thêm tính năng pin tab giúp user mở cùng lúc nhiều tab cho 1 resource", "phần inspector chỉ các tab inspector  được pin mới giữ lại". Full text: `feature.md`; behaviour/a11y: `ui-ux.md`; mockup: `mockup.html`.
>
> Base: `ai/cc/p1-integration` (`027f015`). Branch `ai/cc/cs-26-kind-colors`, worktree `k8x-wt/cs-26`.

## Why

The tab strip shows one grey line (`Inspector · obj/apps/v1/deployments@api`, `Pods · checkout`). With many tabs the kind and the object are hard to tell apart, and the sidebar rows (CS-21) are monochrome. The maintainer wants a colour per resource category in the sidebar, the same colour on the tab, a two-line tab title (object name large, kind small above it), and - after the spec change - exactly 7 colours = the 7 sidebar groups, with the palette user-editable in Settings.

## What changes (rulings R-26-1..4, APPROVED 2026-11-18)

1. **R-26-1** 7 colour slots = the 7 `tree.ts` groups (cluster, workloads, config, network, storage, access, custom). Tokens `--color-group-<id>` (+ `--color-group-neutral` for tool tabs) in `index.css`, dark + light, AA on all 4 surfaces. One lookup (`navGroupOf` in `tree.ts`), no copy.
2. **R-26-2** The tab's small line stays the kind short name (`pod`, `deploy`, `svc`, `cm`, `sec`; CRD plural truncated to 7 chars + `…`). Sidebar items get a 6px dot in the group colour.
3. **R-26-3** New setting `workbench.groupColors` (Zone A, `k8x-config`): object with optional keys = the 7 group ids, values strict `#rrggbb`; unknown key / bad value rejected; absent = theme default; one override serves both themes. The UI writes only validated values as inline `--color-group-<id>` on `<html>`.
4. **R-26-4** Settings "Tab colors" section: 7 rows (group name + swatch + native colour input + per-row reset), read-only aware, live via `config-changed`.

5. **R-26-5/6/7** Preview + pinned tabs in the main and right (Inspector) zones: one italic preview tab replaced by the next open, pin keeps a tab, a pinned resource can be opened again as a second tab (main), Inspector reopen switches, Inspector pins are not persisted.
6. **R-26-8** `Terminal` titlebar button + `workbench.newTerminal` (opens a new bottom-panel shell each time; agents refused).
7. **R-26-9** Pin / auto-hide for the three panels, persisted in `workbench.sideBar.pinned`, `workbench.panel.pinned`, `workbench.auxBar.pinned` (Zone A, slice 26-0b).

## Out of scope

Tab tear-off / open in new window (P2-4; disabled menu entry only); the CS-27 "cluster name once" fix shown in mockup v7; persisting Inspector pin; drag-reorder of tabs.

(Colour-specific exclusions:)

Per-theme overrides; contrast checking of user colours (OQ-26-10); per-kind colours (superseded by R-26-1); breadcrumb colouring; the single-line `activityTitle` (stays - used for `title`, aria-labels and many frozen tests); MCP exposure of the key.

## Zones

| Path | Zone |
|---|---|
| `crates/k8x-config/**` | **A** (slices 26-0, 26-0b; `zones.toml` `crates/k8x-config/*`) |
| `crates/k8x-core/tests/wire_settings.rs` (pin only) | B (test pin, planner-written) |
| `ui/src/**` (incl. regenerated `bindings.ts`) | C (26-1..26-6; `ui/` is not in `zones.toml`) |

No new dependency. `ui/package.json` / lockfile untouched.

## Slices

| Slice | Content | Zone | Implementer |
|---|---|---|---|
| 26-0 | `workbench.groupColors` in `k8x-config` + `just gen-types` + UI wire tail (`isSettingsSnapshot`, mock store, `isHexColor`/`isGroupColors`) | **A** | Claude Opus writes; Claude Fable 5.2 security review (DECISIONS #41) |
| 26-1 | group tokens in `index.css` + `navGroupOf` + `kindMeta.ts` + `tabTitle.ts` | C | cheap model / Sonnet |
| 26-2 | Sidebar dot + TabStrip two-line coloured title | C | cheap model / Sonnet |
| 26-3 | Settings "Tab colors" section + live apply (`applyGroupColors`, App wiring) | C | cheap model / Sonnet |
| 26-0b | `workbench.{sideBar,panel,auxBar}.pinned` booleans in `k8x-config` + `just gen-types` + UI wire tail (8 value keys) | **A** | Claude Opus writes; Claude Fable 5.2 security review (DECISIONS #41) |
| 26-4 | Preview/pin model (`shellStore`, `layout`), `TabStrip` pin + Duplicate + menu, Sidebar Ctrl/middle-click, App open paths (sidebar + Inspector) | C | Sonnet (state logic) |
| 26-5 | `Terminal` titlebar button + `workbench.newTerminal` + chord | C | cheap model / Sonnet |
| 26-6 | Panel pin / auto-hide UI (rails, headers, overlay), reads 26-0b settings | C | Sonnet |

Order: 26-0 -> 26-0b -> 26-1 -> 26-2 -> 26-3 -> 26-4 -> 26-5 -> 26-6 (26-4 and 26-5 are independent of the colour slices except that they edit `TabStrip.tsx` / `App.tsx` after 26-2/26-3 - run them after those to avoid conflicts; 26-6 needs 26-0b and 26-2; lanes per DECISIONS #46: Zone A lane = 26-0, 26-0b; UI lane = the rest)

Original colour order note: 26-0 -> 26-1 -> 26-2 -> 26-3 (26-1/26-2 do not depend on 26-0 and may run first if the Zone A queue is busy; 26-3 needs both 26-0 and 26-1).
