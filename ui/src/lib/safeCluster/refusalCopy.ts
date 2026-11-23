/**
 * CS-37 (37-3a/b): copy for a backend refusal (`IpcError` kind `safeCluster`)
 * and the terminal-closed notice (ui-ux.md sections 2(d), 2(f), 6). Never
 * echoes the error `.message`. Frozen interface: design.md section 5;
 * tests: refusalCopy.test.ts.
 */

export type SafeRefusalReason = "flagged" | "configInvalid" | "unavailable";

const MAX_NAME_CHARS = 120;
// eslint-disable-next-line no-control-regex -- stripping control characters is the point.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;

/** Cluster names are data: drop control characters and cap the length. */
function cleanName(name: string): string {
  const stripped = name.replace(CONTROL_CHARS, "");
  const chars = Array.from(stripped);
  return chars.length > MAX_NAME_CHARS ? `${chars.slice(0, MAX_NAME_CHARS).join("")}…` : stripped;
}

/** Banner text for a refused write. `contextName` is the cluster key only. */
export function refusalText(contextName: string, reason: SafeRefusalReason): string {
  const name = cleanName(contextName);
  switch (reason) {
    case "flagged":
      return `Refused: ${name} is a safe cluster (read-only). Nothing was sent to the cluster.`;
    case "configInvalid":
      return `Refused: ${name} is read-only because the safe cluster settings in settings.json are invalid. Nothing was sent to the cluster.`;
    case "unavailable":
      return `Refused: ${name} is read-only because its safe cluster state is not available yet. Nothing was sent to the cluster.`;
  }
}

/** Notice shown in place of a terminal closed because its cluster became safe. */
export function terminalClosedNotice(contextName: string): string {
  return `Terminal closed: ${cleanName(contextName)} is now a safe cluster (read-only). Pod shells for this cluster were closed too.`;
}
