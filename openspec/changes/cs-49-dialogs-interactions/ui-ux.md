# CS-49 — UI/UX

Visual reference: `docs/vi/design/mockups/phase4-v1.html`. The "Mockup controls" bar and the Notes drawer are mockup chrome — do not build them. Fixture names are illustrative.

## 1. Scrim — mockup: any Dialog state
Full-viewport dim behind the dialog; the app is visibly darker (`bg-scrim/50`: 50 % of `#000000` dark / `#0f1720` light). Dialog panel keeps `bg-panel`, `border`, `shadow-lg`. Click on the scrim does not close (unchanged).

## 2. Scale — mockup: Dialog=Scale, steps 1 and 2
- Title `Scale Workload`; subtitle `Deployment <name> in namespace <ns> on context <ctx>` (name in `mono`).
- Step 1: label `Replicas (0–1000)`, `[−] [ 3 ] [+]` — number field with two icon-only buttons (24 px targets, aria-labels `Decrease replicas` / `Increase replicas`, tooltip = label, focus ring). Invalid text keeps the existing warn message. Buttons: Cancel, **Review** (accent, disabled until valid).
- Step 2: dry-run result, summary + blast lines (unchanged copy), **Scale** / **Scale to 0** (destructive tone at 0). No typed phrase.
- The mockup's diff block and rollout-stuck banner are product ideas for later; not in this CS.

## 3. Restart — mockup: Dialog=Restart, steps 1 and 2
- Title `Restart Workload`. Step 1: one paragraph (rollout strategy; `restartedAt` annotation, shown as `mono` chip text). Buttons: Cancel, **Review** (focus here).
- Step 2: summary + blast lines, buttons Cancel, **Restart** (accent). Same skeleton while preparing as Scale.

## 4. Delete — mockup: Dialog=Delete ns
Unchanged flow: typed `delete`, destructive **Delete** button, variant A/B/C copy from CS-28. (Mockup lists resource counts; counts are a backend/preview matter, not CS-49.)

## 5. Error — mockup: Dialog=Desktop-only error
Error alert as today. Footer: **Close** only. A retryable error (409/429/5xx) footer: Close + **Retry** (accent).

## 6. Row menu — mockup: row ⋯ menu (Deployments row)
- Opens under the ⋯ button, right-aligned; clamped to the viewport (use `placePopover`; flip above near the bottom).
- Items with icons, rows ≥ 24 px. A disabled item is dimmed and shows a muted second line with the reason; it ignores clicks but stays focusable (`aria-disabled`).
- Delete: error colour text/icon, separated by a rule, last.
- Keyboard: unchanged (ArrowUp/Down, Esc, Enter); focus starts on the first enabled item.

## 7. Port-forward — mockup: n/a (v1 shows only the menu item)
- Pod Inspector: `Ports  http 8080/TCP [→|icon]`. Text is plain; the icon button (aria-label `Port-forward 8080/TCP of container <c>`) is the only start control. Active forward: text becomes `127.0.0.1:<port>` link to the forwards list.
- Popover/dialog: appears adjacent to the trigger, never over the Inspector header, never cut at the right edge; max height scrolls inside.
- Service Inspector: icon per port row; no header button.

## 8. States and a11y
- Focus: dialog traps Tab; Esc closes; popover returns focus to its trigger (caller).
- All new icon buttons: `aria-label` + tooltip, ≥ 24 px, visible focus ring (#57).
- Colour is never the only signal (icon + text on errors, destructive item has the trash icon).
