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
 * - security-review MEDIUM-2: a risky group (contains a repeat quantifier or
 *   alternation) followed by ANY repeat > 1 is rejected too — bounded counts
 *   like `(a|aa){20}` / `(\w+){12}` are exponential as well; only `?`,
 *   `{0,1}`, `{1}` may follow such a group;
 * - at most {@link MAX_UNBOUNDED_QUANTIFIERS} unbounded quantifiers in total
 *   (`\w*\w*\w*…` / `.*a.*b.*c` chains are polynomial blow-ups);
 * - reject backreferences (`\1`…`\9`);
 * - syntax errors are caught (`new RegExp` in try/catch) and reported.
 * Matching is case-insensitive (flag `i`), never global/sticky (no lastIndex state).
 */

export const MAX_REGEX_LENGTH = 256;
/** Max `+` / `*` / `{n,}` in one pattern (polynomial-backtracking bound). */
export const MAX_UNBOUNDED_QUANTIFIERS = 2;
/**
 * Max choice points (optional `?` quantifiers + `|` branches) in one pattern:
 * each one can double the backtracking paths (`a?`×n`a`×n, repeated
 * `(a|aa)` groups). 2^10 paths per position stays cheap. Heuristic only —
 * follow-up: match in a Worker with a time budget (security-review CS-06).
 */
export const MAX_CHOICE_POINTS = 10;

export type RegexResult =
  | { ok: true; re: RegExp }
  | { ok: false; message: string };

/** One paren group's risk flags while scanning. */
type Frame = { unbounded: boolean; alternation: boolean };

/**
 * Max repetitions allowed by the quantifier starting at `src[i]`:
 * `Infinity` for `+`, `*`, `{n,}`; the upper bound for `{n}` / `{n,m}`;
 * 1 for `?`; `null` when `src[i]` is not a quantifier (a malformed `{` is
 * a literal in JS regex).
 */
function quantifierMaxAt(src: string, i: number): number | null {
  const c = src[i];
  if (c === "+" || c === "*") return Infinity;
  if (c === "?") return 1;
  if (c !== "{") return null;
  let j = i + 1;
  const loStart = j;
  while (j < src.length && src[j] >= "0" && src[j] <= "9") j++;
  if (j === loStart) return null;
  const lo = Number(src.slice(loStart, j));
  if (src[j] === "}") return lo;
  if (src[j] !== ",") return null;
  j++;
  const hiStart = j;
  while (j < src.length && src[j] >= "0" && src[j] <= "9") j++;
  if (src[j] !== "}") return null;
  return j === hiStart ? Infinity : Number(src.slice(hiStart, j));
}

/** True when `src[i]` starts a quantifier that repeats more than once. */
function repeatQuantifierAt(src: string, i: number): boolean {
  const max = quantifierMaxAt(src, i);
  return max !== null && max > 1;
}

/**
 * Scan the pattern for catastrophic-backtracking shapes and backreferences.
 * Returns a rejection reason, or `null` when the shape is acceptable (syntax
 * is validated separately by `new RegExp`).
 */
function scanUnsafe(source: string): string | null {
  const stack: Frame[] = [{ unbounded: false, alternation: false }];
  let unboundedCount = 0;
  let choicePoints = 0;
  const tooManyChoices = `too many optional parts or alternatives (max ${MAX_CHOICE_POINTS}) risk slow matching`;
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
      if ((frame.unbounded || frame.alternation) && repeatQuantifierAt(source, i + 1)) {
        return frame.alternation && !frame.unbounded
          ? "a repeated alternation group risks catastrophic backtracking"
          : "nested repeat quantifiers risk catastrophic backtracking";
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
    if (c === "|") {
      if (top) top.alternation = true;
      if (++choicePoints > MAX_CHOICE_POINTS) return tooManyChoices;
    } else if (c === "?" && i > 0 && !"(+*?}".includes(source[i - 1] ?? "")) {
      // Optional quantifier (not a group prefix `(?` nor a lazy suffix).
      if (++choicePoints > MAX_CHOICE_POINTS) return tooManyChoices;
    } else {
      const max = quantifierMaxAt(source, i);
      if (max !== null && max > 1) {
        // Any repeat inside a group makes the group risky to repeat again.
        if (top) top.unbounded = true;
        if (max === Infinity) {
          unboundedCount++;
          if (unboundedCount > MAX_UNBOUNDED_QUANTIFIERS) {
            return `too many unbounded quantifiers (max ${MAX_UNBOUNDED_QUANTIFIERS}) risk slow matching`;
          }
        }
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
