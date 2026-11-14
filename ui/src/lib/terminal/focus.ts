/**
 * `terminalFocus` when-context fact (CS-10a, Zone C). Frozen contract:
 * openspec/changes/cs-10a-local-shell/design.md §4.1.
 *
 * True when `target` is an Element (or a node inside one) within an element
 * carrying the semantic class `terminal-view`; `null`/non-node ⇒ false.
 */
export function terminalFocusOf(target: EventTarget | null): boolean {
  if (target === null || !(target instanceof Node)) return false;
  const element = target instanceof Element ? target : target.parentElement;
  return element !== null && element.closest(".terminal-view") !== null;
}
