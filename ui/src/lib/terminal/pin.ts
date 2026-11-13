/**
 * Pin banner + "About terminal pinning" copy (CS-10a, Zone C, pure; MUST
 * 8/10). Frozen copy: openspec/changes/cs-10a-local-shell/design.md §4
 * (banner table). The pin is BEST-EFFORT — copy must never say the
 * terminal is isolated/sandboxed.
 *
 * Rules (implementer):
 *   - `PIN_BEST_EFFORT_NOTE` says "best-effort" and that the window context
 *     is unaffected by commands in the terminal;
 *   - `PIN_USER_FILE_COMMANDS` lists, as `kubectl config …` strings, the
 *     commands that still edit the user's kubeconfig: `set-context`,
 *     `set-credentials`, `rename-context`, `unset current-context` (drops
 *     the pin);
 *   - `PIN_TOOLS_NOTE`: kubectl verified; helm and k9s expected to work;
 *     other clients (e.g. the Python client) untested; kubectx fails closed
 *     with multiple kubeconfig files; credentials typed with
 *     `set-credentials` stay in the overlay until the session ends and may
 *     be captured by backups.
 *
 * STUB (`[red]` commit).
 */
import type { TerminalPin } from "./ipc";

export type PinBanner = { tone: "warning" | "info"; title: string; detail: string };

export const PIN_BEST_EFFORT_NOTE: string = "";
export const PIN_USER_FILE_COMMANDS: readonly string[] = [];
export const PIN_TOOLS_NOTE: string = "";

/** `applied` / `null` ⇒ `null` (no banner). */
export function pinBanner(status: TerminalPin | null): PinBanner | null {
  void status;
  return null;
}
