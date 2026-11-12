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
 *   term   := ['!'] ( '/' REGEX '/' | TEXT )                         → local
 *
 * Rules: repeated `-l` / `--field-selector` are AND-merged with ","; `-n`
 * twice, or `-n` with `-A`, is an error; any other `-x`/`--xyz` token is an
 * "unsupported flag" error (CS-06b adds --sort-by, -L, -o wide, --show-labels,
 * pasted `kubectl get …`). Errors carry [start, end) offsets into `input`.
 * Pure text — nothing here is ever executed or sent to a shell.
 */

import { columnTermLabel, type ColumnTerm } from "./columns";
import { compileSafeRegex } from "./regex";
import type { SortSpec } from "./sort";

export type { ColumnTerm } from "./columns";
export type { SortSpec } from "./sort";

export type FilterTerm =
  | { kind: "text"; value: string; negate: boolean }
  | { kind: "regex"; source: string; negate: boolean }
  /** CS-06b-1: column filter (`restarts>3`, `status:X`, `age<10m`, `ready!=n/n`). */
  | ColumnTerm;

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
  // CS-06b-1 fields are OPTIONAL and must be ABSENT (never `null` / `[]`) when
  // at their default, so CS-06 ASTs keep their exact shape (frozen
  // `parse.test.ts` compares whole ASTs with `toEqual`). design.md §AST v2.
  /** CS-06b-1: `--sort-by` (whitelisted JSONPath, applied locally); absent = store order. */
  sort?: SortSpec;
  /** CS-06b-1: `-o wide` (accepted; Node/IP are already default columns); absent = default. */
  output?: "wide";
  /**
   * CS-06b-1: flag NAMES dropped from a pasted `kubectl get …` (e.g. `-w`,
   * `--context`, `--token`) in input order, de-duplicated. Never holds a flag
   * VALUE (a pasted `--token=…` must not reach chips, route or errors).
   * Present (non-empty) only in paste mode when something was dropped.
   */
  ignored?: string[];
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

/** CS-06b-1: whole-input cap (pasted text is untrusted and unbounded). */
export const MAX_FILTER_INPUT_LENGTH = 8192;
/** CS-06b-1: token-count cap (keeps every pass bounded). */
export const MAX_FILTER_TOKENS = 128;
/**
 * CS-06b-1: first tokens that switch the parser into paste mode
 * (design.md §Paste mode): `kubectl` / `kubecolor` / `oc` followed by at
 * least one more token; `k` only when the next token is exactly `get`.
 */
export const PASTE_PREFIXES = ["kubectl", "kubecolor", "oc", "k"] as const;

export const EMPTY_FILTER: FilterAst = {
  scope: null,
  labelSelector: null,
  fieldSelector: null,
  terms: [],
};

/** One whitespace-separated token with its [start, end) span and dequoted text. */
type Token = { text: string; start: number; end: number };

const LABEL_KEY_RE =
  /^([a-z0-9]([-a-z0-9.]*[a-z0-9])?\/)?[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const LABEL_VALUE_RE = /^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const NAMESPACE_RE = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const FIELD_PATH_RE = /^[A-Za-z][A-Za-z0-9.]*$/;

function isValidLabelKey(k: string): boolean {
  return k.length > 0 && k.length <= 317 && LABEL_KEY_RE.test(k);
}

function isValidLabelValue(v: string): boolean {
  return v.length === 0 || (v.length <= 63 && LABEL_VALUE_RE.test(v));
}

function isValidNamespace(ns: string): boolean {
  return ns.length >= 1 && ns.length <= 63 && NAMESPACE_RE.test(ns);
}

/** Tokenize on whitespace; `'…'` / `"…"` group into one token (quotes dropped). */
function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    // skip whitespace
    while (i < input.length && /\s/.test(input[i])) i++;
    if (i >= input.length) break;
    const start = i;
    let text = "";
    while (i < input.length && !/\s/.test(input[i])) {
      const c = input[i];
      if (c === '"' || c === "'") {
        const quote = c;
        i++;
        while (i < input.length && input[i] !== quote) {
          text += input[i];
          i++;
        }
        if (i < input.length) i++; // skip closing quote
      } else {
        text += c;
        i++;
      }
    }
    tokens.push({ text, start, end: i });
  }
  return tokens;
}

