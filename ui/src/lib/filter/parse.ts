/**
 * Filter-bar parser (CS-06 + CS-06b-1 grammar v2, UXR-4 + UXR-29) — pure, no I/O.
 *
 * Grammar intent is shared with the future palette `:` parser (UXR-15,
 * CS-16): kubectl flags + k9s-style free text. CS-06 grammar (design.md
 * §Filter grammar — frozen) extended by CS-06b-1 (design.md §Grammar v2):
 *
 *   input  := (≤ 8192 chars, ≤ 128 tokens) paste | typed
 *   typed  := token*            whitespace-separated; '…' / "…" quote a token
 *   token  := flag | term
 *   flag   := (-l | --selector) SEL | (-l | --selector)=SEL          → server
 *           | --field-selector FSEL | --field-selector=FSEL          → server
 *           | (-n | --namespace) NS | (-n | --namespace)=NS          → server
 *           | -A | --all-namespaces                                  → server
 *           | --sort-by SORT | --sort-by=SORT                        → local
 *           | (-o | --output) wide | (-o|--output)=wide | -owide     → local (no-op)
 *           | (-L | --label-columns) KEYS | (-L|--label-columns)=KEYS → local display (CS-06b-2a)
 *           | --show-labels                                          → local display (CS-06b-2a)
 *   NS     := one namespace, or (CS-06b-2a, UXR-12) a comma list of
 *             2..MAX_NAMESPACE_SUBSET distinct namespaces → scope `namespaces`
 *   KEYS   := comma list of label keys (repeatable, merged, ≤ MAX_LABEL_COLUMNS)
 *   SEL    := the next token, then keeps consuming tokens while parentheses are
 *             unbalanced OR the last consumed token is `in`/`notin` OR the next
 *             token is `in`/`notin`; joined with single spaces
 *   term   := ['!'] ( '/' REGEX '/' | COLUMN OP VALUE | TEXT )       → local
 *   paste  := (kubectl|kubecolor|oc) token+ | k get token*           §Paste mode
 *
 * Rules: repeated `-l` / `--field-selector` are AND-merged with ","; `-n`
 * twice, or `-n` with `-A`, is an error; any other `-x`/`--xyz` token is an
 * "unsupported flag" error (name only — never its value). Errors carry
 * [start, end) offsets into `input`.
 *
 * CS-06b-1: `sort` / `output` / `ignored` are ABSENT at their default so every
 * CS-06 AST keeps its exact shape (design.md §AST v2). Paste mode extracts the
 * filter part of a `kubectl get pods …` command — text parse only, NEVER
 * executed; shell syntax is rejected at its position; credential/connection
 * flags are dropped by NAME (values never reach the AST, chips or errors) and
 * `--context`/`--kubeconfig`/`--server` are never honoured (DECISIONS #29).
 * Pure text — nothing here is ever executed or sent to a shell.
 *
 * CS-06b-2b (openspec/changes/cs-06b-2b-columns-views/design.md §parse.ts —
 * frozen; tests `sort.desc.test.ts`): the ONLY 2b change is the sort chip
 * label — `--sort-by=-<path>` when `sort.desc` (the grammar already accepts
 * the `-` form through `parseSortPath`). No other grammar change.
 */

import { columnTermLabel, parseColumnTerm, type ColumnTerm } from "./columns";
import { compileSafeRegex } from "./regex";
import { parseSortPath, type SortSpec } from "./sort";

export type { ColumnTerm } from "./columns";
export type { SortSpec } from "./sort";

export type FilterTerm =
  | { kind: "text"; value: string; negate: boolean }
  | { kind: "regex"; source: string; negate: boolean }
  /** CS-06b-1: column filter (`restarts>3`, `status:X`, `age<10m`, `ready!=n/n`). */
  | ColumnTerm;

export type FilterScope =
  | { kind: "namespace"; namespace: string }
  | { kind: "all" }
  /**
   * CS-06b-2a (UXR-12): `-n a,b,c` — 2..MAX_NAMESPACE_SUBSET DISTINCT valid
   * namespaces in input order (a list that de-duplicates to one namespace is
   * `{ kind: "namespace" }`). Served by one pods watch PER namespace, merged
   * in the UI (design.md §DECISION UXR-12) — never `-A` + a local filter.
   */
  | { kind: "namespaces"; namespaces: string[] };

