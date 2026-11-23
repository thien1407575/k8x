/**
 * CS-34-1a — inspector width handle on the panel's LEFT edge
 * (cs-34-inspector-ux design.md §34-1a, ui-ux §2): `role=separator`
 * `aria-orientation=vertical`; ArrowLeft widens / ArrowRight narrows by 16 px;
 * double-click resets to 400. `onCommit` is the only write point.
 *
 * STUB (planner, [red]): rendering is the implementer's.
 */
import type { ReactNode } from "react";

export type InspectorResizeHandleProps = {
  width: number;
  /** Live (drag frame / key press), already clamped. */
  onResize: (width: number) => void;
  /** Pointer up, key up, double-click. */
  onCommit: (width: number) => void;
};

export default function InspectorResizeHandle(props: InspectorResizeHandleProps): ReactNode {
  void props;
  return null;
}
