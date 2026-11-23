/**
 * CS-34-1a — sticky section jump bar (cs-34-inspector-ux design.md §34-1a,
 * ui-ux §2): `nav aria-label="Sections"`, one tab stop (roving), Arrow/Home/End.
 *
 * STUB (planner, [red]): rendering is the implementer's.
 */
import type { ReactNode } from "react";

export type JumpSection = { id: string; title: string; badge?: string };

export type SectionJumpBarProps = {
  sections: readonly JumpSection[];
  /** Marked `aria-current="location"`. */
  current: string | null;
  onJump: (id: string) => void;
};

export default function SectionJumpBar(props: SectionJumpBarProps): ReactNode {
  void props;
  return null;
}
