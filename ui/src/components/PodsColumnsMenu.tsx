/**
 * PodsColumnsMenu (CS-06b-2c-1, UXR-11) — hide/show the pods table columns
 * of the live tab.
 *
 * Contract (openspec/changes/cs-06b-2c-columns-autocomplete/design.md
 * §PodsColumnsMenu — frozen; test `PodsColumnsMenu.test.tsx`):
 * - a `<button type="button" data-testid="pods-columns-button"
 *   aria-haspopup="menu" aria-expanded>` whose text content is `Columns`
 *   (an existing `Icon` may precede it — no new icon, no glyph);
 * - click toggles a `role="menu"` element `data-testid="pods-columns-menu"`
 *   (absent from the DOM when closed);
 * - the menu holds, in `available` order, one `<button type="button"
 *   role="menuitemcheckbox" data-testid="pods-column-toggle-<id>">` per id
 *   with `aria-checked="true"` when the column is VISIBLE (not in
 *   `columns.hidden`) and the column's header text as its text
 *   (`POD_COLUMN_LABELS`); click → `onChange(toggleColumnHidden(columns,
 *   id))`, the menu stays open. `name` is never listed (filtered out even
 *   if passed);
 * - then `<button type="button" role="menuitem"
 *   data-testid="pods-columns-reset">Reset columns</button>` → `onChange({})`
 *   and the menu closes; `disabled` when `columns` has no `hidden` and no
 *   `widths`;
 * - opening moves focus to the first menu item; Escape (keydown inside the
 *   menu) closes it and returns focus to the button; a mousedown outside
 *   the button and menu closes it;
 * - text only (never raw HTML); colours via tokens.
 *
 * Design-review R2: in-tree popover (the TabStrip pattern), no portal.
 * R3: the disabled Reset item carries `aria-disabled="true"` and the title
 * `Columns are already at their defaults`.
 */
import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from "react";
import { POD_COLUMN_LABELS, toggleColumnHidden, type PodColumnId, type PodColumnState } from "../lib/table/podColumns";

export type PodsColumnsMenuProps = {
  columns: PodColumnState;
  /** Hideable columns the current table can show, table order (`name` ignored). */
  available: readonly PodColumnId[];
  onChange: (next: PodColumnState) => void;
};

/** Item classes shared with the TabStrip menu (tokens only, PRINCIPLES C1). */
const ITEM_CLASS =
  "w-full rounded px-2 py-1 text-left text-xs text-fg outline-none hover:bg-panel focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent";

export default function PodsColumnsMenu({ columns, available, onChange }: PodsColumnsMenuProps): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // `name` is the row identity — never listed, even when passed in `available`.
  const items = available.filter((id) => id !== "name");
  const hidden = columns.hidden ?? [];
  const isDefault = hidden.length === 0 && Object.keys(columns.widths ?? {}).length === 0;

  // Opening moves focus to the first menu item (standard ARIA menu pattern).
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitemcheckbox"]')?.focus();
  }, [open]);

  // A mousedown outside the button + menu closes it (TabStrip pattern).
  useEffect(() => {
    if (!open) return;
    function onDocumentMouseDown(event: globalThis.MouseEvent): void {
      const root = rootRef.current;
      if (root !== null && event.target instanceof Node && root.contains(event.target)) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", onDocumentMouseDown);
    return () => document.removeEventListener("mousedown", onDocumentMouseDown);
  }, [open]);

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    buttonRef.current?.focus();
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        ref={buttonRef}
        data-testid="pods-columns-button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="rounded border border-border px-2 py-1 text-xs text-muted outline-none hover:border-border2 hover:text-fg focus-visible:ring-1 focus-visible:ring-accent"
      >
        Columns
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          data-testid="pods-columns-menu"
          aria-label="Pods columns"
          onKeyDown={onMenuKeyDown}
          className="absolute top-full right-0 z-20 mt-0.5 flex min-w-44 flex-col gap-px border border-border2 bg-panel2 p-1"
        >
          {items.map((id) => (
            <button
              key={id}
              type="button"
              role="menuitemcheckbox"
              data-testid={`pods-column-toggle-${id}`}
              aria-checked={!hidden.includes(id)}
              onClick={() => onChange(toggleColumnHidden(columns, id))}
              className={ITEM_CLASS}
            >
              {POD_COLUMN_LABELS[id]}
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            data-testid="pods-columns-reset"
            disabled={isDefault}
            aria-disabled={isDefault}
            title={isDefault ? "Columns are already at their defaults" : undefined}
            onClick={() => {
              onChange({});
              setOpen(false);
            }}
            className={`${ITEM_CLASS} border-t border-border disabled:cursor-default disabled:text-faint disabled:hover:bg-transparent`}
          >
            Reset columns
          </button>
        </div>
      )}
    </div>
  );
}