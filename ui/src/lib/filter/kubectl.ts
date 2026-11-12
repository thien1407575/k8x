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
 */
import type { FilterAst } from "./parse";

export type KubectlTarget = {
  /** Activity's pinned kubeconfig context (→ `--context`). */
  context: string;
  /** Activity's pinned namespace, or `"*"` (ALL_NAMESPACES) for all. */
  namespace: string;
};

export type KubectlCommand =
  | { ok: true; command: string; omitted: string[] }
  | { ok: false; message: string };

/**
 * POSIX shell quoting: a non-empty string made only of
 * `[A-Za-z0-9_./:=,@%+-]` is returned as is; anything else (incl. `""`) is
 * wrapped in `'…'` with each `'` written as `'\''`.
 */
export function shellQuote(value: string): string {
  return value; // CS-06b-1 STUB
}

export function toKubectl(ast: FilterAst, target: KubectlTarget): KubectlCommand {
  void ast;
  void target;
  return { ok: false, message: "Copy as kubectl is not implemented yet (CS-06b-1 stub)" };
}