/** CS-06b-2a: max namespaces in a `-n a,b,…` subset (one watch each). */
export const MAX_NAMESPACE_SUBSET = 6;
/** CS-06b-2a: max distinct `-L` label-column keys. */
export const MAX_LABEL_COLUMNS = 10;

/** `-n` text of a namespace scope: `web` or `a,b,c`. */
export function scopeNamespaces(scope: Exclude<FilterScope, { kind: "all" }>): string {
  return scope.kind === "namespace" ? scope.namespace : scope.namespaces.join(",");
}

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
  /**
   * CS-06b-2a: `-L k1,k2` / `--label-columns` keys (valid label keys,
   * de-duplicated, input order, ≤ MAX_LABEL_COLUMNS) — one table column each.
   * Absent when none.
   */
  labelColumns?: string[];
  /** CS-06b-2a: `--show-labels` — a `Labels` column. Absent when off. */
  showLabels?: true;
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
/** DNS-1123 subdomain (pod names in a pasted command; static — never from input). */
const POD_NAME_RE = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;

export function isValidLabelKey(k: string): boolean {
  return k.length > 0 && k.length <= 317 && LABEL_KEY_RE.test(k);
}

export function isValidLabelValue(v: string): boolean {
  return v.length === 0 || (v.length <= 63 && LABEL_VALUE_RE.test(v));
}

/** CS-06b-2c-2: the `-n` namespace rule (DNS-1123 label, 1..63) — shared with the titlebar picker. */
export function isValidNamespace(ns: string): boolean {
  return ns.length >= 1 && ns.length <= 63 && NAMESPACE_RE.test(ns);
}

/**
 * CS-06b-2c-2 (cs-06b-2c-1 security review LOW-1; openspec/changes/
 * cs-06b-2c-2-autocomplete-views/design.md §LOW-1 — frozen): the ONE
 * control/bidi predicate of the filter code. True when the value contains a
 * C0 control (U+0000–U+001F), DEL / C1 (U+007F–U+009F), a bidi
 * embedding/override (U+202A–U+202E) or isolate (U+2066–U+2069) code unit.
 * `parseFilter` must reject such input with {@link CONTROL_CHARS_MESSAGE};
 * `routeToFilter` (route.ts) imports this same predicate (moved here from
 * route.ts — behaviour unchanged; route.ts imports parse.ts, never the
 * other way). Code-unit loop, no regex (eslint `no-control-regex`).
 */
