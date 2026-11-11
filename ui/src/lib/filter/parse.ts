/**
 * Filter-bar parser (CS-06, UXR-4 + UXR-29 subset) — pure, no I/O.
 *
 * Grammar intent is shared with the future palette `:` parser (UXR-15,
 * CS-16): kubectl flags + k9s-style free text. CS-06 grammar (design.md
 * §Filter grammar — frozen):
 *
 *   input  := token*            whitespace-separated; '…' / "…" quote a token
 *   token  := flag | term
 *   flag   := (-l | --selector) SEL | (-l | --selector)=SEL          → server
 *           | --field-selector FSEL | --field-selector=FSEL          → server
 *           | (-n | --namespace) NS | (-n | --namespace)=NS          → server
 *           | -A | --all-namespaces                                  → server
 *   SEL    := the next token, then keeps consuming tokens while parentheses are
 *             unbalanced OR the last consumed token is `in`/`notin` OR the next
 *             token is `in`/`notin`; joined with single spaces
 *             (`-l env in (prod, stg)` → "env in (prod, stg)"; `-l env in (prod`
 *             runs out of tokens unbalanced → parenthesis error)
 *   term   := ['!'] ( '/' REGEX '/' | TEXT )                         → local
 *
 * Rules: repeated `-l` / `--field-selector` are AND-merged with ","; `-n`
 * twice, or `-n` with `-A`, is an error; any other `-x`/`--xyz` token is an
 * "unsupported flag" error (CS-06b adds --sort-by, -L, -o wide, --show-labels,
 * pasted `kubectl get …`). Errors carry [start, end) offsets into `input`.
 * Pure text — nothing here is ever executed or sent to a shell.
 *
 * STUB (red commit) — implementer fills in.
 */

export type FilterTerm =
  | { kind: "text"; value: string; negate: boolean }
  | { kind: "regex"; source: string; negate: boolean };

export type FilterScope = { kind: "namespace"; namespace: string } | { kind: "all" };

export type FilterAst = {
  /** `-n` / `-A`; `null` = the view's pinned namespace. */
  scope: FilterScope | null;
  /** Server-side label selector (`-l`), `null` when absent (never ""). */
  labelSelector: string | null;
  /** Server-side field selector, `null` when absent (never ""). */
  fieldSelector: string | null;
  /** Local terms, AND-ed. */
  terms: FilterTerm[];
};

export type FilterError = {
  message: string;
  /** Offset of the offending token in the input (inclusive). */
  start: number;
  /** Offset after the offending token (exclusive). */
  end: number;
};

export type ParseResult = { ok: true; ast: FilterAst } | { ok: false; error: FilterError };

export type FilterChip = {
  key: string;
  /** kubectl-style text, e.g. `-l app=web`, `!nginx`, `/^api-/`. */
  label: string;
  source: "server" | "local";
};

/** Selector byte cap mirrored from the Rust boundary (ipc-contract §8.3). */
export const MAX_SELECTOR_LENGTH = 4096;

export const EMPTY_FILTER: FilterAst = {
  scope: null,
  labelSelector: null,
  fieldSelector: null,
  terms: [],
};

export function parseFilter(input: string): ParseResult {
  void input;
  return { ok: false, error: { message: "not implemented (CS-06 stub)", start: 0, end: 0 } };
}

/** One chip per condition: scope, then -l, then --field-selector, then terms in input order. */
export function filterChips(ast: FilterAst): FilterChip[] {
  void ast;
  return [];
}

/** True when the AST changes what the API server is asked for. */
export function hasServerPart(ast: FilterAst): boolean {
  void ast;
  return false;
}
