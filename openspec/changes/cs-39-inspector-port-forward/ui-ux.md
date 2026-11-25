# CS-39 — UI/UX: port buttons in the pod Inspector

Mockup: `mockup.html` (single file, clickable: port buttons, dialog preselected, active and UDP states, theme toggle). Tokens are the real k8x dark/light tokens (same set as the CS-37 mockup); fake data only (`example.com`, `10.0.x.x`).

## 1. Layout

Inside each container card of the Containers section the existing line `Ports http 8080/TCP, metrics 9090/TCP, dns 53/UDP` becomes a flex-wrap row:

```
Ports  http [PF 8080/TCP]  metrics [PF 9090/TCP]  dns [PF 53/UDP] Only TCP ports can be forwarded
```
(`PF` = the `port-forward` `<Icon>`; never a text glyph — `noGlyphIcons.test.ts`.)

- Button: compact chip, `mono` text, 1px border (`border-border`), `hover:text-accent`, `px-1.5 py-0.5`, min hit area 24px, `focus-visible` ring (accent). Same height as the Logs/Shell buttons on the card.
- Port name (if declared) is plain muted text before the chip, so the accessible name does not repeat it.
- Active chip: `status-dot` icon in `text-ok`, border `border-ok/40`, trailing mono text `127.0.0.1:50123`. Not colour alone: text + dot + aria-label.
- Disabled chip: `aria-disabled` styling (`opacity-50`, `cursor-not-allowed`), reason text in `text-muted` right after the chip (UDP/SCTP) or once at the end of the Ports row (pod not running / deleted).

## 2. States (every state)

| State | Visual | Name / tooltip | Click |
|---|---|---|---|
| Enabled (TCP) | chip, muted border | `Port-forward 8080/TCP of container api` | open dialog, preselected |
| Hover / focus | text → accent; focus ring | same | — |
| Active | ok dot + `127.0.0.1:<local>` | `…: active on 127.0.0.1:50123, open forwards` | open forwards list |
| UDP / SCTP | dimmed + reason text | `Port-forward 53/UDP of container api` (+ described by reason) | nothing |
| Pod not Running | all chips dimmed + `Pod is not running` | as enabled | nothing |
| Pod deleted | chips dimmed + `The pod was deleted` (card already dimmed + inert) | as enabled | nothing |
| Safe cluster | **same as enabled** (allowed, CS-37) | same | open dialog |
| No cluster connection | plain text (no buttons) | — | — |
| Init / ephemeral port | plain text | — | — |

## 3. Dialog (existing PortForwardDialog, preselected)

- Opens under the clicked chip (`pfFlowAnchor`: below the trigger, flips above near the bottom, clamped to the window; the Inspector dock is on the right so the 320px panel shifts left).
- Skeleton while `describePod` resolves, then the radio of the clicked port is checked and focused; `other:` free entry otherwise (port prefilled when the port is not declared).
- Local port empty ("any free port"); footer `Active forwards (n)` link as CS-11; Cancel / Start. No visual change to the dialog itself.

## 4. Keyboard & a11y

- Chips are in the natural tab order of the card (after Logs/Shell, before Env); Enter/Space activate.
- Dialog: Enter = Start, Esc = Cancel, focus lands on the checked radio; on Cancel/success focus returns to the clicked chip (same DOM node, also when it flips to `active`).
- `aria-disabled` (not `disabled`) so disabled chips stay focusable and announce their reason through `aria-describedby`.
- Colour is never the only carrier (active = dot + address text; disabled = reason text).
- Hit target ≥ 24px; `title` tooltip = accessible name (#57); no motion.

## 5. Copy

| Where | Text |
|---|---|
| Tooltip / name | `Port-forward <port>/<PROTO> of container <container>` |
| Active name | `Port-forward <port>/<PROTO> of container <container>: active on 127.0.0.1:<local>, open forwards` |
| UDP/SCTP reason | `Only TCP ports can be forwarded` |
| Not running | `Pod is not running` |
| Deleted | `The pod was deleted` |

## 6. Icon

`port-forward`: arrow entering a bracket (`M2 8h7M6 4.5 9.5 8 6 11.5` + `M12.5 3v10`), 1.5 stroke, round caps, `currentColor` — consistent with the `arrow-*` icons. Shared with CS-38 (it lists "port-forward" among icons to add); whichever change lands first defines it, the other reuses it.
