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
 */
import type { PodColumnId, PodColumnState } from "../lib/table/podColumns";

export type PodsColumnsMenuProps = {
  columns: PodColumnState;
  /** Hideable columns the current table can show, table order (`name` ignored). */
  available: readonly PodColumnId[];
  onChange: (next: PodColumnState) => void;
};

export default function PodsColumnsMenu(props: PodsColumnsMenuProps) {
  void props;
  return null; // CS-06b-2c-1 stub — implementer
}
