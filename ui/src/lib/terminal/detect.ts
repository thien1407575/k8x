/**
 * CS-30 30-3 — pure chip derivation (frozen stub; the red tests are
 * `detect.test.ts`). openspec/changes/cs-30-terminal-ui/design.md §4.
 * The body is a placeholder: the implementer replaces it.
 */
import type { DetectedIntent_Serialize as DetectedIntent } from "../bindings";
import type { TerminalPin } from "./ipc";

export type ChipTarget =
  | { kind: "list"; resource: string; namespace: string | null /* null = all */; selector: string | null }
  | { kind: "object"; resource: string; namespace: string | null; name: string }
  | {
      kind: "logs";
      resource: string;
      namespace: string | null;
      name: string | null;
      selector: string | null;
      container: string | null;
    };

/** `label` = the visible chip text (`Open in Workloads|Inspector|Logs`). */
export type TerminalChip = { id: number; label: string; target: ChipTarget };

/** `null` unless `pin?.state === "applied"` (see tasks.md Q20 for the `id` parameter). */
export const chipFor: (
  intent: DetectedIntent,
  pin: TerminalPin | null,
  pinnedNamespace: string | null,
  id: number,
) => TerminalChip | null = () => {
  throw new Error("CS-30 30-3: chipFor is not implemented");
};
