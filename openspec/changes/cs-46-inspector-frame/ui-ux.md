# CS-46 — UI/UX

Visual reference: `docs/vi/design/mockups/phase4-v1.html` (ignore the top "Mockup controls" bar and the "Notes" drawer; fixture data is illustrative). Tokens: `ui/src/index.css` `@theme`; type scale only; no new colours.

## States to look at in the mockup

| Mockup state | Look at |
|---|---|
| Inspector=Deployment, tab Overview | eyebrow `Deployment · payments`, name once, badge, ONE ×, icon row + ⋯, one tablist |
| Inspector=Deployment, tab Topology / Events / Related | the tabs of a workload; Events shows a count |
| Inspector=Event | Overview + YAML only; actions: Copy message, View YAML |
| Inspector=Node, Role, Ingress | the tab set without Topology |
| switch kind while a tab other than Overview is selected | opens on Overview, no leftover content |

## Layout (frame)

1. **Eyebrow** (muted, type scale `xs`): kind colour square + `Kind · namespace`. Cluster-scoped: `Kind` only.
2. **Row 1:** name (`mono`, truncate with title tooltip), badge, Close (top right; Esc closes).
3. **Row 2:** icon action row, separators between groups (workload actions | common), then ⋯. Destructive items only in ⋯, styled destructive, last, after a divider.
4. **Row 3:** one tablist; selected tab has the accent underline; Events count as a small number.
5. **Body:** the tabpanel (scrolls); deleted banner and skeleton as today.

## Actions (#57)

Icon-only through `<Icon>`; each has `aria-label` and a tooltip; hit target ≥ 24 px; visible focus ring. Disabled actions stay visible with the reason in the tooltip and `aria-describedby` (#51 protected, #55 safe cluster). Text appears only in dialog confirm/cancel and the destructive confirm.

## Keyboard

Tabs: ←/→, Home, End (roving tab stop); Alt+1..9 selects tab n when the setting is on. Esc closes the Inspector (an open ⋯ menu closes first). Tab order: eyebrow is not focusable; name → actions → ⋯ → Close → tablist → body.

## Text

Words wrap at word boundaries (`break-words` + `min-w-0`). Only single unbroken tokens (image, label, hash, path) may break anywhere (`[overflow-wrap:anywhere]`). Never `break-all`.

## Links

Owner/related links are `accent` text buttons with an underline on hover and a visible focus ring; unresolved owners are plain text.

## Right-zone chrome

One visible close, in the frame. The tab strip keeps no × and no Pin button for the right zone (both stay in the tab's overflow menu); the dock header keeps Hide only. Bottom dock unchanged.

## Retarget

Selected tab resets to Overview; topology panel and copy status are discarded; the previous object's body is never shown, not even for one frame (skeleton until the new load).
