/**
 * Settings section nav (CS-52, slice 52-1) — pure view. One text button per
 * rendered section; the active one carries `aria-current="true"`. Scrolling
 * and the active-section state live in `SettingsPanel`.
 */
import type { SectionId } from "../../lib/settings/settingsIndex";

export type SettingsNavProps = {
  sections: readonly { id: SectionId; label: string }[];
  active: SectionId | null;
  /** Sections with no row matching the search are hidden from the nav. */
  hiddenSections?: ReadonlySet<SectionId>;
  onSelect: (id: SectionId) => void;
};

export default function SettingsNav({ sections, active, hiddenSections, onSelect }: SettingsNavProps) {
  return (
    <nav aria-label="Settings sections" className="flex w-[11.875rem] shrink-0 flex-col gap-0.5 border-r border-border p-2">
      {sections.map((section) => {
        const current = section.id === active;
        return (
          <button
            key={section.id}
            type="button"
            aria-label={section.label}
            aria-current={current ? "true" : undefined}
            hidden={hiddenSections?.has(section.id) === true}
            onClick={() => onSelect(section.id)}
            className={`h-7 rounded px-2 text-left text-sm outline-none focus-visible:ring-1 focus-visible:ring-accent ${
              current ? "bg-bg2 text-fg" : "text-muted hover:bg-bg2 hover:text-fg"
            }`}
          >
            {section.label}
          </button>
        );
      })}
    </nav>
  );
}
