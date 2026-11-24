/**
 * CS-35 (35-3) — Columns menu for every kind (ui-ux §5): a checkbox list of the
 * table's columns (shown ones first, in render order, with Up/Down to reorder),
 * `Name` locked on, and "Reset columns". Keyboard operable (plain buttons and
 * checkboxes); Escape closes. Column names render as TEXT only.
 */
import { useState } from "react";
import { NAME_COLUMN } from "../../lib/table/columns";
import Icon from "../icons/Icon";

export type ColumnsMenuProps = {
  /** Every column name of the table, in table order. */
  all: readonly string[];
  /** Names currently shown, in render order. */
  shown: readonly string[];
  onToggle: (name: string) => void;
  onMove: (name: string, dir: -1 | 1) => void;
  onReset: () => void;
};

export default function ColumnsMenu({ all, shown, onToggle, onMove, onReset }: ColumnsMenuProps) {
  const [open, setOpen] = useState(false);
  const shownSet = new Set(shown);
  const items = [...shown, ...all.filter((n) => !shownSet.has(n))];
  return (
    <div className="relative">
      <button
        type="button"
        data-testid="columns-menu-button"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="rounded border border-border px-2 py-0.5 text-xs text-muted hover:text-accent"
      >
        Columns
      </button>
      {open && (
        <div
          data-testid="columns-menu"
          role="group"
          aria-label="Columns"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              setOpen(false);
            }
          }}
          className="absolute right-0 z-20 mt-1 w-56 rounded border border-border bg-panel p-2 text-xs shadow-lg"
        >
          <ul className="flex flex-col gap-1">
            {items.map((name) => {
              const isShown = shownSet.has(name);
              const pos = shown.indexOf(name);
              const locked = name === NAME_COLUMN;
              return (
                <li key={name} className="flex items-center gap-1">
                  <label className="flex flex-1 items-center gap-1.5 text-fg">
                    <input
                      type="checkbox"
                      data-testid={`columns-toggle-${name}`}
                      checked={isShown}
                      disabled={locked}
                      onChange={() => onToggle(name)}
                    />
                    <span className="truncate" title={name}>
                      {name}
                    </span>
                  </label>
                  {isShown && !locked && (
                    <>
                      <button
                        type="button"
                        aria-label={`Move ${name} up`}
                        disabled={pos <= 1}
                        onClick={() => onMove(name, -1)}
                        className="px-1 text-muted hover:text-accent disabled:opacity-40"
                      >
                        <Icon name="arrow-up" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${name} down`}
                        disabled={pos >= shown.length - 1}
                        onClick={() => onMove(name, 1)}
                        className="px-1 text-muted hover:text-accent disabled:opacity-40"
                      >
                        <Icon name="arrow-down" />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            data-testid="columns-reset"
            onClick={onReset}
            className="mt-2 w-full rounded border border-border px-2 py-0.5 text-muted hover:text-accent"
          >
            Reset columns
          </button>
        </div>
      )}
    </div>
  );
}
