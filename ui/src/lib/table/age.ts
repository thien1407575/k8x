/**
 * CS-35 S2 (35-2): one age formatter for every list (P2), two units at most.
 * Frozen interface: design.md section 2. Tests: age.test.ts.
 */

import { EMPTY_GLYPH } from "./emptyGlyph";

const MIN = 60;
const HOUR = 3_600;
const DAY = 86_400;
const YEAR = 365 * DAY;

function pair(big: number, bigUnit: string, rest: number, restUnit: string): string {
  return rest > 0 ? `${big}${bigUnit}${rest}${restUnit}` : `${big}${bigUnit}`;
}

/** Seconds to "42s", "14m", "4h12m", "3d4h", "2y40d" (365-day years). null/NaN = em dash; negative = "0s". */
export function formatAgeShort(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || Number.isNaN(secs)) return EMPTY_GLYPH;
  const s = Math.floor(secs);
  if (s <= 0) return "0s";
  if (s < MIN) return `${s}s`;
  if (s < HOUR) return `${Math.floor(s / MIN)}m`;
  if (s < DAY) return pair(Math.floor(s / HOUR), "h", Math.floor((s % HOUR) / MIN), "m");
  if (s < YEAR) return pair(Math.floor(s / DAY), "d", Math.floor((s % DAY) / HOUR), "h");
  return pair(Math.floor(s / YEAR), "y", Math.floor((s % YEAR) / DAY), "d");
}

/** ISO timestamp to age at `nowMs`; null or unparsable = em dash; future = "0s". */
export function formatAgeFromIso(iso: string | null | undefined, nowMs: number): string {
  if (iso === null || iso === undefined) return EMPTY_GLYPH;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return EMPTY_GLYPH;
  return formatAgeShort((nowMs - t) / 1000);
}
