/**
 * CS-30 30-3 — CLI bar (frozen stub; the red tests are `CliBar.test.tsx`).
 * ui-ux.md §3–§6, design.md §4. The component renders nothing yet: the
 * implementer builds it. Props are frozen here (tasks.md Q24).
 */
import type { ReactElement } from "react";
import type { KindsState, PaletteRequest } from "../../lib/commands/palette";
import type { CommandId } from "../../lib/commands/registry";

/** Recalled entries kept in memory for the whole window session (not persisted). */
export const CLI_HISTORY_MAX = 20;

/** Test hook: forget the in-memory history. */
export function resetCliHistory(): void {
  // stub: the implementer clears the module-level history here
}

export type CliBarProps = {
  /** Discovery state, loaded by the caller (same type the palette uses). */
  kinds: KindsState;
  /** `registry.isEnabled(id)` — same meaning as `PaletteInput.isEnabled`. */
  isEnabled: (id: CommandId) => boolean;
  /** Run a resolved request (the caller dispatches it with source `palette`). */
  dispatch: (request: PaletteRequest) => void;
  /** Esc, or after a successful submit. The caller unmounts the bar. */
  onClose: () => void;
};

export const CliBar: (props: CliBarProps) => ReactElement | null = () => null;

export default CliBar;
