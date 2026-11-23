/**
 * CS-34-1a — shared inspector frame (cs-34-inspector-ux design.md §34-1a,
 * ui-ux §2): header (2 rows), summary strip, jump bar, sections, states.
 *
 * STUB (planner, [red]): rendering and `deletedBannerText` are the implementer's.
 */
import type { ReactNode } from "react";
import type { JumpSection } from "./SectionJumpBar";

export type FrameState =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "error"; message: string; onRetry: () => void }
  | { kind: "forbidden"; message: string; onRetry: () => void }
  | { kind: "deleted"; lastSeen: Date };

export type InspectorFrameProps = {
  /** Test-id prefix (`${idPrefix}-refresh`, `-copy-name`, `-close`, `-menu`,
   *  `-header`, `-summary`, `-jump`, `-deleted`, `-body`). Pod passes "inspector". */
  idPrefix: string;
  ariaLabel: string;
  kindLabel: string;
  kindIcon?: ReactNode;
  /** From the activity target, never cluster text. */
  name: string;
  chips?: ReactNode;
  /** Up to 3 primary actions. */
  actions?: ReactNode;
  /** Overflow menu items (role=menuitem). */
  menu?: ReactNode;
  summary?: ReactNode;
  sections: readonly JumpSection[];
  onJump?: (id: string) => void;
  state: FrameState;
  onRefresh?: () => void;
  onCopyName?: () => void;
  onClose?: () => void;
  /** Alt+1..9 (e.code Digit1..9) inside the panel; default false. */
  sectionShortcuts?: boolean;
  children: ReactNode;
};

/** "<name> was deleted. Last seen HH:MM:SS." (local time, 24 h, zero-padded). */
export function deletedBannerText(name: string, lastSeen: Date): string {
  void name;
  void lastSeen;
  return "";
}

export default function InspectorFrame(props: InspectorFrameProps): ReactNode {
  void props;
  return null;
}
