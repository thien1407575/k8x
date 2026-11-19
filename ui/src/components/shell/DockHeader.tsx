/**
 * CS-26-6 - panel header buttons (ui-ux.md "Panels"). FROZEN STUB (planner):
 * props are final, the body is a placeholder.
 *
 * Contract the implementer fulfils (pinned by `Dock.test.tsx`):
 * - root `<div data-testid="dock-header-<dock>">` holding two real buttons;
 * - Pin toggle `data-testid="dock-pin-<dock>"`, `aria-pressed={pinned}`,
 *   `aria-label` = `Unpin <label>` when pinned, else `Pin <label>`;
 * - Hide button `data-testid="dock-hide-<dock>"`, `aria-label="Hide <label>"`;
 * - icons are SVG with `aria-hidden` (DECISIONS #36), no emoji/glyph text.
 */
import type { DockId } from "../../lib/shell/dock";

export type DockHeaderProps = {
  dock: DockId;
  /** Panel name used in aria-labels: "Resources" | "Terminal · Logs" | "Inspector". */
  label: string;
  pinned: boolean;
  onTogglePin: () => void;
  onHide: () => void;
};

export default function DockHeader(props: DockHeaderProps) {
  void props;
  return <div />;
}
