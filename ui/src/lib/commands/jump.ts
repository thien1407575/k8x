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
 * Text only; nothing is executed.
 *
 * CS-16b (openspec/changes/cs-16b-resource-goto/design.md §jump.ts —
 * INTENTIONAL SUPERSEDE of the CS-16a rule "object names after a kind are
 * not supported yet"): `:<kind> <name>`, `:<kind> -n <ns> [name]`,
 * `:<kind>/<name>`, `:<ctx>/<ns>/<kind>/<name>` → `object` (grammar =
 * `parseGoto(body, "jump")` of goto.ts).
 * The future P2 CLI bar reuses this parser (no second grammar).
 * Frozen contract: openspec/changes/cs-16a-palette-registry/design.md.
 */

import { isGvrLike, parseGoto, type ObjectQuery } from "./goto";

export const MAX_JUMP_LEN = 256;

export type JumpAst =
  | { kind: "empty" }
  | { kind: "context"; name: string | null }
  | { kind: "namespace"; name: string | null }
  | { kind: "resource"; token: string }
  | { kind: "object"; query: ObjectQuery }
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
 *  - otherwise, when there is no rest and the head has no `/` or
 *    `isGvrLike(head)` → `resource` with the lowercased head (CS-16a);
 *  - otherwise (CS-16b) → `parseGoto(body, "jump")`: ok → `object` with
 *    its query; error → `error` with its message.
 * Error messages never contain the input text.
 */
export function parseJump(text: string): JumpAst | null {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith(":")) return null;
  if (text.length > MAX_JUMP_LEN) return { kind: "error", message: "jump too long" };
  const body = trimmed.slice(1).trim();
  // C0/C1 control characters — never echoed back in the error. A code-unit
  // scan (same semantics as a control-char regex, without the lint hazard).
  for (let i = 0; i < body.length; i += 1) {
    const code = body.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return { kind: "error", message: "invalid character" };
    }
  }
  if (body === "") return { kind: "empty" };
  const spaceAt = body.search(/\s/);
  const head = (spaceAt === -1 ? body : body.slice(0, spaceAt)).toLowerCase();
  const rest = spaceAt === -1 ? "" : body.slice(spaceAt).trim();
  if (head === "ctx" || head === "context" || head === "contexts") {
    // Kubeconfig context names are case-sensitive and may contain spaces.
    return { kind: "context", name: rest === "" ? null : rest };
  }
  if (head === "ns" || head === "namespace" || head === "namespaces") {
    if (rest === "") return { kind: "namespace", name: null };
    if (/\s/.test(rest)) return { kind: "error", message: "expected one namespace" };
    return { kind: "namespace", name: rest };
  }
  // CS-16b: a bare kind token (no `/`, or a gvr key) stays a CS-16a resource
  // jump; everything else goes through the shared go-to grammar.
  if (rest === "" && (!head.includes("/") || isGvrLike(head))) {
    return { kind: "resource", token: head };
  }
  const parsed = parseGoto(body, "jump");
  if (parsed === null) return { kind: "resource", token: head };
  if (parsed.ok) return { kind: "object", query: parsed.query };
  return { kind: "error", message: parsed.message };
}
