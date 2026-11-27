# cs-38-icon-actions — UI/UX

Follows `docs/vi/design/ui-shell.md` and `docs/vi/design/ui-quality.md`; tokens from `ui/src/index.css` (`@theme`, `k8x-light`). Visual reference: `mockup.html` (single file, offline, fake data example.com / 10.0.x.x; toggle Before / After and dark / light at the top).

## 1. Placement

No new surface. Controls stay exactly where they are; only their face changes. Entry points, shortcuts and command ids are unchanged.

## 2. Mockup

`mockup.html` shows four areas Before / After:

1. Inspector header (Pod): Shell, Copy name, Refresh, More, Close.
2. Resource table row: Logs row action; row toolbar Delete… / Scale… / Restart… (icon + text), Copy as kubectl, Wide, Refresh.
3. Logs toolbar: Previous container, Follow, Wrap, Timestamps, Regex, Restart, Prev/Next match; Load older and the new-lines pill stay text.
4. Helm panel: Refresh, Open in editor; Uninstall… / Rollback… / Retry stay text.

ASCII, Inspector header:

```
Before: [ Pod  web-0 ]        [Shell] [Copy name] [Refresh] [⋯] [×]
After:  [ Pod  web-0 ]                  [>_]  [copy]  [↻]   [⋯] [×]   (24 px squares, tooltips)
```

## 3. Components

| Component (file) | Data source | Responsibility |
|---|---|---|
| `icons/IconButton.tsx` | props only (`icon`, `label`, `shortcut?`, `text?`, `safe?`) | the one action-button primitive (design section 3) |
| `icons/Icon.tsx` | `ICON_NAMES` (38 names) | decorative glyphs |
| existing components (design 4.1) | unchanged | pass `label`, keep handlers |

## 4. States

| State | Look | Notes |
|---|---|---|
| rest | `text-muted`, 1 px `border-border`, `bg-panel`, 24 x 24, icon 14 px | |
| hover | `text-fg`, `border-border2` | |
| focus-visible | 2 px `ring-accent` | never `outline: none` without the ring |
| pressed (`aria-pressed`) | accent text, `border-accent` | Follow, Wrap, Timestamps, Regex, Wide, Density |
| disabled (native) | 50 % opacity, `not-allowed` | existing reason text beside it |
| safe-gated | dashed border, 60 % opacity | reason line + live region as in CS-37 |
| busy (Refresh) | `aria-busy`, icon spins unless reduced motion | reduced motion removes the spin, keeps `aria-busy` |
| loading / empty / error | unchanged | Retry stays text |

Icon + text variant (Delete…, Scale…, Restart…, Port-forward header): `h-6 px-2`, icon 14 px, 4 px gap, text `text-xs`.

## 5. Interaction

- **Mouse:** click as today. Tooltip: native `title`, shown by the platform after its hover delay (about 0.5-1 s); text = label (+ ` (shortcut)`).
- **Keyboard:** tab order unchanged (DOM order unchanged); Enter and Space activate; focus shows the 2 px ring. Native `title` does not appear on keyboard focus (OQ-3); the name is still announced by screen readers. Shortcuts keep working through the command registry; the shortcut text is in the tooltip and in `aria-keyshortcuts` where it is today.
- **Toggles:** `aria-pressed`, constant name.
- **Gated (safe cluster):** focusable, click announces "Safe cluster: read-only." only.

## 6. Accessibility

- Name = old visible text (spec "Accessible names are preserved"); icons are `aria-hidden`; one name per control, no duplicated "Copy" labels (rows use `Copy {key}`).
- Colour is never the only carrier: pressed state also uses `aria-pressed` and a border; status icons keep their text where the status carries meaning.
- Contrast: icon colour `text-muted` on `bg-panel` is checked for 3:1 non-text contrast in dark and `k8x-light` (tokens from cs-ui-q1); hover `text-fg` is higher. Verify with the mockup toggle.
- **High contrast / forced colours:** `currentColor` icons and token borders follow system colours; the focus ring maps to `Highlight`; disabled never relies on opacity alone (dashed border for gated, `not-allowed` cursor for native).
- **200% zoom / 400% reflow:** the 24 px target becomes 48 device px; toolbars use `flex-wrap`, never clip or overlap; no horizontal scroll introduced by the header (check in the mockup with the zoom control).
- **Pointer size:** 24 px meets WCAG 2.2 SC 2.5.8 (minimum); 4 px spacing between adjacent controls.

## 7. Untrusted content rendering

`label` and `title` may contain cluster names (`Logs of container {name}`): React attribute text only, never HTML; the browser truncates the tooltip.

## 8. Test & evidence mapping

| Area | Test | Evidence (deferred until demo, #32) |
|---|---|---|
| primitive | `IconButton.test.tsx` | EVD-cs-38-1 Inspector header before/after, dark + light |
| icons | `Icon.cs38.test.tsx` | EVD-cs-38-2 icon sheet (all 38) |
| shell, lists, inspector rows, port-forward | `iconActions.test.tsx` | EVD-cs-38-3 row + toolbar; EVD-cs-38-4 Logs toolbar; EVD-cs-38-5 Helm; EVD-cs-38-6 200% zoom Inspector header |

## 9. Out of scope / open questions

Out of scope: see `feature.md` section 8. Open: OQ-1 (Scale…/Restart… text) and OQ-3 (keyboard-focus tooltip) in `tasks.md`. Deviations from the `[doc]` checklist: none known; the native-title keyboard gap is OQ-3.
