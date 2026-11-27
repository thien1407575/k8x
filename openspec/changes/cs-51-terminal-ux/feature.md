# CS-51 — Feature: terminal panel UX

## 1. Problem
On the browser demo and on a safe cluster the terminal panel shows a red banner, a white area with a blue caret and a black strip. Every shell tab is labelled `term` / `Terminal`. The context pin has no visible, named control.

## 2. Users and flows
- **Demo/browser user:** opens a terminal tab → sees one calm card explaining that a shell needs the desktop app, and what still works.
- **Operator on a prod/prd (safe) cluster:** opens a terminal → sees that terminals are blocked by the safe-cluster policy, the cluster name, and a way to the settings.
- **Operator with several shells:** tells tabs apart at a glance (`term checkout`, `term checkout (2)`, `exec api-7d9f6c/app`).
- **Operator checking where kubectl points:** reads `Pinned: <namespace>` in the header, opens it for the best-effort caveats, notices `Pin lost` without reading a banner.

## 3. Behaviour
See `specs/terminal-ux/spec.md` (requirements and scenarios) and `design.md` §2–§5.

## 4. States
| State | Panel | Tab |
|---|---|---|
| Available | header + chip + xterm | `term` + namespace |
| Pin lost | chip `Pin lost` + existing banner | unchanged |
| Unavailable · browser | card (no-desktop) | no-desktop icon |
| Unavailable · safe | card (lock + cluster) | existing lock |
| Generic open failure | existing error banner (+ Reopen path) | unchanged |
| Shell exited | existing exit banner + Reopen | unchanged |

## 5. Non-goals
Terminal behaviour (PTY, links, command chips), shell name on the wire, a new pin concept, retry for unavailable states, a desktop-app download link, changing the dock/tab keep-open pin.

## 6. Rules kept
#55 shell and terminal blocked on a safe cluster (UI states it; backend still refuses); #34 no agent can switch context (no new command); #36/#57 no new dependency, internal `<Icon>`, icon-only actions with label + tooltip; "never log terminal data" unchanged.

## 7. Metrics / done when
Demo and safe-cluster panels show no white area and no black strip in dark and light; tab labels are unique and meaningful for ≥ 3 shells; the pin is identified by words, not a glyph. Verified by the acceptance tests and the manual check in `tasks.md`; screenshot evidence deferred (#32).
