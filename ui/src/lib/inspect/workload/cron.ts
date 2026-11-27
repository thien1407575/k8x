/**
 * CS-47 — CronJob next run (FROZEN interface, design.md §4). Slice 47-1 replaces the body only.
 * No dependency (#36): a small 5-field evaluator. UTC / absent timeZone only; any other zone is
 * reported as `unsupported` (open question 2), never guessed.
 */
export type NextRun =
  | { kind: "at"; at: Date }
  | { kind: "invalid" }
  | { kind: "unsupported"; reason: string };

const MACROS: Readonly<Record<string, string>> = {
  "@hourly": "0 * * * *",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@weekly": "0 0 * * 0",
  "@monthly": "0 0 1 * *",
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
};

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const HORIZON_DAYS = 8 * 366;

type Field = { values: Set<number>; star: boolean };

function valueOf(tok: string, names: readonly string[] | null, nameBase: number): number | null {
  if (/^\d{1,2}$/.test(tok)) return Number(tok);
  if (names !== null) {
    const i = names.indexOf(tok.toUpperCase());
    if (i >= 0) return i + nameBase;
  }
  return null;
}

function parseField(src: string, min: number, max: number, names: readonly string[] | null, nameBase: number): Field | null {
  const values = new Set<number>();
  for (const part of src.split(",")) {
    if (part === "") return null;
    const pieces = part.split("/");
    if (pieces.length > 2) return null;
    const rangePart = pieces[0];
    const stepPart = pieces[1];
    let lo: number;
    let hi: number;
    if (rangePart === "*" || rangePart === "?") {
      lo = min;
      hi = max;
    } else {
      const ends = rangePart.split("-");
      if (ends.length > 2) return null;
      const a = valueOf(ends[0], names, nameBase);
      if (a === null) return null;
      lo = a;
      if (ends.length === 1) {
        if (stepPart !== undefined) return null; // `a/n` is outside the supported grammar
        hi = a;
      } else {
        const b = valueOf(ends[1], names, nameBase);
        if (b === null) return null;
        hi = b;
      }
    }
    let step = 1;
    if (stepPart !== undefined) {
      if (!/^\d+$/.test(stepPart)) return null;
      step = Number(stepPart);
      if (step < 1) return null;
    }
    if (lo < min || hi > max || lo > hi) return null;
    for (let v = lo; v <= hi; v += step) values.add(v);
  }
  return values.size === 0 ? null : { values, star: src.startsWith("*") || src.startsWith("?") };
}

type Spec = { minute: Field; hour: Field; dom: Field; month: Field; dow: Field };

function parse(schedule: string): Spec | null {
  const trimmed = schedule.trim();
  const expr = trimmed.startsWith("@") ? MACROS[trimmed.toLowerCase()] : trimmed;
  if (expr === undefined) return null;
  const parts = expr.split(/\s+/);
  if (parts.length !== 5) return null;
  const minute = parseField(parts[0], 0, 59, null, 0);
  const hour = parseField(parts[1], 0, 23, null, 0);
  const dom = parseField(parts[2], 1, 31, null, 0);
  const month = parseField(parts[3], 1, 12, MONTHS, 1);
  const dowRaw = parseField(parts[4], 0, 7, DAYS, 0); // 7 = Sunday, folded below
  if (!minute || !hour || !dom || !month || !dowRaw) return null;
  const dow: Field = { values: new Set([...dowRaw.values].map((v) => v % 7)), star: dowRaw.star };
  return { minute, hour, dom, month, dow };
}

function dayMatches(spec: Spec, day: Date): boolean {
  if (!spec.month.values.has(day.getUTCMonth() + 1)) return false;
  const domOk = spec.dom.values.has(day.getUTCDate());
  const dowOk = spec.dow.values.has(day.getUTCDay());
  return !spec.dom.star && !spec.dow.star ? domOk || dowOk : domOk && dowOk;
}

function isUtc(tz: string | null | undefined): boolean {
  return tz === undefined || tz === null || tz === "" || tz === "UTC" || tz === "Etc/UTC";
}

/** First instant strictly after `from` that matches `schedule`, in UTC.
 *  Supports `*`, `a`, `a-b`, step `/n` (`*` or `a-b` base), comma lists, month/day names, and the
 *  @hourly @daily @midnight @weekly @monthly @yearly @annually macros. When both day-of-month and
 *  day-of-week are restricted, either matching is enough (Vixie cron). Search horizon 8 years (Feb 29). */
export function nextRunOf(schedule: string, from: Date, timeZone?: string | null): NextRun {
  const spec = typeof schedule === "string" ? parse(schedule) : null;
  if (spec === null || !(from instanceof Date) || Number.isNaN(from.getTime())) return { kind: "invalid" };
  if (!isUtc(timeZone)) return { kind: "unsupported", reason: `timeZone ${String(timeZone)}` };

  const startMs = Math.floor(from.getTime() / MINUTE_MS) * MINUTE_MS + MINUTE_MS; // next whole minute
  const firstDay = Math.floor(startMs / DAY_MS) * DAY_MS;
  const hours = [...spec.hour.values].sort((a, b) => a - b);
  const minutes = [...spec.minute.values].sort((a, b) => a - b);

  for (let i = 0; i <= HORIZON_DAYS; i++) {
    const base = firstDay + i * DAY_MS;
    if (!dayMatches(spec, new Date(base))) continue;
    for (const h of hours) {
      for (const m of minutes) {
        const t = base + h * HOUR_MS + m * MINUTE_MS;
        if (t >= startMs) return { kind: "at", at: new Date(t) };
      }
    }
  }
  return { kind: "invalid" };
}
