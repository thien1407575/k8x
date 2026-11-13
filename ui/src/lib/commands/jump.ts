/**
 * `:` jump grammar — P1 minimum (CS-16a, ui-shell §5.1, UXR-15/UXR-3).
 *
 *   :                      → { kind: "empty" }
 *   :ctx | :context | :contexts [<name>]      → context (name = rest, trimmed)
 *   :ns  | :namespace | :namespaces [<name>]  → namespace (one token)
 *   :<resource-token>      → resource (k9s-style alias / plural / singular /
 *                            short name / `plural.group` / gvr key — resolved
 *                            later by `resolveResource` of CS-13a-1)
 *
 * Head match is case-insensitive; the resource token is lowercased; the
 * context name keeps its case (kubeconfig names are case-sensitive).
 * Object names after a kind (`:po nginx`, `deploy/api`, `-n ns`) are
 * CS-16b — rejected here with an error. Text only; nothing is executed.
 * The future P2 CLI bar reuses this parser (no second grammar).
 * Frozen contract: openspec/changes/cs-16a-palette-registry/design.md.
 */

export const MAX_JUMP_LEN = 256;

export type JumpAst =
  | { kind: "empty" }
  | { kind: "context"; name: string | null }
  | { kind: "namespace"; name: string | null }
  | { kind: "resource"; token: string }
  | { kind: "error"; message: string };

/**
 * `null` when `text` (after trimming leading whitespace) does not start with
 * `:`. Otherwise (leading `:` and surrounding whitespace removed):
 *  - length of the whole input > `MAX_JUMP_LEN` → error `jump too long`;
 *  - any C0/C1 control character → error `invalid character`;
 *  - empty → `empty`;
 *  - head ∈ ctx aliases → `context`, `name` = rest or `null`;
 *  - head ∈ ns aliases → `namespace`, `name` = rest or `null`; rest with
 *    whitespace inside → error `expected one namespace`;
 *  - otherwise → `resource` with the lowercased head; any rest → error
 *    `object names after a kind are not supported yet`.
 * Error messages never contain the input text.
 */
export function parseJump(text: string): JumpAst | null {
  void text;
  return null;
}
