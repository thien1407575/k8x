# cs-ui-q3-design-refresh — UI/UX

> Visual source: `docs/vi/design/mockups/design-refresh-v1.html` (fake data, real tokens, both themes).
> Rules: `docs/vi/design/ui-quality.md`. This file lists only what differs from the current build.

## 1. Pods list

```
Pods  128   • Live · updated 3s ago                     [filter........] [ns v]
[All 128] [Running 120] [Pending 3] [Failed 5]                    <- own row, tokens only
---------------------------------------------------------------------------
[] Name                    Namespace   Status              Restarts     Age
[] api-7d9f-abcde          shop        • Running                  0      3d
[] worker-5c4-xk2lp        shop        • CrashLoopBackOff         7     12m    (status + 7 in err colour)
```

- Header: title, count, live state. No `Pods · namespace: X` line for one namespace.
- Row actions (Logs, menu) at the row end: 60 % opacity at rest, 100 % on hover, selection or focus-within.
- No row tint. The `err` class stays on the row for tests and future use.

## 2. Generic resource tables

Same status rule as Pods: only `warn` and `err` tones are coloured.

## 3. Top bar and sidebar

- Context picker: native select, no border, no fill; `hover:bg-panel`; focus ring; height at least 24 px.
- Sidebar Helm row: same left padding and gap as a group header, no left border; active state is `bg-panel2`.

## 4. Inspector

```
api-7d9f-abcde-with-a-long-generated-suffix-that-wraps-on-to-a-
second-line                                                  [x]
• Running   shop
[Overview] [YAML] [Events] [Logs]
---------------------------------------------------------------
app                         <- container name, regular mono
image  registry.example.com/shop/api:1.4.2
---------------------------------------------------------------
sidecar
```

## 5. States

| Element | Rest | Hover | Focus-visible | Selected row | Disabled |
|---|---|---|---|---|---|
| Ghost icon button | no border, no fill | `bg-panel` | 2 px accent ring | n/a | existing disabled style |
| Row action | 60 % opacity | 100 % | 100 % + ring | 100 % | existing |
| Context picker | no border, no fill | `bg-panel` | 2 px accent ring | n/a | existing |
| Live state | muted text + dot | n/a | n/a | n/a | warn/err/info tone when abnormal |

Loading, empty and error states of the lists and the Inspector are unchanged.

## 6. Accessibility

- Status: dot + text, never colour alone. Restart count in error colour is redundant with the number itself.
- Focus ring unchanged; ghost buttons add `focus-visible:ring-2`.
- Pointer targets at least 24 px (`min-h-hit`, `min-w-hit`).
- Row actions are never `opacity-0` and never `tabindex=-1`.
- Reduced-motion block unchanged.
- Text tokens at least 4.5:1 on bg, bg2, panel and panel2 in both themes; focus ring and scrollbar thumb at least 3:1.
- The idle bulk hint stays in the accessibility tree (`sr-only`).

## 7. Deviations from the mockup

- Rest opacity of row actions is 60 %, not 40 % (a 40 % control falls below 3:1).
- Live state keeps `updated Ns ago`; the mockup shows bare `Live`.
- The mockup's single cluster-name placement, wider layout fixes and scrollbars are not in this change (follow-up).
