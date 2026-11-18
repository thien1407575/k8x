# CS-26 - Group colours (7 sidebar groups) + two-line tab titles + user palette setting

> Maintainer request (2026-11-18), verbatim: "tao muốn phần hiển thị phân tab dễ hiểu hơn, trong menu resouce từng loại có 1 màu riêng để phân biệt. phần title trên tab hiển thị cùng màu đó.phần title chia ra 2 tên resource hiển thị chính, tên kiển resource hiển thị nhỏ ở trên có thể viết tắt hoặc chỉ hiện thị 1 phần"
>
> Maintainer spec change (2026-11-18), verbatim: "chỉ chia 7 màu cho 7 loại tab giống như trên menu resource, bảng màu cho phép user thay đổi trong setting"
>
> Design APPROVED by the maintainer 2026-11-18, verbatim: "thiết kế đã oke" (after mockup v3 https://claude.ai/artifact/TSfF4GbMPJkNeH2VqfbtNS). Relayed to the planner by the coordinator agent.
>
> Base: `ai/cc/p1-integration` (`027f015`). Branch `ai/cc/cs-26-kind-colors`, worktree `k8x-wt/cs-26`.

## Why

The tab strip shows one grey line (`Inspector · obj/apps/v1/deployments@api`, `Pods · checkout`). With many tabs the kind and the object are hard to tell apart, and the sidebar rows (CS-21) are monochrome. The maintainer wants a colour per resource category in the sidebar, the same colour on the tab, a two-line tab title (object name large, kind small above it), and - after the spec change - exactly 7 colours = the 7 sidebar groups, with the palette user-editable in Settings.

## What changes (rulings R-26-1..4, APPROVED 2026-11-18)

1. **R-26-1** 7 colour slots = the 7 `tree.ts` groups (cluster, workloads, config, network, storage, access, custom). Tokens `--color-group-<id>` (+ `--color-group-neutral` for tool tabs) in `index.css`, dark + light, AA on all 4 surfaces. One lookup (`navGroupOf` in `tree.ts`), no copy.
2. **R-26-2** The tab's small line stays the kind short name (`pod`, `deploy`, `svc`, `cm`, `sec`; CRD plural truncated to 7 chars + `…`). Sidebar items get a 6px dot in the group colour.
3. **R-26-3** New setting `workbench.groupColors` (Zone A, `k8x-config`): object with optional keys = the 7 group ids, values strict `#rrggbb`; unknown key / bad value rejected; absent = theme default; one override serves both themes. The UI writes only validated values as inline `--color-group-<id>` on `<html>`.
4. **R-26-4** Settings "Tab colors" section: 7 rows (group name + swatch + native colour input + per-row reset), read-only aware, live via `config-changed`.

## Out of scope

Per-theme overrides; contrast checking of user colours (OQ-26-10); per-kind colours (superseded by R-26-1); breadcrumb colouring; the single-line `activityTitle` (stays - used for `title`, aria-labels and many frozen tests); MCP exposure of the key.

## Zones

| Path | Zone |
|---|---|
| `crates/k8x-config/**` | **A** (slice 26-0) |
| `crates/k8x-core/tests/wire_settings.rs` (pin only) | B (test pin, planner-written) |
| `ui/src/**` (incl. regenerated `bindings.ts`) | C |

No new dependency. `ui/package.json` / lockfile untouched.

## Slices

| Slice | Content | Zone | Implementer |
|---|---|---|---|
| 26-0 | `workbench.groupColors` in `k8x-config` + `just gen-types` + UI wire tail (`isSettingsSnapshot`, mock store, `isHexColor`/`isGroupColors`) | **A** | Claude Opus writes; Claude Fable 5.2 security review (DECISIONS #41) |
| 26-1 | group tokens in `index.css` + `navGroupOf` + `kindMeta.ts` + `tabTitle.ts` | C | cheap model / Sonnet |
| 26-2 | Sidebar dot + TabStrip two-line coloured title | C | cheap model / Sonnet |
| 26-3 | Settings "Tab colors" section + live apply (`applyGroupColors`, App wiring) | C | cheap model / Sonnet |

Order: 26-0 -> 26-1 -> 26-2 -> 26-3 (26-1/26-2 do not depend on 26-0 and may run first if the Zone A queue is busy; 26-3 needs both 26-0 and 26-1).
