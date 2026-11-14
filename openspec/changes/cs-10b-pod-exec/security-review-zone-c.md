# Security review — cs-10b-2 pod exec UI (Zone C)

Reviewer: security-reviewer subagent (static review of `ff0bf85..1a8933c`, ui/). **Verdict: APPROVE.**

## Verified
- **I3 (must-check from the Zone B review):** `execContainers` keeps `kind === "main"` only, so init and ephemeral containers are excluded. PodExecPicker re-checks the selection before confirming. The App opens the shell directly only when there is exactly one main container. Tests: podExec.test.ts and PodExecPicker.test.tsx, using init and ephemeral fixtures.
- **Output path:**
  - Exec output reaches the screen only through xterm (no innerHTML) and is not logged.
  - OSC 8 activation stays a no-op, and there is no title handler.
  - Credit is acked in the `term.write` callback (CS-10a M1).
  - A `disposed` guard is in place, and no events are delivered after `close()` or a failed open.
- **Commands and agents:**
  - `resource.shell` is `agentAllowed:false` and `mutating:true`; the agent path is refused before args are read.
  - `s` works only with table focus on the selected row. The Inspector button works only while a cluster is pinned.
  - The row lookup uses `getElementById`, so no selector is built from names.
- **Request:** carries only clusterId, namespace, pod, container, the `sh|bash` enum, cols and rows. clusterId is the pinned cluster, so there is no context switch. There is no free-text shell input. The flow is cancelled when the pin changes or the cluster disconnects.
- **Cleanup and errors:**
  - Unmount closes the session, including an open still in flight.
  - The exit banner follows R2 and the shellNotFound text follows R1.
  - Cluster names are shown as text nodes only.
- **Deps:** no new deps. The only `style` values are numeric positions.
- **Test ruling `1a8933c`:** only the `s` "not available yet" assertion was removed, which design §4.2 requires. The `y` and Shift+F assertions are kept.

## Findings
- **LOW-1 (fixed by the spec owner in this commit):** a stale exit event from a previous cycle (Reopen) could set the exit banner on the new cycle. The `onEvent` callback now returns early when `disposed`.
- **LOW-2 (follow-up):** add an App-level test that `s` on a selected pod row calls `podContainers`, and that an init-only pod shows the R5 notice and creates no exec tab.
- **Residual:** `exit.reason` and IpcError text are rendered verbatim as text nodes. This relies on the approved 10b-1 backend emitting bounded tokens.