export function hasControlOrBidi(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (
      (c >= 0x00 && c <= 0x1f) ||
      (c >= 0x7f && c <= 0x9f) ||
      (c >= 0x202a && c <= 0x202e) ||
      (c >= 0x2066 && c <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Fixed message for a TYPED filter value with control or bidi characters
 * (the value is never echoed). cs-p1-hardening C3 (design D-C3, amending
 * ruling D-1 "same text" to "two texts"): the typed filter says `filter`,
 * the route codec keeps its own independent literal
 * (`ROUTE_CONTROL_CHARS_MESSAGE`, route.ts — no longer an alias of this
 * constant). The shared predicate is `hasControlOrBidi`.
 */
export const CONTROL_CHARS_MESSAGE = "filter contains control or bidirectional characters";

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

/** Outcome of a shared flag: the next token index, or a positioned error. */
type FlagOutcome = { next: number } | { error: FilterError };

/**
 * Flags shared by typed and paste mode (design.md §Paste mode: "supported
 * flags exactly as typed mode"): `-l`/`--selector`, `--field-selector`,
 * `-n`/`--namespace`, `-A`/`--all-namespaces`, `--sort-by`, and (CS-06b-2a)
 * `-L`/`--label-columns`, `--show-labels`.
 * Returns `null` when the token is not one of these flags.
 */
function consumeSharedFlag(
  tokens: Token[],
  idx: number,
  ast: FilterAst,
  labelParts: string[],
  fieldParts: string[],
): FlagOutcome | null {
  const tok = tokens[idx];
  const text = tok.text;
  const eq = text.indexOf("=");
  const name = eq >= 0 ? text.slice(0, eq) : text;
  const inline = eq >= 0 ? text.slice(eq + 1) : null;

  if (name === "-l" || name === "--selector") {
    let sel: string;
    if (inline !== null) {
      if (inline.trim() === "") {
        return {
          error: {
            message: `flag \`${name}\` needs a selector value`,
            start: tok.start,
            end: tok.end,
          },
        };
      }
      sel = inline;
      idx++;
    } else {
      const r = consumeSel(tokens, idx + 1, tok);
      if ("error" in r) return { error: r.error };
      sel = r.sel;
      idx = r.next;
    }
    if (parenDepth(sel) !== 0) {
      return {
        error: {
          message: "unbalanced parentheses in label selector",
          start: tok.start,
          end: tok.end,
        },
      };
    }
    labelParts.push(sel);
    return { next: idx };
  }

  if (name === "--field-selector") {
    let fsel: string;
    if (inline !== null) {
      if (inline.trim() === "") {
        return {
          error: {
            message: `flag \`${name}\` needs a selector value`,
            start: tok.start,
            end: tok.end,
          },
        };
      }
      fsel = inline;
      idx++;
    } else {
      const valTok = tokens[idx + 1];
      if (!valTok) {
        return {
          error: {
            message: `flag \`${name}\` needs a selector value`,
            start: tok.start,
            end: tok.end,
          },
        };
      }
      fsel = valTok.text;
      idx += 2;
    }
    fieldParts.push(fsel);
    return { next: idx };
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
        return {
          error: {
            message: `flag \`${name}\` needs a namespace value`,
            start: tok.start,
            end: tok.end,
          },
        };
      }
      value = t.text;
      valTok = t;
      idx += 2;
    }
    let scope: FilterScope;
    if (value.includes(",")) {
      // CS-06b-2a (UXR-12): a comma list is a namespace SUBSET — one watch per
      // namespace, merged in the UI; never widened to `-A` (design.md §DECISION).
      const distinct: string[] = [];
      for (const el of value.split(",")) {
        if (el === "") {
          return {
            error: {
              message: "empty namespace in the `-n` list — remove the extra `,`",
              start: valTok.start,
              end: valTok.end,
            },
          };
        }
        if (!isValidNamespace(el)) {
          return {
            error: {
              message: `invalid namespace \`${el}\` — must be a lowercase RFC 1123 label`,
              start: valTok.start,
              end: valTok.end,
            },
          };
        }
        if (!distinct.includes(el)) distinct.push(el); // de-duplicate, first wins
      }
      if (distinct.length > MAX_NAMESPACE_SUBSET) {
        return {
          error: {
            message: `too many namespaces in \`-n\` (max ${MAX_NAMESPACE_SUBSET}) — one watch per namespace`,
            start: valTok.start,
            end: valTok.end,
          },
        };
      }
      scope =
        distinct.length === 1
          ? { kind: "namespace", namespace: distinct[0] }
          : { kind: "namespaces", namespaces: distinct };
    } else {
      // CS-06 path — byte-for-byte unchanged.
      if (!isValidNamespace(value)) {
        return {
          error: {
            message: `invalid namespace \`${value}\` — must be a lowercase RFC 1123 label`,
            start: valTok.start,
            end: valTok.end,
          },
        };
      }
      scope = { kind: "namespace", namespace: value };
    }
    if (ast.scope !== null) {
      const msg =
        ast.scope.kind === "all"
          ? "cannot combine `-n` with `-A`/all-namespaces"
          : `only one namespace scope allowed (already \`${scopeNamespaces(ast.scope)}\`)`;
      return { error: { message: msg, start: tok.start, end: tok.end } };
    }
    ast.scope = scope;
    return { next: idx };
  }

  if (name === "-A" || name === "--all-namespaces") {
    if (ast.scope !== null) {
      const msg =
        ast.scope.kind !== "all"
          ? `cannot combine \`-A\`/all-namespaces with \`-n ${scopeNamespaces(ast.scope)}\``
          : "cannot repeat `-A`/all-namespaces";
      return { error: { message: msg, start: tok.start, end: tok.end } };
    }
    ast.scope = { kind: "all" };
    return { next: idx + 1 };
  }

  if (name === "-L" || name === "--label-columns") {
    // CS-06b-2a: label columns (local display; the watch opts into labels).
    let value: string;
    if (inline !== null) {
      value = inline;
      idx++;
    } else {
      const t = tokens[idx + 1];
      if (!t) {
        return {
          error: {
            message: `flag \`${name}\` needs a label-key list, e.g. -L app,tier`,
            start: tok.start,
            end: tok.end,
          },
        };
      }
      value = t.text;
      idx += 2;
    }
    const keys = ast.labelColumns ?? [];
    for (const el of value.split(",")) {
      if (el === "") {
        return {
          error: {
            message: "`-L`: empty label key — remove the extra `,`",
            start: tok.start,
            end: tok.end,
          },
        };
      }
      if (!isValidLabelKey(el)) {
        return {
          error: {
            message: `\`-L\`: invalid label key \`${el}\` — expected a Kubernetes label key (e.g. app or example.com/team)`,
            start: tok.start,
            end: tok.end,
          },
        };
      }
      if (!keys.includes(el)) keys.push(el); // merged across repeats, input order
    }
    if (keys.length > MAX_LABEL_COLUMNS) {
      return {
        error: {
          message: `too many label columns (max ${MAX_LABEL_COLUMNS})`,
          start: tok.start,
          end: tok.end,
        },
      };
    }
    ast.labelColumns = keys;
    return { next: idx };
  }

  if (name === "--show-labels") {
    // CS-06b-2a: bare only, idempotent; a value is never echoed.
    if (inline !== null) {
      return {
        error: {
          message: "`--show-labels` takes no value — use it bare",
          start: tok.start,
          end: tok.end,
        },
      };
    }
    ast.showLabels = true;
    return { next: idx + 1 };
  }

  if (name === "--sort-by") {
    if (ast.sort !== undefined) {
      return {
        error: { message: "--sort-by given twice — use it once", start: tok.start, end: tok.end },
      };
    }
    let value: string;
    let end: number;
    if (inline !== null) {
      if (inline === "") {
        return {
          error: {
            message: "flag `--sort-by` needs a path, e.g. --sort-by=.metadata.name",
            start: tok.start,
            end: tok.end,
          },
        };
      }
      value = inline;
      end = tok.end;
      idx++;
    } else {
      const t = tokens[idx + 1];
      if (!t) {
        return {
          error: {
            message: "flag `--sort-by` needs a path, e.g. --sort-by=.metadata.name",
            start: tok.start,
            end: tok.end,
          },
        };
      }
      value = t.text;
      end = t.end;
      idx += 2;
    }
    const r = parseSortPath(value);
    if (!r.ok) {
      return { error: { message: `\`--sort-by\`: ${r.message}`, start: tok.start, end } };
    }
    ast.sort = r.sort;
    return { next: idx };
  }

  return null;
}

/**
 * Merge + validate the server-side selectors (shared by typed and paste mode).
 * Returns a positioned error or `null`; mutates `ast` on success.
 */
function finishSelectors(
  ast: FilterAst,
  labelParts: string[],
  fieldParts: string[],
  input: string,
): FilterError | null {
  // Merge repeated selectors with "," (AND).
  if (labelParts.length > 0) ast.labelSelector = labelParts.join(",");
  if (fieldParts.length > 0) ast.fieldSelector = fieldParts.join(",");

  // Length caps first (so the message names the 4096 limit).
  if (ast.labelSelector && ast.labelSelector.length > MAX_SELECTOR_LENGTH) {
    return {
      message: `label selector is too long (max ${MAX_SELECTOR_LENGTH} characters)`,
      start: 0,
      end: input.length,
    };
  }
  if (ast.fieldSelector && ast.fieldSelector.length > MAX_SELECTOR_LENGTH) {
    return {
      message: `field selector is too long (max ${MAX_SELECTOR_LENGTH} characters)`,
      start: 0,
      end: input.length,
    };
  }

  // Client-side syntax (the API server stays the arbiter).
  if (ast.labelSelector) {
    const msg = validateLabelSelector(ast.labelSelector);
    if (msg) return { message: msg, start: 0, end: input.length };
  }
  if (ast.fieldSelector) {
    const msg = validateFieldSelector(ast.fieldSelector);
    if (msg) return { message: msg, start: 0, end: input.length };
  }
  return null;
}

/** `-o`/`--output` flag name for a token, or `null` (incl. attached `-owide`). */
function outputFlagName(text: string): string | null {
  const eq = text.indexOf("=");
  const name = eq >= 0 ? text.slice(0, eq) : text;
  if (name === "-o" || name === "--output") return name;
  if (text.startsWith("-o") && text.length > 2) return "-o"; // attached: -owide
  return null;
}

export function parseFilter(input: string): ParseResult {
  const fail = (error: FilterError): ParseResult => ({ ok: false, error });

  // CS-06b-1 caps — checked FIRST, before any other processing.
  if (input.length > MAX_FILTER_INPUT_LENGTH) {
    return fail({
      message: `filter is too long (max ${MAX_FILTER_INPUT_LENGTH} characters) — shorten it`,
      start: MAX_FILTER_INPUT_LENGTH,
      end: input.length,
    });
  }
  // CS-06b-2c-2 (cs-06b-2c-1 security review LOW-1; design.md D-1 — frozen):
  // control/bidi characters are rejected BEFORE tokenize, typed and paste mode
  // alike — same predicate as the route codec, own fixed message (cs-p1-hardening
  // C3: the typed filter says `filter`; the route codec keeps `route`). The error
  // points at the first offending code unit and never echoes the value.
  // A bare Tab/newline is rejected, not treated as whitespace. ONE exception,
  // required by the frozen cs-06b-1 paste test (`parse.kubectl.test.ts` line
  // continuations): outside quotes, `\` + LF (or `\` + CRLF) stays a line
  // continuation — tokenize drops the newline as whitespace and parsePaste
  // drops the lone `\` token, so no control character can enter an accepted
  // AST and every accepted AST still round-trips through the route codec
  // (Deviation 5 closed — see the route.ts header). Inside quotes (mirrors
  // tokenize's quote spans) there is no exception.
  let quote: string | null = null;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quote !== null) {
      if (c === quote) quote = null;
      else if (hasControlOrBidi(c)) {
        return fail({ message: CONTROL_CHARS_MESSAGE, start: i, end: i + 1 });
      }
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c === "\\") {
      if (input[i + 1] === "\n") {
        i++; // line continuation — skip the LF
        continue;
      }
      if (input[i + 1] === "\r" && input[i + 2] === "\n") {
        i += 2; // Windows line continuation — skip the CRLF
        continue;
      }
    }
    if (hasControlOrBidi(c)) {
      return fail({ message: CONTROL_CHARS_MESSAGE, start: i, end: i + 1 });
    }
  }
  const tokens = tokenize(input);
  if (tokens.length > MAX_FILTER_TOKENS) {
    return fail({
      message: `filter has too many tokens (max ${MAX_FILTER_TOKENS}) — shorten it`,
      start: tokens[MAX_FILTER_TOKENS].start,
      end: input.length,
    });
  }

  // Paste mode trigger (design.md §Paste mode, ruling Q7): kubectl/kubecolor/oc
  // + ≥1 more token, or `k get`. Bare prefixes stay free text.
  const first = tokens[0];
  if (
    first !== undefined &&
    tokens.length >= 2 &&
    ((first.text !== "k" && (PASTE_PREFIXES as readonly string[]).includes(first.text)) ||
      (first.text === "k" && tokens[1].text === "get"))
  ) {
    return parsePaste(tokens, input);
  }

  const ast: FilterAst = {
    scope: null,
    labelSelector: null,
    fieldSelector: null,
    terms: [],
  };
  const labelParts: string[] = [];
  const fieldParts: string[] = [];

  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx];
    const text = tok.text;

    if (text.startsWith("-")) {
      // ---- flag ----
      const shared = consumeSharedFlag(tokens, idx, ast, labelParts, fieldParts);
      if (shared !== null) {
        if ("error" in shared) return fail(shared.error);
        idx = shared.next;
        continue;
      }

      // -o / --output: only `wide` (a no-op kept in the AST — ruling Q5).
      const outName = outputFlagName(text);
      if (outName !== null) {
        const eq = text.indexOf("=");
        const inline = eq >= 0 ? text.slice(eq + 1) : null;
        let value: string;
        if (inline !== null) {
          value = inline;
          idx++;
        } else if (outName === "-o" && text.length > 2 && eq < 0) {
          value = text.slice(2); // attached -owide
          idx++;
        } else {
          const t = tokens[idx + 1];
          if (!t) {
            return fail({
              message: `flag \`${outName}\` needs a value — only \`-o wide\` is supported in the filter bar`,
              start: tok.start,
              end: tok.end,
            });
          }
          value = t.text;
          idx += 2;
        }
        if (value === "wide") {
          ast.output = "wide"; // repeating is idempotent
          continue;
        }
        // The bad value is never echoed.
        return fail({
          message: "only `-o wide` is supported in the filter bar",
          start: tok.start,
          end: tok.end,
        });
      }

      // unsupported flag — name only (text before `=`), never its value.
      const eq = text.indexOf("=");
      const name = eq >= 0 ? text.slice(0, eq) : text;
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
      // CS-06b-1: a known column + operator is a column term; anything else
      // stays free text (back-compat). Errors span the whole token.
      const col = parseColumnTerm(body, negate);
      if (col === null) {
        ast.terms.push({ kind: "text", value: body, negate });
      } else if (col.ok) {
        ast.terms.push(col.term);
      } else {
        return fail({ message: col.message, start: tok.start, end: tok.end });
      }
    }
    idx++;
  }

  const err = finishSelectors(ast, labelParts, fieldParts, input);
  if (err) return fail(err);
  return { ok: true, ast };
}

