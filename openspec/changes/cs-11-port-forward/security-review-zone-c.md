# Security review — cs-11-2 port-forward UI (Zone C)

Reviewer: security-reviewer subagent (static review of `410f8cb..e80ef79`, ui/). **Verdict: APPROVE.**

## Verified
- No existing acceptance test was edited. Only three new implementer test files were added (Badge, Dialog, List).
- `resource.portForward`:
  - `agentAllowed:false`, `mutating:true`, `when: clusterConnected`; the registry refuses agent callers before the handler runs.
  - Shift+F needs `tableFocus` and goes through `rowActionForKey` on the selected row.
  - Nothing is forwarded until the user presses Start.
- The start request carries exactly clusterId (the window's pinned cluster), namespace, pod, remotePort and localPort, with no host/address/context field. If the cluster changes, a late describe result is dropped and the dialog closes.
- Port parsing:
  - Input is trimmed and must be digits only.
  - Remote port: 1–65535. Local port: 0, or 1024–65535.
  - Suggestions come only from declared TCP ports of main containers.
- Rendering:
  - Cluster names render as text nodes; there is no innerHTML or console logging.
  - Copy uses only `127.0.0.1:<localPort>`.
- Lifecycle:
  - `stop` is idempotent, there is one Channel per forward, and a duplicate or early `ended` event is safe.
  - The list is scoped to the window and polls once per second only while open.
  - The badge is hidden at 0 (R4 test).
  - The dialog is inline and non-modal (R2), and Esc returns focus.
- No new deps, no style injection.

## Findings
- **LOW-1 (follow-up):** the error body shows the IpcError message or `reason — hint` verbatim, as a text node and as ui-ux §2.4 specifies. Its safety relies on the approved 11-1 static errors. Optional: map errors by kind to static text.
- **LOW-2 (fixed by the spec owner in this commit):** Stop did nothing for a backend-listed forward without a local handle (e.g. after a webview reload). It now calls `stopPortForwardById` (`port_forward_stop`) directly.
- **LOW-3 (accepted):** there is no unmount cleanup of handles, and ended rows of the old cluster stay until Dismiss. The backend ends those forwards on window close or cluster disconnect.
