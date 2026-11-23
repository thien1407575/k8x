/**
 * CS-34-1a — sticky section jump bar (cs-34-inspector-ux design.md §34-1a,
 * ui-ux §2): `nav aria-label="Sections"`, one tab stop (roving), Arrow/Home/End.
 *
 * CS-34-3 (additive): `shortcuts` adds `aria-keyshortcuts="Alt+n"` (n <= 9) to
 * each chip; `tabs` turns the bar into `role=tablist` "Sections" (one `role=tab`
 * per section, `aria-selected`, roving tab stop) for the Pod "Tabs" layout.
 */
import { useRef, type KeyboardEvent, type ReactNode } from "react";

export type JumpSection = { id: string; title: string; badge?: string };

export type SectionJumpBarProps = {
  sections: readonly JumpSection[];
  /** Marked `aria-current="location"` (tabs: `aria-selected`). */
  current: string | null;
  onJump: (id: string) => void;
  /** CS-34-3: `aria-keyshortcuts="Alt+n"` on the first nine chips. */
  shortcuts?: boolean;
  /** CS-34-3: render as a tablist; tab ids are `${tabs.idPrefix}-tab-${id}`, panel id `tabs.panelId`. */
  tabs?: { idPrefix: string; panelId: string };
};

export default function SectionJumpBar(props: SectionJumpBarProps): ReactNode {
  const { sections, current, onJump, shortcuts = false, tabs } = props;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // Roving tab stop: the current section, else the first one.
  const stopId = sections.some((s) => s.id === current) ? current : (sections[0]?.id ?? null);

  const onKeyDown = (index: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const last = sections.length - 1;
    let next: number | null = null;
    if (e.key === "ArrowRight") next = index >= last ? 0 : index + 1;
    else if (e.key === "ArrowLeft") next = index <= 0 ? last : index - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    if (next === null) return;
    e.preventDefault();
    refs.current[next]?.focus();
  };

  const buttons = sections.map((s, i) => (
    <button
      key={s.id}
      ref={(el) => {
        refs.current[i] = el;
      }}
      type="button"
      {...(tabs !== undefined
        ? {
            role: "tab",
            id: `${tabs.idPrefix}-tab-${s.id}`,
            "aria-selected": s.id === stopId,
            "aria-controls": tabs.panelId,
          }
        : { "aria-current": s.id === current ? ("location" as const) : undefined })}
      aria-keyshortcuts={shortcuts && i < 9 ? `Alt+${i + 1}` : undefined}
      tabIndex={s.id === stopId ? 0 : -1}
      onClick={() => onJump(s.id)}
      onKeyDown={onKeyDown(i)}
      className="shrink-0 rounded px-2 py-0.5 text-muted hover:text-accent aria-[current=location]:text-accent aria-selected:text-accent"
    >
      {s.title}
      {s.badge !== undefined && <span className="ml-1 text-muted">{s.badge}</span>}
    </button>
  ));

  const barClass = "flex gap-1 overflow-x-auto border-b border-border bg-panel px-2 py-1 text-xs";
  if (tabs !== undefined) {
    return (
      <div role="tablist" aria-label="Sections" className={barClass}>
        {buttons}
      </div>
    );
  }
  return (
    <nav aria-label="Sections" className={barClass}>
      {buttons}
    </nav>
  );
}
