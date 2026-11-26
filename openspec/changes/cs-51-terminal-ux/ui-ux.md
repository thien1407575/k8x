# CS-51 — UI/UX: terminal panel

Visual reference: `mockup.html` in this directory (open as a file; the top "Mockup controls" bar and the "Notes" drawer are mockup chrome, not product). Tokens/chrome mirror `docs/vi/design/mockups/phase4-v1.html`. Fixture names are illustrative.

## 1. Mockup states to look at

| Section below | Mockup controls |
|---|---|
| §2 Available | State = Available, Tabs = One terminal |
| §2 Pin lost | State = Available · pin lost (+ Pin popover = Open) |
| §3 Unavailable, browser demo | State = Unavailable · browser demo |
| §3 Unavailable, safe cluster | State = Unavailable · safe cluster (context `prd-eu-1`, PRD badge) |
| §4 Tab labels | Tabs = Several (dark + light) |
| §5 Pin | State = Available, Pin popover = Open |

## 2. Available panel

Header row (34 px): `Local shell · namespace <ns>` on the left, the pin chip next, icon-only actions on the right (Restart shell, Close terminal — existing behaviour; each `aria-label` + tooltip, 24 px hit target, focus ring). Below: optional pin banner (existing), then the xterm host filling the rest. Background is `--bg` everywhere: no white area, no strip. Note the mockup header shows the shell program name; the real header omits it (proposal D4, OQ-1).

## 3. Unavailable states

One centred card (max 440 px) on `--bg`, replacing banner + host + About + exit bar. Icon tile, title (`--tb`, semibold), body, hint, optional action. `role="status"`; no retry button (it cannot succeed). The host is hidden, never visible behind the card.

- **Browser demo:** `no-desktop` icon, title "Terminal needs the k8x desktop app", body "This browser demo cannot start a shell on your machine. Nothing was started.", hint "You can still browse resources, read logs and view YAML here." The mockup's "Get the desktop app" link is **not** specced (no URL is ratified); see OQ in `tasks.md` if wanted.
- **Safe cluster (#55):** `lock` icon tile in the `--prod` tone, a pill naming the context (text node), title "Terminal is blocked on this cluster", body "Shells and terminals can run any command, so k8x does not open them on a safe cluster. Nothing was started.", hint "Browsing, logs and YAML view still work. To allow a terminal, remove this cluster from the safe list in settings.", text action "Open safe cluster settings" (opens Settings › Clusters; absent when no handler).

## 4. Tab labels

Two lines (CS-26 model): small kind line + main label.

- Local shell: `term` / `<namespace>` (`all namespaces` for `*`); second and later shells `<namespace> (2)`, `(3)`.
- Pod shell: `exec` / `<pod>/<container>`, duplicates `(k)`.
- Never the generic `Terminal` or a bare number while a shell is open. Full single-line title stays in `title` and the sr-only span (unchanged).
- Browser demo: a terminal tab shows the `no-desktop` icon; safe window: the existing tab lock. The tooltip names the reason.

## 5. Pin

- **Chip:** push-pin icon + words, never a bare glyph: `Pinned: checkout`; when lost: warn-toned `Pin lost` (colour + icon + text). 24 px high, focus ring, `aria-haspopup="dialog"`, `aria-expanded`.
- **Popover** (replaces "About terminal pinning"): context, namespace, status, the best-effort note, the list of `kubectl config` commands that still edit the kubeconfig file (in a `<details>`), the tools note. Escape / outside click / close button close it; focus returns to the chip.
- Only the kubeconfig/context pin. The tab keep-open pin and the dock pin are a different concept and never reuse the push-pin icon.

## 6. Accessibility

- Card: `role="status"`; title is a heading; icons `aria-hidden`.
- Chip and popover: names above; Escape closes; focus order header → chip → actions.
- Colour never carries state alone (lost pin has text + icon; the safe card has a lock + text).
- No motion beyond the existing caret; nothing new needs `prefers-reduced-motion`.

## 7. Copy and tokens

Copy lives in `lib/terminal/unavailableCopy.ts` and the existing `lib/terminal/pin.ts` (unchanged). Tokens: `--color-bg`, `--color-panel`, `--color-border`, `--color-muted`, `--color-faint`, `--color-warn`, `--color-prod`, `--color-accent`. No new token, no new colour; type scale only.
