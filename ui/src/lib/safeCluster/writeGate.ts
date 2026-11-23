/* eslint-disable @typescript-eslint/no-unused-vars -- CS-37 planner stub; the implementer removes this line. */
/**
 * CS-37 (37-3a/b): one gate for every write control in the UI (ui-ux.md
 * section 2(c)). The backend guard is the authority; this only disables and
 * explains. Frozen interface: design.md section 5. STUB; tests: writeGate.test.ts.
 */

/** Every write-capable UI action (design.md section 5 table). */
export type WriteAction =
  | "edit"
  | "apply"
  | "delete"
  | "scale"
  | "restart"
  | "rollback"
  | "cordon"
  | "drain"
  | "helmMutation"
  | "podExec"
  | "terminal"
  | "bulk";

/** Reason line shown next to a disabled control (one string, everywhere). */
export const SAFE_REASON = "Safe cluster: read-only. Turn off in Settings › Clusters";
/** Live-region text when a disabled control is activated. */
export const SAFE_ANNOUNCE = "Safe cluster: read-only.";

export type WriteGate = { disabled: false } | { disabled: true; reason: string };

/** Gate for `action` on a cluster whose effective flag is `safe`. */
export function writeGate(_safe: boolean, _action: WriteAction): WriteGate {
  throw new Error("cs-37: not implemented");
}
