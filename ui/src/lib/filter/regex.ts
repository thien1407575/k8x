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
 */

export const MAX_REGEX_LENGTH = 256;

export type RegexResult =
  | { ok: true; re: RegExp }
  | { ok: false; message: string };

/** One paren group's risk flags while scanning. */
type Frame = { unbounded: boolean; alternation: boolean };

/** True when `src[i]` starts an unbounded quantifier (`+`, `*`, `{n,}`). */
function unboundedQuantifierAt(src: string, i: number): boolean {
  const c = src[i];
  if (c === "+" || c === "*") return true;
  if (c === "{") {
    // `{n,}` (open upper bound) is unbounded; `{n}` / `{n,m}` are bounded.
    let j = i + 1;
    while (j < src.length && src[j] >= "0" && src[j] <= "9") j++;
    if (src[j] !== ",") return false; // `{n}` or malformed → not unbounded here
    j++;
    while (j < src.length && src[j] >= "0" && src[j] <= "9") j++;
    return src[j] === "}"; // `{n,}` or `{n,}` with digits before `}`
  }
  return false;
}

/**
 * Scan the pattern for catastrophic-backtracking shapes and backreferences.
 * Returns a rejection reason, or `null` when the shape is acceptable (syntax
 * is validated separately by `new RegExp`).
 */
function scanUnsafe(source: string): string | null {
  const stack: Frame[] = [{ unbounded: false, alternation: false }];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === "\\") {
      const next = source[i + 1];
      if (next !== undefined && next >= "1" && next <= "9") {
        return "backreferences (\\1…\\9) are not allowed in filters";
      }
      i += 2; // skip the escaped char
      continue;
    }
    if (c === "[") {
      // Character class: quantifiers/alternation inside are literal. Skip to
      // the closing `]` ( honour `\]` ).
      i++;
      while (i < source.length && source[i] !== "]") {
        i += source[i] === "\\" ? 2 : 1;
      }
      i++; // step past `]` (or end)
      continue;
    }
    if (c === "(") {
      stack.push({ unbounded: false, alternation: false });
      i++;
      continue;
    }
    if (c === ")") {
      const frame = stack.pop() ?? { unbounded: false, alternation: false };
      if (
        (frame.unbounded || frame.alternation) &&
        unboundedQuantifierAt(source, i + 1)
      ) {
        return frame.alternation && !frame.unbounded
          ? "an alternation group followed by an unbounded quantifier risks catastrophic backtracking"
          : "nested unbounded quantifiers risk catastrophic backtracking";
      }
      // Bubble the child's risk up: its content is also inside the parent.
      const parent = stack[stack.length - 1];
      if (parent) {
        parent.unbounded ||= frame.unbounded;
        parent.alternation ||= frame.alternation;
      }
      i++;
      continue;
    }
    const top = stack[stack.length - 1];
    if (top) {
      if (c === "|" ) {
        top.alternation = true;
      } else if (c === "+" || c === "*") {
        top.unbounded = true;
      } else if (c === "{" && unboundedQuantifierAt(source, i)) {
        top.unbounded = true;
      }
    }
    i++;
  }
  return null;
}

export function compileSafeRegex(source: string): RegexResult {
  if (source.length > MAX_REGEX_LENGTH) {
    return {
      ok: false,
      message: `pattern is too long (max ${MAX_REGEX_LENGTH} characters)`,
    };
  }
  const unsafe = scanUnsafe(source);
  if (unsafe) {
    return { ok: false, message: unsafe };
  }
  try {
    // Case-insensitive, never global/sticky (no shared lastIndex state).
    return { ok: true, re: new RegExp(source, "i") };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, message: `invalid pattern: ${detail}` };
  }
}
