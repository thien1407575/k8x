/**
 * CS-31 (31-3 red stub) — main-area split container. Props are the frozen
 * contract pinned by MainSplit.test.tsx (tasks.md OQ-21..OQ-23); the
 * implementer replaces the body.
 */
import type { ReactNode } from "react";
import type { MainSplit as MainSplitState } from "../../lib/shell/shellStore";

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

export default function MainSplit(props: MainSplitProps): ReactNode {
  void props;
  return null;
}
