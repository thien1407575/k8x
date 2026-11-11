/**
 * Safe regex compilation for the `/` filter (CS-06, UXR-4/29).
 *
 * The pattern is typed by the user but matched against untrusted cluster
 * strings — guard against ReDoS (design.md §Threat model):
 * - length cap {@link MAX_REGEX_LENGTH};
 * - reject nested unbounded quantifiers: a group that contains `+`, `*` or
 *   `{n,}` and is itself followed by `+`, `*`, `{n,}` (`(a+)+`, `(a*)*`,
 *   `(\w+\s?)+`);
 * - reject an alternation group followed by an unbounded quantifier
 *   (`(a|aa)+`, `(x|y)*`);
 * - reject backreferences (`\1`…`\9`);
 * - syntax errors are caught (`new RegExp` in try/catch) and reported.
 * Matching is case-insensitive (flag `i`), never global/sticky (no lastIndex state).
 *
 * STUB (red commit) — implementer fills in.
 */

export const MAX_REGEX_LENGTH = 256;

export type RegexResult =
  | { ok: true; re: RegExp }
  | { ok: false; message: string };

export function compileSafeRegex(source: string): RegexResult {
  void source;
  return { ok: false, message: "not implemented (CS-06 stub)" };
}
