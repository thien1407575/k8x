/**
 * Log level detection (CS-50, design.md §2). Pure, derived at render time.
 *
 * Only the first 256 characters are inspected and every pattern is linear
 * (anchored or simple alternation, no nested quantifiers), so untrusted log
 * text cannot trigger catastrophic backtracking.
 */

export type LogLevel = "error" | "warn" | "info" | "debug";

/** Text tag per level: level is never conveyed by colour alone. */
export const LEVEL_TAG: Record<LogLevel, string> = {
  error: "ERR",
  warn: "WARN",
  info: "INFO",
  debug: "DBG",
};

/** Existing colour tokens (contrast pinned by index.css.test.ts). */
export const LEVEL_CLASS: Record<LogLevel, string> = {
  error: "text-err",
  warn: "text-warn",
  info: "text-info",
  debug: "text-faint",
};

const SCAN_LIMIT = 256;

const WORDS: Record<string, LogLevel> = {
  fatal: "error",
  panic: "error",
  crit: "error",
  critical: "error",
  error: "error",
  err: "error",
  warn: "warn",
  warning: "warn",
  info: "info",
  notice: "info",
  debug: "debug",
  trace: "debug",
};

const LOGFMT = /(?:^|\s)(?:level|lvl|severity)=["']?([A-Za-z]+)/i;
const JSON_KEY = /"(?:level|lvl|severity)"\s*:\s*"([A-Za-z]+)"/i;
const KLOG = /^([IWEF])\d{4}\s/;
const LEADING =
  /^(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\s+)?\[?([A-Za-z]+)(?![A-Za-z0-9_])/;

const KLOG_LEVEL: Record<string, LogLevel> = { I: "info", W: "warn", E: "error", F: "error" };

function fromWord(word: string | undefined): LogLevel | null {
  if (word === undefined) return null;
  return WORDS[word.toLowerCase()] ?? null;
}

/** Level of one log line, or `null` when it carries no recognisable level. */
export function detectLogLevel(text: string): LogLevel | null {
  const head = text.slice(0, SCAN_LIMIT);
  const byKey = fromWord(LOGFMT.exec(head)?.[1]) ?? fromWord(JSON_KEY.exec(head)?.[1]);
  if (byKey !== null) return byKey;
  const klog = KLOG.exec(head);
  if (klog?.[1] !== undefined) return KLOG_LEVEL[klog[1]] ?? null;
  return fromWord(LEADING.exec(head)?.[1]);
}
