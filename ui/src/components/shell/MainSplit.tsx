/**
 * CS-31 (design §5, ui-ux §3/§4/§5/§6; tasks.md OQ-21..OQ-23) — main-area split
 * container. Layout only: it renders what `renderGroup(0|1)` returns and owns
 * the single divider. Orientation names the ARRANGEMENT: "horizontal" = side by
 * side (the divider line is vertical, Left/Right arrows), "vertical" = stacked
 * (divider horizontal, Up/Down arrows). Ratio is permille 200..800; the divider
 * exposes percent (aria-valuenow 20..80). Pointer drag is geometry, covered by
 * the deferred GUI evidence (DECISIONS #32), not here.
 */
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { IconButton } from "../icons/IconButton";
import { SPLIT_RATIO_MAX, SPLIT_RATIO_MIN, type MainSplit as MainSplitState } from "../../lib/shell/shellStore";

export type MainSplitProps = {
  /** `null` = not split: only `renderGroup(0)` is rendered, no divider. */
  split: MainSplitState;
  /** Strip + body of one group. */
  renderGroup: (group: 0 | 1) => ReactNode;
  /** Group 1 holds no tab: show the empty text and the Unsplit button in its region. */
  secondaryEmpty: boolean;
  /** Permille, already clamped to 200..800. */
  onRatioChange: (ratio: number) => void;
  onUnsplit: () => void;
};

/** One arrow step = 5 % (ui-ux §5). */
const STEP = 50;
const EMPTY_TEXT = "Nothing here. Move a tab to this group or open a resource.";

function clamp(ratio: number): number {
  return Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, ratio));
}

export default function MainSplit({ split, renderGroup, secondaryEmpty, onRatioChange, onUnsplit }: MainSplitProps): ReactNode {
  // Not split: a single group, no divider, and renderGroup(1) is never called.
  if (split === null) return <>{renderGroup(0)}</>;

  const horizontal = split.orientation === "horizontal";
  const percent = split.ratio / 10;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const ratio = split.ratio;
    let next: number | null = null;
    switch (event.key) {
      case "ArrowRight":
        if (horizontal) next = ratio + STEP;
        break;
      case "ArrowLeft":
        if (horizontal) next = ratio - STEP;
        break;
      case "ArrowDown":
        if (!horizontal) next = ratio + STEP;
        break;
      case "ArrowUp":
        if (!horizontal) next = ratio - STEP;
        break;
      case "Home":
        next = SPLIT_RATIO_MIN;
        break;
      case "End":
        next = SPLIT_RATIO_MAX;
        break;
      default:
        return; // unhandled key: do not consume it
    }
    // A wrong-axis arrow leaves `next` null: ignored, not consumed.
    if (next === null) return;
    event.preventDefault();
    onRatioChange(clamp(next));
  };

  const regionStyle = (basis: number): CSSProperties => ({
    flexBasis: `${basis}%`,
    flexGrow: 0,
    flexShrink: 1,
    minWidth: 0,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  });

  return (
    <div
      style={{
        display: "flex",
        flexDirection: horizontal ? "row" : "column",
        width: "100%",
        height: "100%",
        minWidth: 0,
        minHeight: 0,
      }}
    >
      <div role="region" aria-label="Main group 1" style={regionStyle(percent)}>
        {renderGroup(0)}
      </div>
      <div
        role="separator"
        aria-label="Resize main groups"
        aria-orientation={horizontal ? "vertical" : "horizontal"}
        aria-valuemin={SPLIT_RATIO_MIN / 10}
        aria-valuemax={SPLIT_RATIO_MAX / 10}
        aria-valuenow={percent}
        tabIndex={0}
        onKeyDown={onKeyDown}
        style={{
          flex: "0 0 auto",
          alignSelf: "stretch",
          background: "var(--color-border)",
          ...(horizontal ? { width: 6, cursor: "col-resize" } : { height: 6, cursor: "row-resize" }),
        }}
      />
      <div role="region" aria-label="Main group 2" style={regionStyle(100 - percent)}>
        {secondaryEmpty ? (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
              height: "100%",
              padding: 16,
              textAlign: "center",
              color: "var(--color-muted)",
            }}
          >
            <p style={{ margin: 0 }}>{EMPTY_TEXT}</p>
            <IconButton icon="unsplit" label="Unsplit" onClick={onUnsplit} />
          </div>
        ) : (
          renderGroup(1)
        )}
      </div>
    </div>
  );
}
