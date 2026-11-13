/**
 * "Copy as kubectl" (CS-06b-1, UXR-29 #7, ui-shell §6.1 C8) — pure, no I/O.
 *
 * Builds the `kubectl get pods …` command equivalent to the APPLIED filter.
 * The output is meant to be pasted into a user's shell, and every value in it
 * is untrusted (context names come from kubeconfig, selectors are typed or
 * pasted) — design.md §Copy as kubectl + threat model (frozen):
 *
 * - Shape (fixed order, single spaces):
 *   `kubectl get pods --context <ctx> (-n <ns> | -A) [-l <sel>]
 *    [--field-selector <fsel>] [--sort-by=<path>] [-o wide]`
 *   - scope: `ast.scope` wins; else `target.namespace` (`"*"` → `-A`).
 * - Every value goes through {@link shellQuote} (POSIX `sh`).
 * - Any value containing a control character (U+0000–U+001F, U+007F) →
 *   `ok:false` (no command is produced — a newline would run a 2nd command
 *   on paste). Empty context → `ok:false`.
 * - Local conditions have no kubectl form: text/regex/column terms are NOT
 *   emitted; their chip labels are returned in `omitted` (input order).
 * - `ast.ignored` (paste mode) is never emitted.
 * - CS-06b-2a (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §Copy as
 *   kubectl): a namespace SUBSET scope (`-n a,b`) has no single kubectl form →
 *   `ok:false` with a message containing `namespace` (never `-A`, never one of
 *   the namespaces). `-L <keys>` (keys joined by `,`, shell-quoted) and
 *   `--show-labels` are appended after `-o wide`, in that order.
 *
 * CS-06b-2b (openspec/changes/cs-06b-2b-columns-views/design.md §kubectl.ts —
 * frozen; tests `sort.desc.test.ts`): the ONLY 2b change is a refusal of a
 * DESCENDING sort (`ast.sort.desc`) — kubectl has no descending sort. Checked
 * after the subset refusal; the message contains `descending`.
 */
import { columnTermLabel } from "./columns";
import type { FilterAst, FilterTerm } from "./parse";

export type KubectlTarget = {
  /** Activity's pinned kubeconfig context (→ `--context`). */
  context: string;
  /** Activity's pinned namespace, or `"*"` (ALL_NAMESPACES) for all. */
  namespace: string;
};

export type KubectlCommand =
  | { ok: true; command: string; omitted: string[] }
  | { ok: false; message: string };

/** Characters that never need quoting in POSIX `sh` (design.md §Copy as kubectl). */
const SAFE_TOKEN_RE = /^[A-Za-z0-9_./:=,@%+-]+$/;

/**
 * True when the value contains a character never safe to emit into a shell
 * line: C0 (U+0000–U+001F), DEL, C1 (U+0080–U+009F, incl. NEL), LRM/RLM,
 * LINE/PARAGRAPH SEPARATOR, and bidi embeddings/overrides/isolates (U+202A–
 * U+202E, U+2066–U+2069) that can make a pasted command look different from
 * what runs (security review L3).
 */
function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
    if (code === 0x200e || code === 0x200f || code === 0x2028 || code === 0x2029) return true;
    if ((code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) return true;
  }
  return false;
}

/**
 * POSIX shell quoting: a non-empty string made only of
 * `[A-Za-z0-9_./:=,@%+-]` is returned as is; anything else (incl. `""`) is
 * wrapped in `'…'` with each `'` written as `'\''`.
 */
export function shellQuote(value: string): string {
  // A leading `=` is zsh equals-expansion (`=ls` → `/bin/ls`): always quote it.
  if (value.length > 0 && !value.startsWith("=") && SAFE_TOKEN_RE.test(value)) return value;
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/** Chip label of a local term — identical to `filterChips` (input order). */
function termLabel(term: FilterTerm): string {
  if (term.kind === "text") return term.negate ? `!${term.value}` : term.value;
  if (term.kind === "regex") return term.negate ? `!/${term.source}/` : `/${term.source}/`;
  return columnTermLabel(term);
}

export function toKubectl(ast: FilterAst, target: KubectlTarget): KubectlCommand {
  if (target.context === "") {
    return {
      ok: false,
      message: "cannot build a kubectl command — the activity has no pinned context",
    };
  }

  // CS-06b-2a: a namespace SUBSET has no single kubectl form — refuse it
  // (never `-A`, never one of the namespaces; design.md §Copy as kubectl).
  if (ast.scope !== null && ast.scope.kind === "namespaces") {
    return {
      ok: false,
      message:
        "a namespace subset has no single kubectl command — run `kubectl get pods -n <namespace>` once per namespace",
    };
  }

  // CS-06b-2b: kubectl has no descending sort — refuse it (checked after the
  // subset refusal; design.md §kubectl.ts, D3).
  if (ast.sort?.desc === true) {
    return {
      ok: false,
      message:
        "a descending sort has no kubectl equivalent — kubectl sorts ascending only; remove the `-` from --sort-by to copy",
    };
  }

  // Scope: the applied AST wins; otherwise the activity pin ("*" = all).
  const namespace =
    ast.scope !== null
      ? ast.scope.kind === "namespace"
        ? ast.scope.namespace
        : null
      : target.namespace === "*"
        ? null
        : target.namespace;

  // Every value that would be emitted is untrusted — refuse control characters
  // before building anything (the message never echoes the value).
  const emitted = [
    target.context,
    namespace,
    ast.labelSelector,
    ast.fieldSelector,
    ast.sort?.path,
    ast.labelColumns?.join(","),
  ];
  if (emitted.some((v) => v != null && hasControlChar(v))) {
    return {
      ok: false,
      message: "cannot build a kubectl command — a value contains control characters",
    };
  }

  const parts = ["kubectl", "get", "pods", "--context", shellQuote(target.context)];
  if (namespace === null) {
    parts.push("-A");
  } else {
    parts.push("-n", shellQuote(namespace));
  }
  if (ast.labelSelector !== null) parts.push("-l", shellQuote(ast.labelSelector));
  if (ast.fieldSelector !== null) parts.push("--field-selector", shellQuote(ast.fieldSelector));
  if (ast.sort) parts.push(`--sort-by=${shellQuote(ast.sort.path)}`);
  if (ast.output === "wide") parts.push("-o", "wide");
  // CS-06b-2a: label display flags after `-o wide`, in this order.
  if (ast.labelColumns !== undefined && ast.labelColumns.length > 0) {
    parts.push("-L", shellQuote(ast.labelColumns.join(",")));
  }
  if (ast.showLabels === true) parts.push("--show-labels");

  return {
    ok: true,
    command: parts.join(" "),
    omitted: ast.terms.map(termLabel),
  };
}