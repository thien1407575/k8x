/**
 * CS-34-1a — one collapsible inspector section (cs-34-inspector-ux design.md
 * §34-1a, ui-ux §2): `<h3><button aria-expanded aria-controls>`; the body is
 * not rendered while closed (nothing sensitive stays in the DOM).
 */
import type { ReactNode } from "react";
import Icon from "../../icons/Icon";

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
  const { id, title, count, status, open, onToggle, children } = props;
  const domId = `inspector-section-${id}`;
  const bodyId = `${domId}-body`;
  return (
    <section id={domId} data-testid={`section-${id}`} className="border-b border-border">
      <h3 className="text-xs font-semibold">
        <button
          type="button"
          data-testid={`section-${id}-toggle`}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => onToggle(!open)}
          className="flex w-full items-center gap-2 px-3 py-2 text-left hover:text-accent"
        >
          <Icon name="chevron-right" className={`shrink-0 text-muted ${open ? "rotate-90" : ""}`} />
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {count !== undefined && <span className="shrink-0 text-muted">{count}</span>}
          {status !== undefined && status !== null && <span className="shrink-0 text-muted">{status}</span>}
        </button>
      </h3>
      {open && (
        <div id={bodyId} className="px-3 pb-3 text-xs">
          {children}
        </div>
      )}
    </section>
  );
}
