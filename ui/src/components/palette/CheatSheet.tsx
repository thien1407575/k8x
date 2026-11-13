/**
 * `?` keyboard cheat-sheet overlay (CS-16a, ui-shell §6.3, UXR-22).
 *
 * DOM contract (tests: CheatSheet.test.tsx, App.palette.test.tsx):
 * - root `role="dialog"` `aria-modal="true"` `aria-labelledby` → an `<h2>`
 *   "Keyboard shortcuts"; `data-testid="cheat-sheet"`.
 * - one `<section data-testid="cheat-section" aria-label=<heading>>` per
 *   section with an `<h3>` heading; one `<li data-testid="cheat-entry">` per
 *   entry: `<kbd>` with `keys` (omitted when `keys` is empty) + a `<span>`
 *   with the title (nothing else inside the `<li>`).
 * - close button `data-testid="cheat-close"` `aria-label="Close keyboard
 *   shortcuts"`, focused on mount. Escape or `?` (anywhere in the dialog)
 *   → `onClose()` with `preventDefault` AND `stopPropagation` (the App's
 *   window listener must never see a key the overlay consumed — in the real
 *   webview the close commits before the event reaches `window`, so `?`
 *   would reopen the sheet). Tab cycles inside the dialog.
 * - Text only; colors via tokens.
 */
import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import type { CheatSheetSection } from "../../lib/commands/cheatsheet";
import Icon from "../icons/Icon";

export type CheatSheetProps = {
  sections: readonly CheatSheetSection[];
  onClose: () => void;
};

/** Focusable elements inside the dialog (the Tab trap cycles these). */
const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export default function CheatSheet({ sections, onClose }: CheatSheetProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  // The close button takes focus on mount; the App restores focus to the
  // element that owned it before the sheet opened (design §App wiring 4).
  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape" || event.key === "?") {
      // Consumed here — the App's window listener must never see these
      // (a `?` reaching it would reopen the sheet we just closed).
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === "Tab") {
      // Modal: Tab cycles inside the dialog (one close button today).
      event.preventDefault();
      event.stopPropagation();
      const root = dialogRef.current;
      if (root === null) return;
      const focusables = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute("disabled"),
      );
      if (focusables.length === 0) return;
      const current = focusables.indexOf(document.activeElement as HTMLElement);
      const delta = event.shiftKey ? -1 : 1;
      const next = current < 0 ? 0 : (current + delta + focusables.length) % focusables.length;
      focusables[next]?.focus();
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-bg/70 pt-[12vh]">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="cheat-sheet"
        onKeyDown={onKeyDown}
        className="flex max-h-[70vh] w-full max-w-xl flex-col rounded border border-border2 bg-panel shadow-xl shadow-bg/60"
      >
        <header className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <h2 id={titleId} className="text-sm font-semibold text-fg">
            Keyboard shortcuts
          </h2>
          <button
            ref={closeRef}
            type="button"
            data-testid="cheat-close"
            aria-label="Close keyboard shortcuts"
            onClick={onClose}
            className="rounded px-1.5 py-0.5 text-faint outline-none transition-colors hover:text-fg focus-visible:ring-1 focus-visible:ring-accent"
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {sections.map((section, index) => (
            <section
              key={`${index}-${section.heading}`}
              data-testid="cheat-section"
              aria-label={section.heading}
              className="mb-4 last:mb-0"
            >
              <h3 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-faint">
                {section.heading}
              </h3>
              <ul className="flex flex-col gap-1">
                {section.entries.map((entry, entryIndex) => (
                  <li
                    key={entryIndex}
                    data-testid="cheat-entry"
                    className="flex items-baseline gap-3 text-xs"
                  >
                    {entry.keys !== "" && (
                      <kbd className="mono shrink-0 rounded border border-border bg-bg2 px-1.5 py-0.5 text-[11px] text-fg">
                        {entry.keys}
                      </kbd>
                    )}
                    <span className="text-muted">{entry.title}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
