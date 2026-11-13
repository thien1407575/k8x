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
 *   → `onClose()` with `preventDefault`. Tab cycles inside the dialog.
 * - Text only; colors via tokens.
 */
import type { CheatSheetSection } from "../../lib/commands/cheatsheet";

export type CheatSheetProps = {
  sections: readonly CheatSheetSection[];
  onClose: () => void;
};

export default function CheatSheet(props: CheatSheetProps) {
  void props;
  return null;
}