// ---------------------------------------------------------------------------
// Paste mode — `kubectl get pods …` (text parse only, NEVER executed)
// ---------------------------------------------------------------------------

/** Ignored without a value (an inline `=value` is dropped too). */
const PASTE_IGNORED_NO_VALUE: ReadonlySet<string> = new Set([
  "-w",
  "--watch",
  "--watch-only",
  "--no-headers",
  "--show-kind",
  "--ignore-not-found",
  "--show-managed-fields",
  "--insecure-skip-tls-verify",
]);

/** Ignored with a value (inline `=v` or the next token; missing is not an error). */
const PASTE_IGNORED_WITH_VALUE: ReadonlySet<string> = new Set([
  "--context",
  "--cluster",
  "--user",
  "--kubeconfig",
  "--token",
  "--server",
  "-s",
  "--as",
  "--as-group",
  "--as-uid",
  "--username",
  "--password",
  "--certificate-authority",
  "--client-certificate",
  "--client-key",
  "--tls-server-name",
  "--request-timeout",
  "--chunk-size",
  "--template",
  "-v",
  "--v",
]);

const POD_RESOURCE_KINDS: ReadonlySet<string> = new Set(["pods", "pod", "po"]);

/** Shell metacharacters rejected by the paste pre-scan (plus `$(`). */
const SHELL_CHARS = "|;&<>`";

