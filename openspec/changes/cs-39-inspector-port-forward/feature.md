# CS-39 — Feature: port-forward from the pod Inspector

## User story

As a developer reading a pod's Inspector, I click the port I am looking at and get a forward to it on `127.0.0.1`, without going back to the grid.

## Behaviour

1. **Which ports are actionable.** In the Containers section, for each **main** container, each declared port with protocol `TCP` (or absent = TCP) is a button: icon + `8080/TCP`; a port name (`http`) is shown as plain text before the button. Init and ephemeral container ports stay plain text (the dialog only offers main-container ports, CS-11).
2. **Click.** The Port-forward dialog opens (non-modal, anchored under the button), with that port's radio already checked. Local port stays empty = any free port. Enter = Start, Esc = Cancel, exactly as CS-11.
3. **Success.** The dialog closes; focus returns to the same port button, which now shows the active state.
4. **Active state.** If this window already forwards `<this pod>:<port>` (same cluster + namespace + pod + remote port), the button shows `127.0.0.1:<local>` with a status dot and its accessible name says it is active. Clicking it opens the forwards list (the statusbar badge's list) — it never starts a duplicate.
5. **Not actionable.**
   - UDP / SCTP port: `aria-disabled`, visible reason "Only TCP ports can be forwarded".
   - Pod phase is not `Running`: all port buttons `aria-disabled`, visible reason "Pod is not running" (once per container).
   - Pod deleted (Inspector deleted state): `aria-disabled`, reason "The pod was deleted".
6. **Safe cluster:** unchanged — port-forward is allowed (CS-37).
7. **Errors:** every start error (port in use, forbidden, 8-forward cap, mock mode "needs the desktop app") appears in the dialog exactly as in CS-11; nothing new.
8. **No connection:** the Inspector does not render port buttons when the window has no connected cluster (App omits the callback, like Shell/Logs); the ports stay plain text.

## States

| State | Port control |
|---|---|
| TCP, pod Running, not forwarded | enabled button |
| TCP, forwarded by this window | active button (local address), click opens the forwards list |
| UDP / SCTP | `aria-disabled` + reason |
| Pod not Running | `aria-disabled` + reason |
| Pod deleted | `aria-disabled` + reason |
| Init / ephemeral container port | plain text (as today) |
| No callback (no cluster) | plain text (as today) |

## Out of scope

Forwarding to a container-specific socket (the backend forwards to the pod), custom bind address, stopping a forward from the Inspector (use the list), Service ports (CS-25), new command ids.

## Acceptance (maps to red tests)

`PortForwardDialog.preselected.test.tsx`, `InspectorView.portForward.test.tsx`, `Icon.portForward.test.tsx` — see tasks.md.