/** Count unbalanced `(` in a string (ignoring escaped/quoted — selectors have none). */
function parenDepth(s: string): number {
  let d = 0;
  for (const c of s) {
    if (c === "(") d++;
    else if (c === ")") d--;
  }
  return d;
}

/** Split on top-level `sep` (depth 0), respecting parentheses. */
function splitTopLevel(s: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of s) {
    if (c === "(") depth++;
    else if (c === ")") depth--;
    if (c === sep && depth === 0) {
      parts.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  parts.push(cur);
  return parts;
}

/** Validate one label requirement; returns an error message or `null`. */
function validateLabelRequirement(req: string): string | null {
  const trimmed = req.trim();
  if (trimmed === "") return "empty requirement in label selector (check the commas)";

  // set-based: `key in (v1, v2)` / `key notin (...)`
  const setMatch = /^([\S ]+?)\s+(in|notin)\s+\((.*)\)$/.exec(trimmed);
  if (setMatch) {
    const key = setMatch[1].trim();
    if (!isValidLabelKey(key)) return `invalid label key in \`${trimmed}\``;
    const values = splitTopLevel(setMatch[3], ",");
    for (const v of values) {
      if (!isValidLabelValue(v.trim())) return `invalid label value in \`${trimmed}\``;
    }
    return null;
  }

  let body = trimmed;
  let negate = false;
  if (body.startsWith("!")) {
    negate = true;
    body = body.slice(1);
  }

  if (negate) {
    // non-existence: `!key`
    if (!isValidLabelKey(body)) return `invalid label key in \`${trimmed}\``;
    return null;
  }

  // equality: `key(=|==|!=)value`
  for (const op of ["==", "!=", "="]) {
    const idx = body.indexOf(op);
    if (idx >= 0) {
      const key = body.slice(0, idx);
      const value = body.slice(idx + op.length);
      if (!isValidLabelKey(key)) return `invalid label key in \`${trimmed}\``;
      if (!isValidLabelValue(value)) return `invalid label value in \`${trimmed}\``;
      return null;
    }
  }

  // existence: bare `key`
  if (!isValidLabelKey(body)) return `invalid label requirement \`${trimmed}\``;
  return null;
}

/** Validate a whole label selector (already comma-merged). */
function validateLabelSelector(sel: string): string | null {
  for (const req of splitTopLevel(sel, ",")) {
    const msg = validateLabelRequirement(req);
    if (msg) return msg;
  }
  return null;
}

/** Validate a field selector (already comma-merged): `path(=|==|!=)value`. */
function validateFieldSelector(sel: string): string | null {
  for (const req of sel.split(",")) {
    const trimmed = req.trim();
    if (trimmed === "") return "empty requirement in field selector (check the commas)";
    const m = /^([A-Za-z][A-Za-z0-9.]*)(==|!=|=)(.*)$/.exec(trimmed);
    if (!m) {
      return `invalid field selector \`${trimmed}\` — expected path(=|==|!=)value`;
    }
    if (!FIELD_PATH_RE.test(m[1])) return `invalid field path in \`${trimmed}\``;
  }
  return null;
}

/**
 * Consume the SEL tokens for `-l`/`--selector` starting at `from` (index of the
 * first value token). Returns the joined selector and the index after the last
 * consumed token, or an error.
 */
function consumeSel(
  tokens: Token[],
  from: number,
  flagTok: Token,
): { sel: string; next: number } | { error: FilterError } {
  if (from >= tokens.length) {
    return {
      error: {
        message: `flag \`${flagTok.text}\` needs a selector value`,
        start: flagTok.start,
        end: flagTok.end,
      },
    };
  }
  const parts: string[] = [tokens[from].text];
  let last = from;
  let i = from + 1;
  for (;;) {
    const joined = parts.join(" ");
    const unbalanced = parenDepth(joined) !== 0;
    const lastTok = tokens[last].text;
    const lastIsOp = lastTok === "in" || lastTok === "notin";
    const nextIsOp = i < tokens.length && (tokens[i].text === "in" || tokens[i].text === "notin");
    if (!unbalanced && !lastIsOp && !nextIsOp) break;
    if (i >= tokens.length) {
      const msg = unbalanced
        ? "unbalanced parentheses in label selector"
        : "incomplete label selector — `in`/`notin` needs a parenthesized value list";
      return { error: { message: msg, start: flagTok.start, end: tokens[last].end } };
    }
    parts.push(tokens[i].text);
    last = i;
    i++;
  }
  const sel = parts.join(" ");
  if (parenDepth(sel) !== 0) {
    return {
      error: {
        message: "unbalanced parentheses in label selector",
        start: flagTok.start,
        end: tokens[last].end,
      },
    };
  }
  return { sel, next: i };
}

export function parseFilter(input: string): ParseResult {
  const tokens = tokenize(input);
  // CS-06b-1 STUB: input/token caps,
  // paste mode, column terms, --sort-by and -o are NOT implemented yet
  // (openspec/changes/cs-06b-1-filter-kubectl/design.md §Filter grammar v2).
  const ast: FilterAst = {
    scope: null,
    labelSelector: null,
    fieldSelector: null,
    terms: [],
  };
  const labelParts: string[] = [];
  const fieldParts: string[] = [];

  const fail = (error: FilterError): ParseResult => ({ ok: false, error });

  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx];
    const text = tok.text;

    if (text.startsWith("-")) {
      // ---- flag ----
      const eq = text.indexOf("=");
      const name = eq >= 0 ? text.slice(0, eq) : text;
      const inline = eq >= 0 ? text.slice(eq + 1) : null;

      if (name === "-l" || name === "--selector") {
        let sel: string;
        if (inline !== null) {
          if (inline.trim() === "") {
            return fail({
              message: `flag \`${name}\` needs a selector value`,
              start: tok.start,
              end: tok.end,
            });
          }
          sel = inline;
          idx++;
        } else {
          const r = consumeSel(tokens, idx + 1, tok);
          if ("error" in r) return fail(r.error);
          sel = r.sel;
          idx = r.next;
        }
        if (parenDepth(sel) !== 0) {
          return fail({
            message: "unbalanced parentheses in label selector",
            start: tok.start,
            end: tok.end,
          });
        }
        labelParts.push(sel);
        continue;
      }

      if (name === "--field-selector") {
        let fsel: string;
        if (inline !== null) {
          if (inline.trim() === "") {
            return fail({
              message: `flag \`${name}\` needs a selector value`,
              start: tok.start,
              end: tok.end,
            });
          }
          fsel = inline;
          idx++;
        } else {
          const valTok = tokens[idx + 1];
          if (!valTok) {
            return fail({
              message: `flag \`${name}\` needs a selector value`,
              start: tok.start,
              end: tok.end,
            });
          }
          fsel = valTok.text;
          idx += 2;
        }
        fieldParts.push(fsel);
        continue;
      }

      if (name === "-n" || name === "--namespace") {
        let value: string;
        let valTok: Token;
        if (inline !== null) {
          value = inline;
          valTok = tok;
          idx++;
        } else {
          const t = tokens[idx + 1];
          if (!t) {
            return fail({
              message: `flag \`${name}\` needs a namespace value`,
              start: tok.start,
              end: tok.end,
            });
          }
          value = t.text;
          valTok = t;
          idx += 2;
        }
        if (!isValidNamespace(value)) {
          return fail({
            message: `invalid namespace \`${value}\` — must be a lowercase RFC 1123 label`,
            start: valTok.start,
            end: valTok.end,
          });
        }
        if (ast.scope !== null) {
          const msg =
            ast.scope.kind === "all"
              ? "cannot combine `-n` with `-A`/all-namespaces"
              : `only one namespace scope allowed (already \`${ast.scope.namespace}\`)`;
          return fail({ message: msg, start: tok.start, end: tok.end });
        }
        ast.scope = { kind: "namespace", namespace: value };
        continue;
      }

      if (name === "-A" || name === "--all-namespaces") {
        if (ast.scope !== null) {
          const msg =
            ast.scope.kind === "namespace"
              ? `cannot combine \`-A\`/all-namespaces with \`-n ${ast.scope.namespace}\``
              : "cannot repeat `-A`/all-namespaces";
          return fail({ message: msg, start: tok.start, end: tok.end });
        }
        ast.scope = { kind: "all" };
        idx++;
        continue;
      }

      // unsupported flag (CS-06b adds the rest)
      return fail({
        message: `unsupported flag \`${name}\` — only -n/-A/-l/--field-selector are supported here (more land in CS-06b)`,
        start: tok.start,
        end: tok.end,
      });
    }

    // ---- term ----
    let body = text;
    let negate = false;
    if (body.startsWith("!")) {
      negate = true;
      body = body.slice(1);
    }
    if (body === "") {
      return fail({
        message: "a term cannot be just `!` — add text or /regex/ after it",
        start: tok.start,
        end: tok.end,
      });
    }
    if (body.length >= 2 && body.startsWith("/") && body.endsWith("/")) {
      const source = body.slice(1, -1);
      if (source === "") {
        return fail({
          message: "empty regex — put a pattern between the slashes",
          start: tok.start,
          end: tok.end,
        });
      }
      const compiled = compileSafeRegex(source);
      if (!compiled.ok) {
        return fail({ message: compiled.message, start: tok.start, end: tok.end });
      }
      ast.terms.push({ kind: "regex", source, negate });
    } else {
      ast.terms.push({ kind: "text", value: body, negate });
    }
    idx++;
  }

  // Merge repeated selectors with "," (AND).
  if (labelParts.length > 0) ast.labelSelector = labelParts.join(",");
  if (fieldParts.length > 0) ast.fieldSelector = fieldParts.join(",");

  // Length caps first (so the message names the 4096 limit).
  if (ast.labelSelector && ast.labelSelector.length > MAX_SELECTOR_LENGTH) {
    return fail({
      message: `label selector is too long (max ${MAX_SELECTOR_LENGTH} characters)`,
      start: 0,
      end: input.length,
    });
  }
  if (ast.fieldSelector && ast.fieldSelector.length > MAX_SELECTOR_LENGTH) {
    return fail({
      message: `field selector is too long (max ${MAX_SELECTOR_LENGTH} characters)`,
      start: 0,
      end: input.length,
    });
  }

  // Client-side syntax (the API server stays the arbiter).
  if (ast.labelSelector) {
    const msg = validateLabelSelector(ast.labelSelector);
    if (msg) return fail({ message: msg, start: 0, end: input.length });
  }
  if (ast.fieldSelector) {
    const msg = validateFieldSelector(ast.fieldSelector);
    if (msg) return fail({ message: msg, start: 0, end: input.length });
  }

  return { ok: true, ast };
}

