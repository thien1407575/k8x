/**
 * `terminalFocus` when-context fact (CS-10a, Zone C). Frozen contract:
 * openspec/changes/cs-10a-local-shell/design.md §4.1.
 *
 * True when `target` is an Element (or a node inside one) within an element
 * carrying the semantic class `terminal-view`; `null`/non-node ⇒ false.
 *
 * STUB (`[red]` commit).
 */
export function terminalFocusOf(target: EventTarget | null): boolean {
  void target;
  return false;
}
