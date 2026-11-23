/**
 * CS-34-1a — one collapsible inspector section (cs-34-inspector-ux design.md
 * §34-1a, ui-ux §2): `<h3><button aria-expanded aria-controls>`; the body is
 * not rendered while closed.
 *
 * STUB (planner, [red]): rendering is the implementer's.
 */
import type { ReactNode } from "react";

export type InspectorSectionProps = {
  /** DOM id `inspector-section-${id}`; body id `inspector-section-${id}-body`. */
  id: string;
  title: ReactNode;
  count?: number;
  status?: ReactNode;
  open: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
};

export default function InspectorSection(props: InspectorSectionProps): ReactNode {
  void props;
  return null;
}
