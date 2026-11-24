/**
 * CS-34-1a — inspector width handle on the panel's LEFT edge
 * (cs-34-inspector-ux design.md §34-1a, ui-ux §2): `role=separator`
 * `aria-orientation=vertical`; ArrowLeft widens / ArrowRight narrows by 16 px;
 * double-click resets to 400. `onCommit` is the only write point.
 */
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import {
  INSPECTOR_WIDTH_DEFAULT,
  INSPECTOR_WIDTH_MAX,
  INSPECTOR_WIDTH_MIN,
  INSPECTOR_WIDTH_STEP,
  clampInspectorWidth,
} from "../../../lib/inspect/panelWidth";

export type InspectorResizeHandleProps = {
  width: number;
  /** Live (drag frame / key press), already clamped. */
  onResize: (width: number) => void;
  /** Pointer up, key up, double-click. */
  onCommit: (width: number) => void;
};

export default function InspectorResizeHandle(props: InspectorResizeHandleProps): ReactNode {
  const { width, onResize, onCommit } = props;
  const drag = useRef<{ startX: number; startWidth: number; last: number } | null>(null);
  const keyWidth = useRef<number | null>(null);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const base = keyWidth.current ?? width;
    const next = clampInspectorWidth(base + (e.key === "ArrowLeft" ? INSPECTOR_WIDTH_STEP : -INSPECTOR_WIDTH_STEP));
    keyWidth.current = next;
    onResize(next);
  };

  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const final = keyWidth.current ?? width;
    keyWidth.current = null;
    onCommit(final);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { startX: e.clientX, startWidth: width, last: width };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d === null) return;
    // Handle is on the left edge: dragging left widens the panel.
    const next = clampInspectorWidth(d.startWidth + (d.startX - e.clientX));
    d.last = next;
    onResize(next);
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d === null) return;
    drag.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    onCommit(d.last);
  };

  const reset = () => {
    onResize(INSPECTOR_WIDTH_DEFAULT);
    onCommit(INSPECTOR_WIDTH_DEFAULT);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize inspector"
      aria-valuemin={INSPECTOR_WIDTH_MIN}
      aria-valuemax={INSPECTOR_WIDTH_MAX}
      aria-valuenow={width}
      tabIndex={0}
      data-testid="inspector-resize-handle"
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={reset}
      className="absolute inset-y-0 left-0 z-10 w-1 cursor-col-resize bg-transparent hover:bg-accent/40 focus-visible:bg-accent/60"
    />
  );
}
