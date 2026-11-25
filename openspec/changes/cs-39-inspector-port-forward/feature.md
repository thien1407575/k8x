# CS-39 — Feature: port-forward from the pod Inspector

## User story

As a developer reading a pod's Inspector, I click the port I am looking at and get a forward to it on `127.0.0.1` at once (random free local port), or click the forward icon next to it to choose the local port in a popup — without going back to the grid. (Freelens-style, amendment 2026-11-25.)

## Behaviour

1. **Which ports are actionable.** In the Containers section, for each **main** container, each declared port with protocol `TCP` (or absent = TCP) has two controls side by side: the port chip `8080/TCP` (text) and a forward icon button; a port name (`http`) is shown as plain text before them. Init and ephemeral container ports stay plain text (the dialog only offers main-container ports, CS-11).
2. **Click the port text (quick forward).** Starts a forward to that remote port on a random free local port (`localPort 0`) immediately — no dialog. The chip shows `starting` (busy, further clicks ignored) and then, once registered, the active state. A failure (port cap, forbidden, mock mode "needs the desktop app", …) shows as one inline alert line after the controls, using the same error text as the dialog; the next attempt clears it.
3. **Click the forward icon (popup).** The Port-forward dialog opens (non-modal, anchored under the icon button), with that port's radio already checked. Local port stays empty = any free port. Enter = Start, Esc = Cancel, exactly as CS-11.
4. **Success of the popup.** The dialog closes; focus returns to the same icon button; the chip now shows the active state.
5. **Active state.** If this window already forwards `<this pod>:<port>` (same cluster + namespace + pod + remote port), the chip shows `127.0.0.1:<local>` with a status dot and its accessible name says it is active. Clicking the chip opens the forwards list (the statusbar badge's list) — it never starts a duplicate. The icon button stays available (second local port; backend cap unchanged).
6. **Not actionable.**
   - UDP / SCTP port: both controls `aria-disabled`, visible reason "Only TCP ports can be forwarded".
   - Pod phase is not `Running`: all port controls `aria-disabled`, visible reason "Pod is not running" (once per container).
   - Pod deleted (Inspector deleted state): `aria-disabled`, reason "The pod was deleted".
7. **Safe cluster:** unchanged — port-forward is allowed (CS-37); neither control is gated.
8. **Errors:** quick-forward errors appear inline (item 2); popup start errors appear in the dialog exactly as in CS-11.
9. **No connection:** the Inspector does not render port controls when the window has no connected cluster (App omits both callbacks, like Shell/Logs); the ports stay plain text.

## States

| State | Chip | Icon button |
|---|---|---|
| TCP, pod Running, not forwarded | enabled; click = forward now | enabled; click = dialog |
| Quick forward pending | `starting` (busy) | enabled |
| TCP, forwarded by this window | active (local address), click opens the forwards list | enabled; click = dialog |
| Quick forward failed | enabled + inline alert | enabled |
| UDP / SCTP | `aria-disabled` + reason | `aria-disabled` |
| Pod not Running | `aria-disabled` + reason | `aria-disabled` |
| Pod deleted | `aria-disabled` + reason | `aria-disabled` |
| Init / ephemeral container port | plain text (as today) | — |
| No callbacks (no cluster) | plain text (as today) | — |

## Out of scope

Forwarding to a container-specific socket (the backend forwards to the pod), custom bind address, stopping a forward from the Inspector (use the list), Service ports (CS-25), new command ids.

## Acceptance (maps to red tests)

`PortForwardDialog.preselected.test.tsx`, `InspectorView.portForward.test.tsx`, `Icon.portForward.test.tsx` — see tasks.md.