/**
 * Extract the filter part of a pasted `kubectl get pods …` command. Nothing is
 * ever executed; credential/connection flags are dropped by NAME and their
 * values never reach the AST, chips or errors (design.md §Paste mode).
 */
/**
 * Flag name for paste-mode messages: text before `=` for long flags; only the
 * first two characters of an attached short flag (`-shttps://…` → `-s`) so a
 * value glued to the flag is never echoed (security review L1).
 */
function pastedFlagName(text: string): string {
  if (text.startsWith("--")) {
    const eq = text.indexOf("=");
    return eq >= 0 ? text.slice(0, eq) : text;
  }
  return text.slice(0, 2);
}

function parsePaste(rawTokens: Token[], input: string): ParseResult {
  const fail = (error: FilterError): ParseResult => ({ ok: false, error });

  // Pre-scan BEFORE any other paste rule: shell syntax is rejected at its
  // position — never truncated, never interpreted (ruling Q4).
  for (const tok of rawTokens) {
    if (tok.text === "\\") continue; // lone line-continuation token
    let offending: string | null = null;
    for (let i = 0; i < tok.text.length; i++) {
      const c = tok.text[i];
      if (SHELL_CHARS.includes(c)) {
        offending = c;
        break;
      }
      if (c === "$" && tok.text[i + 1] === "(") {
        offending = "$(";
        break;
      }
    }
    if (offending !== null) {
      return fail({
        message: `shell syntax \`${offending}\` is not supported — k8x never runs commands; paste only the \`kubectl get …\` part`,
        start: tok.start,
        end: tok.end,
      });
    }
  }

  // Drop lone `\` line-continuation tokens BEFORE the walk, so a flag that
  // takes a value always consumes the real value — otherwise `--token \ VALUE`
  // would swallow the `\` and turn VALUE into a pod name (security review M1).
  const tokens = rawTokens.filter((t) => t.text !== "\\");

  const ast: FilterAst = {
    scope: null,
    labelSelector: null,
    fieldSelector: null,
    terms: [], // no local terms are ever produced in paste mode
  };
  const labelParts: string[] = [];
  const fieldParts: string[] = [];
  const ignored: string[] = [];
  const noteIgnored = (name: string): void => {
    if (!ignored.includes(name)) ignored.push(name);
  };

  let sawVerb = false;
  let sawResource = false;
  let podName: string | null = null;
  let podNameTok: Token | null = null;

  let idx = 1; // tokens[0] is the prefix
  while (idx < tokens.length) {
    const tok = tokens[idx];
    const text = tok.text;
    if (text === "\\") {
      idx++;
      continue;
    }

    if (!text.startsWith("-")) {
      // ---- positional: get <pods|pod|po>[/<name>] [name] ----
      if (!sawVerb) {
        if (text !== "get") {
          return fail({
            message: "only `kubectl get pods …` can be pasted here — expected `get`",
            start: tok.start,
            end: tok.end,
          });
        }
        sawVerb = true;
        idx++;
        continue;
      }
      if (!sawResource) {
        const slash = text.indexOf("/");
        const kind = slash >= 0 ? text.slice(0, slash) : text;
        if (!POD_RESOURCE_KINDS.has(kind) || (slash >= 0 && text.indexOf("/", slash + 1) >= 0)) {
          return fail({
            message: "this view shows pods — `kubectl get <kind>` lands with CS-13a",
            start: tok.start,
            end: tok.end,
          });
        }
        sawResource = true;
        if (slash >= 0) {
          podName = text.slice(slash + 1);
          podNameTok = tok;
        }
        idx++;
        continue;
      }
      // Further positionals are pod names — at most ONE name in total.
      if (podName !== null) {
        return fail({
          message: "only one pod name is supported in a pasted command",
          start: tok.start,
          end: tok.end,
        });
      }
      podName = text;
      podNameTok = tok;
      idx++;
      continue;
    }

    // ---- flag ----
    const shared = consumeSharedFlag(tokens, idx, ast, labelParts, fieldParts);
    if (shared !== null) {
      // Shared-flag errors quote the offending value; in a paste that value may
      // be a credential (`-n --token=…`) — name the flag only (review L1).
      if ("error" in shared) {
        return fail({
          message: `invalid value for \`${pastedFlagName(text)}\` in pasted command`,
          start: shared.error.start,
          end: shared.error.end,
        });
      }
      idx = shared.next;
      continue;
    }

    const eq = text.indexOf("=");
    const name = pastedFlagName(text);
    // Inline value: `--flag=v`; for short flags pflag also accepts `-fv` / `-f=v`.
    const inline = text.startsWith("--")
      ? eq >= 0
        ? text.slice(eq + 1)
        : null
      : text.length > 2
        ? text.slice(text[2] === "=" ? 3 : 2)
        : null;

    // -o / --output: `wide` is kept; any other value is ignored by name.
    const outName = outputFlagName(text);
    if (outName !== null) {
      let value: string | null;
      if (inline !== null) {
        value = inline;
        idx++;
      } else if (outName === "-o" && text.length > 2 && eq < 0) {
        value = text.slice(2); // attached -oyaml etc.
        idx++;
      } else {
        const t = tokens[idx + 1];
        value = t ? t.text : null;
        idx += t ? 2 : 1;
      }
      if (value === "wide") ast.output = "wide";
      else noteIgnored(outName);
      continue;
    }

    if (PASTE_IGNORED_NO_VALUE.has(name)) {
      noteIgnored(name); // an inline `=value` is dropped too
      idx++;
      continue;
    }
    if (PASTE_IGNORED_WITH_VALUE.has(name)) {
      noteIgnored(name);
      // Consume the value (inline or next token); missing is not an error.
      // The value NEVER enters the AST, chips or errors.
      if (inline !== null) idx++;
      else idx += idx + 1 < tokens.length ? 2 : 1;
      continue;
    }

    // Unknown flag — error by NAME only; the pasted value is never echoed.
    return fail({
      message: `unsupported flag \`${name}\` in pasted command`,
      start: tok.start,
      end: tok.end,
    });
  }

  if (!sawVerb) {
    const anchor = tokens[0];
    return fail({
      message: "only `kubectl get pods …` can be pasted here — expected `get`",
      start: anchor.start,
      end: anchor.end,
    });
  }
  if (!sawResource) {
    const anchor = tokens[tokens.length - 1];
    return fail({
      message: "expected a resource after `get` — this view shows pods (e.g. `kubectl get pods …`)",
      start: anchor.start,
      end: anchor.end,
    });
  }
  if (podName !== null && podNameTok !== null) {
    if (podName.length === 0 || podName.length > 253 || !POD_NAME_RE.test(podName)) {
      return fail({
        message:
          'invalid pod name — must be a DNS-1123 subdomain (lowercase letters, digits, "-", "."; max 253 characters)',
        start: podNameTok.start,
        end: podNameTok.end,
      });
    }
    // Server-side requirement (ruling Q8), appended AFTER explicit parts.
    fieldParts.push(`metadata.name=${podName}`);
  }

  const err = finishSelectors(ast, labelParts, fieldParts, input);
  // Selector errors quote the requirement; in a paste a mis-ordered flag can
  // put a credential there (`-l --token=…`) — never echo it (review L1).
  if (err) {
    return fail({
      message:
        "invalid label or field selector in pasted command — check the -l / --field-selector values",
      start: err.start,
      end: err.end,
    });
  }
  if (ignored.length > 0) ast.ignored = ignored;
  return { ok: true, ast };
}

