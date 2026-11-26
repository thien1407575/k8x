/**
 * CS-44 (44-2): join Warning events to pods (design.md section 6). Pure.
 * Key = `${namespace}/${podName}`. Cluster text is returned verbatim (rendered as text only).
 */
export type WarningEvent = { reason: string; message: string; count: number };

const POD_OBJECT_PREFIX = "pod/";

export function podWarnings(
  columns: readonly { name: string }[],
  rows: readonly { namespace?: string | null; name: string; cells: readonly (string | null)[] }[],
): ReadonlyMap<string, WarningEvent> {
  const out = new Map<string, WarningEvent>();
  const index = (name: string): number => columns.findIndex((c) => c.name === name);
  const type = index("Type");
  const reason = index("Reason");
  const object = index("Object");
  const message = index("Message");
  if (type < 0 || reason < 0 || object < 0 || message < 0) return out;

  for (const row of rows) {
    const namespace = row.namespace;
    if (namespace === null || namespace === undefined || namespace === "") continue;
    const cellType = row.cells[type];
    const cellReason = row.cells[reason];
    const cellObject = row.cells[object];
    const cellMessage = row.cells[message];
    if (cellType !== "Warning") continue;
    if (cellReason == null || cellObject == null || cellMessage == null) continue;
    if (!cellObject.startsWith(POD_OBJECT_PREFIX)) continue;
    const pod = cellObject.slice(POD_OBJECT_PREFIX.length);
    if (pod === "") continue;
    const key = `${namespace}/${pod}`;
    const existing = out.get(key);
    if (existing === undefined) out.set(key, { reason: cellReason, message: cellMessage, count: 1 });
    else out.set(key, { ...existing, count: existing.count + 1 });
  }
  return out;
}
