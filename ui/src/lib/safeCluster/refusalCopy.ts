/* eslint-disable @typescript-eslint/no-unused-vars -- CS-37 planner stub; the implementer removes this line. */
/**
 * CS-37 (37-3b): copy for a backend refusal (`IpcError` kind `safeCluster`)
 * and the terminal-closed notice (ui-ux.md sections 2(d), 2(f), 6). Never
 * echoes the error `.message`. Frozen interface: design.md section 5.
 * STUB; tests: refusalCopy.test.ts.
 */

export type SafeRefusalReason = "flagged" | "configInvalid" | "unavailable";

/** Banner text for a refused write. `contextName` is the cluster key only. */
export function refusalText(_contextName: string, _reason: SafeRefusalReason): string {
  throw new Error("cs-37: not implemented");
}

/** Notice shown in place of a terminal closed because its cluster became safe. */
export function terminalClosedNotice(_contextName: string): string {
  throw new Error("cs-37: not implemented");
}
