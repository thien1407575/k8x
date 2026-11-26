/**
 * CS-46-1 — the ONE inspector navigation level (design.md §3): a `role=tablist`
 * "Inspector views" with roving tabindex and ←/→/Home/End. Keyboard behaviour
 * mirrors `SectionJumpBar` (arrows move focus, Enter/Space/click select).
 */
import { useRef, type KeyboardEvent, type ReactNode } from "react";

export type InspectorTabItem = { id: string; label: string; count?: number };

export type InspectorTabsProps = {
  items: readonly InspectorTabItem[];
  selected: string;
  onSelect: (id: string) => void;
  /** Tab ids are `${idPrefix}-tab-${id}`. */
  idPrefix: string;
  /** `id` of the tabpanel the tabs control. */
  panelId: string;
  /** `aria-keyshortcuts="Alt+n"` on the first nine tabs. */
  shortcuts?: boolean;
};

export default function InspectorTabs(props: InspectorTabsProps): ReactNode {
  const { items, selected, onSelect, idPrefix, panelId, shortcuts = false } = props;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  // Roving tab stop: the selected tab, else the first one.
  const stopId = items.some((t) => t.id === selected) ? selected : (items[0]?.id ?? null);

  const onKeyDown = (index: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const last = items.length - 1;
    let next: number | null = null;
    if (e.key === "ArrowRight") next = index >= last ? 0 : index + 1;
    else if (e.key === "ArrowLeft") next = index <= 0 ? last : index - 1;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = last;
    if (next === null) return;
    e.preventDefault();
    refs.current[next]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Inspector views"
      className="flex gap-1 overflow-x-auto border-b border-border bg-panel px-2 py-1 text-xs"
    >
      {items.map((t, i) => (
        <button
          key={t.id}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="tab"
          id={`${idPrefix}-tab-${t.id}`}
          aria-selected={t.id === stopId}
          aria-controls={panelId}
          aria-keyshortcuts={shortcuts && i < 9 ? `Alt+${i + 1}` : undefined}
          tabIndex={t.id === stopId ? 0 : -1}
          onClick={() => onSelect(t.id)}
          onKeyDown={onKeyDown(i)}
          className="shrink-0 rounded px-2 py-0.5 text-muted outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-accent aria-selected:text-accent"
        >
          {t.label}
          {t.count !== undefined && <span className="ml-1 text-muted">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
