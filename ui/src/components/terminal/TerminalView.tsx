/**
 * TerminalView (CS-10a, Zone C) — body of a `terminal` activity: an xterm.js
 * terminal attached to a local shell pinned (best-effort) to the activity's
 * context + namespace. Frozen contract: openspec/changes/cs-10a-local-shell/
 * design.md §4 + §4.2 (test ids, copy, lifecycle).
 *
 * Lifecycle (implementer):
 *   - mount ⇒ `openTerminal({ contextName: activity.clusterId, namespace:
 *     activity.namespace === "*" ? null : activity.namespace, cols, rows })`
 *     (size from the fit addon; 80×24 when unknown) ⇒ `onSession(id, sid)`;
 *   - events go through `reduceTerminalEvent`; `write` ⇒ `term.write`,
 *     `ack > 0` ⇒ `session.ack(ack)`; exit ⇒ `onSession(id, null)` + exit
 *     banner `Shell exited (code N)` + Reopen (`terminal-reopen`);
 *   - xterm `onData` ⇒ `session.write`; fit on resize/visible ⇒
 *     `session.resize`;
 *   - unmount ⇒ `session.close()` (closing/moving the tab ends the shell —
 *     design §8 Q8) and `term.dispose()`;
 *   - open failure ⇒ error banner (`terminal-error`) with the message as
 *     text; mock mode shows `TERMINAL_NEEDS_DESKTOP`.
 * Banner/copy is rendered as React text only — never HTML. xterm theme from
 * CSS tokens; no WebGL addon.
 *
 * STUB (`[red]` commit): renders the empty root only.
 */
import type { ReactElement } from "react";
import type { Activity } from "../../lib/shell/activity";

export type TerminalViewProps = {
  activity: Activity;
  visible: boolean;
  onSession: (activityId: string, sessionId: string | null) => void;
};

export function TerminalView(props: TerminalViewProps): ReactElement {
  void props;
  return <section className="terminal-view" data-testid="terminal-view" />;
}

export default TerminalView;
