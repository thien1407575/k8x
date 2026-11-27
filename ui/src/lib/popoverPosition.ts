/**
 * placePopover (CS-49 design §4.1) — pure viewport maths for a `position: fixed` popover.
 * The popover is never clipped and never leaves the viewport margin.
 */
export type PopoverRect = { left: number; top: number; right: number; bottom: number };
export type PopoverSize = { width: number; height: number };
export type PopoverPlacement = {
  left: number;
  top: number;
  placement: "below" | "above";
  maxHeight: number;
};

const GAP = 4;

export function placePopover(
  anchor: PopoverRect,
  size: PopoverSize,
  viewport: PopoverSize,
  margin = 8,
): PopoverPlacement {
  const maxLeft = viewport.width - size.width - margin;
  const left = Math.max(margin, Math.min(anchor.left, maxLeft));

  const spaceBelow = viewport.height - (anchor.bottom + GAP) - margin;
  const spaceAbove = anchor.top - GAP - margin;

  if (size.height > viewport.height - 2 * margin) {
    return {
      left,
      top: margin,
      placement: spaceAbove > spaceBelow ? "above" : "below",
      maxHeight: viewport.height - 2 * margin,
    };
  }
  if (size.height <= spaceBelow) {
    return { left, top: anchor.bottom + GAP, placement: "below", maxHeight: spaceBelow };
  }
  if (size.height <= spaceAbove) {
    return { left, top: anchor.top - GAP - size.height, placement: "above", maxHeight: spaceAbove };
  }
  // Fits on neither side: take the roomier one and cap the height.
  if (spaceAbove > spaceBelow) {
    return { left, top: margin, placement: "above", maxHeight: Math.max(0, spaceAbove) };
  }
  return { left, top: anchor.bottom + GAP, placement: "below", maxHeight: Math.max(0, spaceBelow) };
}
