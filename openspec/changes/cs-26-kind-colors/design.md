# cs-26-kind-colors - Kind colours + two-line tab titles

- Zone: C (UI only; verified against `zones.toml`: no Zone A/B path touched)
- Implementer: claude/sonnet or opencode/<cheap-model> (26-1 and 26-2); no Opus/Fable needed
- New dependencies: NONE
- Mockup: https://claude.ai/artifact/TSfF4GbMPJkNeH2VqfbtNS (v2, aligned with this design; Opus provisional ruling R-26-0: accept OQ-26-1..8 recommendations, pending maintainer)

## Context

CS-21 added the resource sidebar (`Sidebar.tsx`, tree from `lib/nav/tree.ts`); CS-18a the tab strip (`TabStrip.tsx`, titles from `activityTitle`). Maintainer 2026-11-18 asked for per-kind colour in the sidebar, the same colour on tab titles, and a two-line title (name main, kind small above). Colours are theme tokens (PRINCIPLES C1: no hex outside `@theme` / the light override block). Contrast policy of `index.css.test.ts`: every text token >= 4.5:1 on bg/bg2/panel/panel2 in both themes.

## Open questions (planner recommendations; Opus rules provisionally, maintainer ratifies)

- **OQ-26-1 Palette granularity.** The maintainer says "mỗi loại 1 màu riêng", but ~45 built-in kinds cannot all have distinct, AA-legible hues. Recommended: 12 curated hue slots for the built-in kinds (a headline kind gets its own slot; closely related kinds share their owner's slot - ReplicaSet with Deployment, Endpoints/EndpointSlices with Service, PV/StorageClass with PVC, IngressClass/NetworkPolicy with Ingress, Role/RoleBinding/ServiceAccount together, Node/Namespace/Event together, Quota/LimitRange/HPA/PDB/webhooks... with ConfigMap) + 4 slots (13..16) for custom resources chosen by FNV-1a hash of the API group (same group = same colour, never collides with a built-in) + one neutral token for tool tabs. Alternative rejected: pure per-group (7 hues) - clearer structure but Deployment and Pod would look identical, which contradicts the request. Frozen mapping table (slot -> kinds) is in `kindMeta.ts`; the 5 headline kinds (Pod, Deployment, Service, ConfigMap, Secret) MUST be pairwise distinct (test).
- **OQ-26-2 Hues + contrast.** Recommended hue order (spread so adjacent slots differ strongly): pod 210 (blue), deployment 145 (green), statefulset 280 (violet), daemonset 30 (orange), job/cronjob 175 (teal), service 330 (pink), ingress 55 (yellow-olive), configmap 195 (cyan), secret 5 (red-coral), pvc/pv 100 (lime), rbac 250 (indigo), cluster 15->80 (brown/sand); custom 13..16 = 300, 120, 350, 230. Implementer picks the hex per theme (dark: lightness ~65-72%, light: ~28-38%) and MUST verify with `kindColors.css.test.ts` (>= 4.5:1 on 4 surfaces, pairwise distinct). Colour is never the only signal: the text label (short kind) and the full `title`/aria name stay.
- **OQ-26-3 Short label table + truncation.** Built-in = kubectl short name where it is readable, else a fixed word: pod, deploy, ds, sts, rs, job, cj, cm, sec, svc, ep, epslice, ing, ingclass, netpol, pvc, pv, sc, sa, role, crole, rb, crb, node, ns, ev, quota, limits, hpa, pdb, pc, rtc, lease, mwc, vwc, crd (`po` rejected - cryptic; `sec` is not a kubectl name but is the maintainer's example). Anything not in the table (CRDs): the lowercase plural resource truncated to `SHORT_KIND_MAX` = 8 chars, i.e. first 7 + `…` (`certificates` -> `certifi…`). Full kind stays in `title`, aria and the sr-only title.
- **OQ-26-4 What the lines are.** Resource object tabs (inspector, yaml of an object): small = short kind, main = object name. List tabs (Pods, Resources): small = short kind, main = namespace (`all namespaces` for `*`, existing wording). Logs: small `logs`, main = pod name (prefix `pod/` stripped). Terminal: `term` / target or `Terminal`. Other tools (settings, overview, sessions, topology): `app` / label. Tool tabs use the neutral `--color-kind-tool` (a calm muted blue-grey, still AA). Main name is truncated by CSS (`truncate`, `max-w-52`), full text in the tooltip; no JS truncation.
- **OQ-26-5 How colour is applied.** Sidebar: 6px round dot before the label (`aria-hidden`), row text colours unchanged (active row keeps its accent left border). Tab: small kind line text in the kind colour (bold-ish, uppercase NOT used - keeps abbreviations like `cm`/`sec` readable), name line in `fg` (active) / `muted` (inactive); active tab additionally has a 2px top bar in the kind colour and `bg2`; inactive tabs have no bar (identity comes from the kind-line colour). Hover/focus rules of CS-18a unchanged. Applied via inline `style={{ color: "var(--color-kind-N)" }}` / `backgroundColor`, plus `data-kind-color="--color-kind-N"` for tests (jsdom does not resolve `var()` reliably).
- **OQ-26-6 Setting.** None in this CS. The palette is fixed per theme; a "colour kinds on/off" or custom palette setting is a follow-up if asked.
- **OQ-26-7 (planner) Frozen tests that read tab text.** `TabStrip.test.tsx` and several `App.*.test.tsx` assert `textContent` contains `Pods · checkout` and accessible names such as `Close Pods · checkout`. Recommended: keep `title`, aria-labels and an `sr-only` span with the full `activityTitle` inside the tab button; the visible two lines are `aria-hidden`. Then no frozen test changes and no integrity-ack. If the implementer finds a frozen test that still breaks, STOP and escalate (do not edit it).
- **OQ-26-8 (planner) Tab height.** Two lines make the strip ~10px taller; `text-2xs` kind line + `text-xs` name line, tab `py-0.5`. The strip already wraps (`flex-wrap`); no layout test pins its height (verified by grep for `h-` on `tabstrip`). Acceptable.

## Frozen interfaces (do not change signatures)

```ts
// ui/src/lib/nav/kindMeta.ts
export const KIND_SLOT_COUNT = 16;
export const SHORT_KIND_MAX = 8;
export type KindMeta = { slot: number; colorVar: string; short: string; label: string };
export function kindMetaOfGvr(gvr: string): KindMeta;            // "v1/pods", "apps/v1/deployments", CRD gvr; "???" -> slot 0 neutral, never throws
export function toolKindMeta(kind: ActivityKind): KindMeta;      // always slot 0, "--color-kind-tool"
export function shortenKind(text: string, max?: number): string; // lowercase; > max -> first (max-1) + "…"

// ui/src/lib/shell/tabTitle.ts
export type TabTitleParts = { kindShort: string; name: string; colorVar: string };
export function tabTitleParts(activity: Activity): TabTitleParts;
```

`activityTitle`, `TabStripProps` and `SidebarProps` are unchanged.

### Tokens (index.css)

`--color-kind-1 .. --color-kind-16` and `--color-kind-tool` in `@theme` (dark) AND in `:root[data-theme="k8x-light"]` (the CS-ui-q1 test pins light keys == dark keys). `colorVar` = `--color-kind-${slot}` for slot >= 1.

### DOM contract (additive)

- Sidebar item `<li data-testid="nav-item-<id>">` gets `data-kind-color="<colorVar>"` and contains `<span data-testid="nav-kind-dot" aria-hidden="true">` (no text) before the label. Pods item uses gvr `v1/pods`; an item with `target.type === "resource"` uses `target.gvr`. Group header rows have no dot.
- Tab `<button role="tab">` gets `data-kind-color="<colorVar>"` and `data-active="true"` when selected (absent otherwise); inside, in order: `<span data-testid="tab-kind">{kindShort}</span>`, `<span data-testid="tab-name">{name}</span>` (both inside an `aria-hidden` wrapper), an `sr-only` span with the full `activityTitle`, then the existing `tab-context` / `tab-stale` / `tab-pinned` markers. `title`, close/menu aria-labels, roving tabindex, keyboard, menu: unchanged (CS-18a).

## Security / threat model (Zone C - lightweight)

Tab names, namespaces, object names and CRD plurals are cluster data: rendered as text nodes only (no HTML, no `dangerouslySetInnerHTML`, no style injection - the only inline style values are `var(--color-kind-<int>)` built from an integer slot). The hash for CRDs is over the API group and only selects an integer in 13..16. No IPC, no new capability, no logging.

## Tests (acceptance, committed red by the planner)

- `ui/src/lib/nav/kindMeta.test.ts`, `ui/src/lib/shell/tabTitle.test.ts` - pure model (26-1).
- `ui/src/kindColors.css.test.ts` - tokens exist in both themes, distinct, AA on 4 surfaces (26-1).
- `ui/src/components/shell/Sidebar.kind.test.tsx`, `TabStrip.kind.test.tsx` - DOM contract (26-2).

## Evidence plan (docs/agent/04-evidence.md)

- EVD-cs-26-1: web-demo screenshot (VITE_K8X_DEMO=1), dark: sidebar + tab strip with Pod/Deployment/Service/ConfigMap/Secret/CRD/terminal tabs, one active, one long name truncated.
- EVD-cs-26-2: same in light.
- Capture method: manual on the web demo (no cluster). Deferred to the first demo per DECISIONS #32 (batched maintainer review).
