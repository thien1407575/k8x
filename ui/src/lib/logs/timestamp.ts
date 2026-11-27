/**
 * Readable log timestamps (CS-50, design.md §3). Pure; no `Date`, so there is
 * no float rounding, no nanosecond loss and no host-timezone dependence.
 */

const RFC3339 = /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:(Z)|([+-])(\d{2}):(\d{2}))$/;

const pad2 = (n: number): string => String(n).padStart(2, "0");

/**
 * `short` = UTC `HH:MM:SS.mmm` (fraction truncated, never rounded up);
 * `full` = the input unchanged. Anything that is not RFC 3339 is returned raw.
 */
export function formatLogTs(ts: string): { short: string; full: string } {
  const m = RFC3339.exec(ts);
  if (m === null) return { short: ts, full: ts };
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = Number(m[3]);
  const offH = m[7] === undefined ? 0 : Number(m[7]);
  const offM = m[8] === undefined ? 0 : Number(m[8]);
  if (hh > 23 || mm > 59 || ss > 60 || offH > 23 || offM > 59) return { short: ts, full: ts };
  const sign = m[6] === "-" ? -1 : 1;
  const minutes = (((hh * 60 + mm - sign * (offH * 60 + offM)) % 1440) + 1440) % 1440;
  const ms = (m[4] ?? "").padEnd(3, "0").slice(0, 3);
  return {
    short: `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}:${pad2(ss)}.${ms}`,
    full: ts,
  };
}
