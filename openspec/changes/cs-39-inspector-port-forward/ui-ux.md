# CS-39 — UI/UX: quick forward + popup in the pod Inspector

Mockup: `mockup.html` (single file, clickable: port text quick-forward, forward icon → dialog preselected, starting / active / error / UDP states, theme toggle). Tokens are the real k8x dark/light tokens (same set as the CS-37 mockup); fake data only (`example.com`, `10.0.x.x`).

Amendment 2026-11-25 (maintainer, Freelens-style): click the port **text** → forward at once to a random free local port, no dialog; click the separate **forward icon button** → the dialog opens preselected to choose.

## 1. Layout

Inside each container card of the Containers section the existing line `Ports http 8080/TCP, metrics 9090/TCP, dns 53/UDP` becomes a flex-wrap row; per TCP port of a main container, two controls side by side:

```
Ports  http [8080/TCP][PF]  metrics [9090/TCP][PF]  dns [53/UDP][PF] Only TCP ports can be forwarded
```
(`PF` = the `port-forward` `<Icon>`; never a text glyph — `noGlyphIcons.test.ts`.)

- **Port chip** (left): compact chip, `mono` text `8080/TCP`, 1px border (`border-border`), `hover:text-accent`, `px-1.5 py-0.5`, min hit area 24px, `focus-visible` ring (accent), pointer cursor. No icon inside. Same height as the Logs/Shell buttons on the card.
- **Forward icon button** (right, touching the chip): icon-only square, 1px border, min 24×24px, `hover:text-accent`, `focus-visible` ring. Tooltip = accessible name (#57).
- Port name (if declared) is plain muted text before the chip, so the accessible names do not repeat it.
- **Starting chip**: text stays, a subtle `opacity-70` + `cursor-progress` (no spinner, no motion), `aria-busy="true"`.
- **Active chip**: `status-dot` icon in `text-ok`, border `border-ok/40`, text `8080/TCP 127.0.0.1:50123`. Not colour alone: text + dot + aria-label. The icon button stays enabled next to it (second local port).
- **Error**: after the chip/icon pair, one inline `text-err` line (`role="alert"`), e.g. `AddrInUse — local port is already in use`; wraps within the row; cleared by the next attempt.
- **Disabled** (chip and icon button both): `aria-disabled` styling (`opacity-50`, `cursor-not-allowed`), reason text in `text-muted` right after the pair (UDP/SCTP) or once at the end of the Ports row (pod not running / deleted).

## 2. States (every state)

| State | Chip | Icon button | Click chip | Click icon |
|---|---|---|---|---|
| Enabled (TCP) | text, muted border; name `Forward 8080/TCP of container api to a free local port` | icon; name `Port-forward 8080/TCP of container api` | forward now, `localPort 0`, no dialog | open dialog, preselected |
| Hover / focus | text → accent; focus ring | same | — | — |
| Starting | dimmed, `aria-busy`, `data-state=starting` | enabled | ignored | open dialog |
| Started | → Active (same node) | enabled | — | — |
| Active | ok dot + `127.0.0.1:<local>`; name `Forward 8080/TCP of container api: active on 127.0.0.1:50123, open forwards` | enabled (add another local port) | open forwards list (never a new forward) | open dialog |
| Start failed | back to enabled + inline red alert text | enabled | retry (alert cleared) | open dialog |
| UDP / SCTP | dimmed + reason text | dimmed, `aria-disabled` | nothing | nothing |
| Pod not Running | dimmed + `Pod is not running` | dimmed | nothing | nothing |
| Pod deleted | dimmed + `The pod was deleted` (card already dimmed + inert) | dimmed | nothing | nothing |
| Safe cluster | **same as enabled** (allowed, CS-37) | same | forward now | open dialog |
| No cluster connection (neither handler) | plain text (no controls) | — | — | — |
| Init / ephemeral port | plain text | — | — | — |

## 3. Dialog (existing PortForwardDialog, preselected; opened by the forward icon button only)

- Opens under the clicked **icon button** (`pfFlowAnchor`: below the trigger, flips above near the bottom, clamped to the window; the Inspector dock is on the right so the 320px panel shifts left).
- Skeleton while `describePod` resolves, then the radio of the port is checked and focused; `other:` free entry otherwise (port prefilled when the port is not declared).
- Local port empty ("any free port"); footer `Active forwards (n)` link as CS-11; Cancel / Start. No visual change to the dialog itself.

## 4. Keyboard & a11y

- Per port, two tab stops in DOM order: chip, then icon button; both after Logs/Shell, before Env; Enter/Space activate.
- Dialog: Enter = Start, Esc = Cancel, focus lands on the checked radio; on Cancel/success focus returns to the **icon button** that opened it (same DOM node, also when the chip flips to `active`).
- Quick-forward: focus stays on the chip; `aria-busy` while pending; an error is announced by `role="alert"`; success is announced by the label change (active name) — no extra live region.
- `aria-disabled` (not `disabled`) so disabled controls stay focusable and announce their reason through `aria-describedby` (the same reason span for both).
- Colour is never the only carrier (active = dot + address text; disabled = reason text; error = text).
- Hit target ≥ 24px; `title` tooltip = accessible name (#57); no motion.

## 5. Copy

| Where | Text |
|---|---|
| Chip name / tooltip | `Forward <port>/<PROTO> of container <container> to a free local port` |
| Chip active name | `Forward <port>/<PROTO> of container <container>: active on 127.0.0.1:<local>, open forwards` |
| Icon button name / tooltip | `Port-forward <port>/<PROTO> of container <container>` |
| UDP/SCTP reason | `Only TCP ports can be forwarded` |
| Not running | `Pod is not running` |
| Deleted | `The pod was deleted` |
| Start error | the dialog's start-error text (k8s ⇒ `reason — hint`, else `message`, fallback `The forward could not be started.`) |

## 6. Icon

`port-forward`: arrow entering a bracket (`M2 8h7M6 4.5 9.5 8 6 11.5` + `M12.5 3v10`), 1.5 stroke, round caps, `currentColor` — consistent with the `arrow-*` icons. Shared with CS-38 (it lists "port-forward" among icons to add); whichever change lands first defines it, the other reuses it. It now appears only on the icon button, not in the chip.
