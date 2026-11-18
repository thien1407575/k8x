# CS-26 - Mau theo loai resource (sidebar) + tieu de tab 2 dong

> Maintainer request (2026-11-18), verbatim: "tao muốn phần hiển thị phân tab dễ hiểu hơn, trong menu resouce từng loại có 1 màu riêng để phân biệt. phần title trên tab hiển thị cùng màu đó.phần title chia ra 2 tên resource hiển thị chính, tên kiển resource hiển thị nhỏ ở trên có thể viết tắt hoặc chỉ hiện thị 1 phần"
> Base: `ai/cc/p1-integration` (`027f015`). Branch `ai/cc/cs-26-kind-colors`, worktree `k8x-wt/cs-26`.

## Why

The tab strip shows one grey line (`Inspector · obj/apps/v1/deployments@api`, `Pods · checkout`). With many tabs the kind and the object are hard to tell apart, and the sidebar rows (CS-21) are monochrome. The maintainer wants each resource kind to have its own colour in the sidebar, the same colour on the tab, and a two-line tab title: object name large, kind small above it (abbreviated or truncated).

## What changes

1. A pure module `kindMeta` maps a gvr key to a colour slot, a CSS token and a short kind label (kubectl short names; truncated plural for CRDs).
2. 17 new colour tokens (`--color-kind-1..16`, `--color-kind-tool`) in `index.css`, dark + light, AA contrast on all four surfaces.
3. Sidebar item rows get a coloured dot (decorative, label text unchanged).
4. TabStrip tabs render two lines (`tab-kind` small coloured text above `tab-name`) plus an accent bar on the active tab; non-resource tabs (logs, terminal, settings...) use a neutral tool colour.
5. Pure `tabTitleParts(activity)` builds the two lines.

## Out of scope

User setting for colours (none in this CS - OQ-26-6); per-user palettes; breadcrumb colouring; the single-line `activityTitle` (stays - used for `title`, aria-labels, and by many frozen tests); any backend / IPC / Zone A or B file.

## Zone

Zone C only. Verified against `zones.toml`: every touched path (`ui/src/components/shell/*`, `ui/src/lib/nav/*`, `ui/src/lib/shell/*`, `ui/src/index.css`, `openspec/**`) matches neither `zone_a` nor `zone_b` (only `ui/package.json` and `ui/pnpm-lock.yaml` are Zone B and are not touched). No new dependency.

## Slices

| Slice | Content | Zone | Implementer |
|---|---|---|---|
| 26-1 | tokens in `index.css` + `kindMeta.ts` + `tabTitle.ts` (red: `kindMeta.test.ts`, `tabTitle.test.ts`, `kindColors.css.test.ts`) | C | cheap model / Sonnet |
| 26-2 | Sidebar dot + TabStrip two-line title (red: `Sidebar.kind.test.tsx`, `TabStrip.kind.test.tsx`) | C | cheap model / Sonnet |
| 26-3 (optional) | web-demo screenshots (light + dark) as evidence | C | Sonnet |

Mockup: https://claude.ai/artifact/TSfF4GbMPJkNeH2VqfbtNS (v2, aligned with this design; Opus provisional ruling R-26-0: accept OQ-26-1..8 recommendations, pending maintainer)
