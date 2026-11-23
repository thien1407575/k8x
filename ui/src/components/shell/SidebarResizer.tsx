/**
 * CS-H9 (openspec/changes/cs-h9-gear-sidebar-resize D3) — the resize edge of
 * the expanded resource sidebar. Modelled on MainSplit's divider: a focusable
 * vertical `separator` (arrows / Home / End) that also follows a pointer drag.
 * Layout only: the width lives in App.tsx (in-session state).
 */
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

export const SIDEBAR_WIDTH_MIN = 180;
export const SIDEBAR_WIDTH_MAX = 480;
/** The previous fixed `w-58` width. */
export const SIDEBAR_WIDTH_DEFAULT = 232;
/** One arrow step, in px. */
const STEP = 16;

export function clampSidebarWidth(width: number): number {
  return Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, Math.round(width)));
}

export type SidebarResizerProps = {
  width: number;
  /** Receives an already-clamped width. */
  onWidthChange: (width: number) => void;
};

export default function SidebarResizer({ width, onWidthChange }: SidebarResizerProps): ReactNode {
  /** Active drag: pointer id, start x and start width. */
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    let next: number;
    switch (event.key) {
      case "ArrowRight":
        next = width + STEP;
        break;
      case "ArrowLeft":
        next = width - STEP;
        break;
      case "Home":
        next = SIDEBAR_WIDTH_MIN;
        break;
      case "End":
        next = SIDEBAR_WIDTH_MAX;
        break;
      default:
        return; // unhandled key: do not consume it
    }
    event.preventDefault();
    onWidthChange(clampSidebarWidth(next));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    drag.current = { id: event.pointerId, x: event.clientX, width };
    const target = event.currentTarget;
    if (typeof target.setPointerCapture === "function") {
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // Capture is best effort; the drag still works while the pointer stays on the edge.
      }
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    if (d === null || d.id !== event.pointerId) return;
    onWidthChange(clampSidebarWidth(d.width + (event.clientX - d.x)));
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    if (d === null || d.id !== event.pointerId) return;
    drag.current = null;
    const target = event.currentTarget;
    if (typeof target.hasPointerCapture === "function" && target.hasPointerCapture(event.pointerId)) {
      target.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={SIDEBAR_WIDTH_MIN}
      aria-valuemax={SIDEBAR_WIDTH_MAX}
      aria-valuenow={width}
      tabIndex={0}
      data-testid="sidebar-resizer"
      title="Drag to resize (double-click to reset)"
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={() => onWidthChange(SIDEBAR_WIDTH_DEFAULT)}
      className="w-1 shrink-0 cursor-col-resize touch-none select-none bg-transparent outline-none hover:bg-accent/40 focus-visible:bg-accent"
    />
  );
}