/** One chip per condition: scope, then -l, then --field-selector, then terms in input order. */
export function filterChips(ast: FilterAst): FilterChip[] {
  const chips: FilterChip[] = [];
  if (ast.scope) {
    chips.push(
      ast.scope.kind === "all"
        ? { key: "scope", label: "-A", source: "server" }
        : { key: "scope", label: `-n ${ast.scope.namespace}`, source: "server" },
    );
  }
  if (ast.labelSelector) {
    chips.push({ key: "label", label: `-l ${ast.labelSelector}`, source: "server" });
  }
  if (ast.fieldSelector) {
    chips.push({
      key: "field",
      label: `--field-selector ${ast.fieldSelector}`,
      source: "server",
    });
  }
  ast.terms.forEach((term, i) => {
    if (term.kind === "text") {
      chips.push({
        key: `term-${i}`,
        label: term.negate ? `!${term.value}` : term.value,
        source: "local",
      });
    } else if (term.kind === "column") {
      chips.push({ key: `term-${i}`, label: columnTermLabel(term), source: "local" });
    } else {
      chips.push({
        key: `term-${i}`,
        label: term.negate ? `!/${term.source}/` : `/${term.source}/`,
        source: "local",
      });
    }
  });
  return chips;
}

/** True when the AST changes what the API server is asked for. */
export function hasServerPart(ast: FilterAst): boolean {
  return ast.scope !== null || ast.labelSelector !== null || ast.fieldSelector !== null;
}
