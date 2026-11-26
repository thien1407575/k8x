/**
 * CS-44 (44-2) STUB — planner-owned signature, implementer replaces the body.
 * Join Warning events to pods (design.md section 6). Tests: podWarnings.test.ts.
 */
export type WarningEvent = { reason: string; message: string; count: number };

export function podWarnings(
  _columns: readonly { name: string }[],
  _rows: readonly { namespace?: string | null; name: string; cells: readonly (string | null)[] }[],
): ReadonlyMap<string, WarningEvent> {
  throw new Error("CS-44 44-2: podWarnings not implemented");
}
