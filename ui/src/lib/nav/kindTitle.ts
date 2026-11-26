/**
 * CS-44 (44-1): friendly plural list title + filter placeholder (design.md sections 3 and 4).
 * Pure, never throws. Tests: kindTitle.test.ts.
 */
import { staticKindLabel } from "./tree";

/** The long filter syntax text (was the FilterBar placeholder); now the input tooltip/hint. */
export const FILTER_SYNTAX_HINT =
  "Filter — text · !text · /regex/ · restarts>3 · -l app=web · --sort-by=… · or paste kubectl get pods …";

function pluralOf(kind: string): string {
  if (/(ss|sh|ch|x|z)$/.test(kind)) return `${kind}es`;
  if (/[^aeiou]y$/i.test(kind)) return `${kind.slice(0, -1)}ies`;
  if (kind.endsWith("s")) return kind;
  return `${kind}s`;
}

/** Friendly plural title for a list header and tab. Never throws. */
export function kindTitle(kind: string | null | undefined, resource: string): string {
  const fixed = staticKindLabel(resource);
  if (fixed !== null) return fixed;
  if (kind !== null && kind !== undefined && kind !== "") return pluralOf(kind);
  return resource === "" ? "" : `${resource.charAt(0).toUpperCase()}${resource.slice(1)}`;
}

/** Input placeholder for a kind's list, e.g. `Filter deployments`. */
export function filterPlaceholder(title: string): string {
  return `Filter ${title.toLowerCase()}`;
}