/**
 * One chip per condition: scope, then -l, then --field-selector, then terms in
 * input order, then sort, then output (CS-06b-1), then -L / --show-labels
 * (CS-06b-2a). `ignored` never chips.
 */
export function filterChips(ast: FilterAst): FilterChip[] {
  const chips: FilterChip[] = [];
  if (ast.scope) {
    chips.push(
      ast.scope.kind === "all"
        ? { key: "scope", label: "-A", source: "server" }
        : { key: "scope", label: `-n ${scopeNamespaces(ast.scope)}`, source: "server" },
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
  if (ast.sort) {
    // CS-06b-2b: descending keeps its `-` in the chip (`--sort-by=-<path>`).
    chips.push({
      key: "sort",
      label: `--sort-by=${ast.sort.desc === true ? "-" : ""}${ast.sort.path}`,
      source: "local",
    });
  }
  if (ast.output === "wide") {
    chips.push({ key: "output", label: "-o wide", source: "local" });
  }
  // CS-06b-2a: label display flags — local, after sort/output, -L first.
  if (ast.labelColumns !== undefined && ast.labelColumns.length > 0) {
    chips.push({ key: "labelColumns", label: `-L ${ast.labelColumns.join(",")}`, source: "local" });
  }
  if (ast.showLabels === true) {
    chips.push({ key: "showLabels", label: "--show-labels", source: "local" });
  }
  return chips;
}

/**
 * CS-06b-2a: the subscription must carry labels (`includeLabels`) — `-L`
 * keys or `--show-labels` present. Part of the App's server key: toggling it
 * resubscribes; changing WHICH keys does not.
 */
export function needsLabels(ast: FilterAst): boolean {
  return (ast.labelColumns !== undefined && ast.labelColumns.length > 0) || ast.showLabels === true;
}

/** True when the AST changes what the API server is asked for. */
export function hasServerPart(ast: FilterAst): boolean {
  return ast.scope !== null || ast.labelSelector !== null || ast.fieldSelector !== null;
}