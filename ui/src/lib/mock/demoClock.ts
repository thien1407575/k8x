/**
 * CS-54 D2 — one clock for the web demo. Source data stays anchored at
 * `DEMO_ANCHOR` (so `demo.test.ts` is unchanged); the API boundary in
 * `lib/api.ts` shifts every timestamp by `now − anchor`, so "Age" and
 * "Created" agree on any day the demo is opened.
 *
 * This is the ONLY demo module that reads the clock (`demoShiftMs`); every
 * other function is pure and takes the shift explicitly. Never feed an
 * already-rebased value back in (it would shift twice): data modules never
 * call this file, only `api.ts` does, once per returned value.
 */
import { DEMO_ANCHOR } from "./demoShared";

/** Keys of a document that hold a timestamp (D2). */
const TIME_KEYS: ReadonlySet<string> = new Set([
  "creationTimestamp",
  "firstTimestamp",
  "lastTimestamp",
  "lastTransition",
  "startedAt",
  "finishedAt",
  "notAfter",
  "notBefore",
  "renewalTime",
  "createdAt",
  "eventTime",
  "lastUpdated",
]);

/**
 * `Date.now() − DEMO_ANCHOR` in ms, floored to whole seconds; the single clock
 * read of the demo. Whole seconds keep a row's `createdAt` and its manifest's
 * `creationTimestamp` identical when two adapter calls straddle a few ms.
 */
export function demoShiftMs(): number {
  return Math.floor((Date.now() - Date.parse(DEMO_ANCHOR)) / 1000) * 1000;
}

/** Shift one RFC 3339 timestamp; unparseable text and a zero shift pass through. */
export function rebaseIso(iso: string, shiftMs: number): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || shiftMs === 0) return iso;
  const out = new Date(t + shiftMs).toISOString();
  // Keep the input style: "…:00Z" stays without milliseconds.
  return iso.includes(".") ? out : out.replace(".000Z", "Z");
}

/** Shift `createdAt` of a table row (a fresh object; `null` stays `null`). */
export function rebaseRow<T extends { createdAt: string | null }>(row: T, shiftMs: number): T {
  return { ...row, createdAt: row.createdAt === null ? null : rebaseIso(row.createdAt, shiftMs) };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Walk a JSON-like value and shift only the keys that hold times (plus
 * `extraKeys`). Returns a new value; the input is never mutated.
 */
export function rebaseDeep(value: unknown, shiftMs: number, extraKeys: readonly string[] = []): unknown {
  if (Array.isArray(value)) return value.map((v) => rebaseDeep(v, shiftMs, extraKeys));
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const isTime = TIME_KEYS.has(k) || extraKeys.includes(k);
    out[k] = isTime && typeof v === "string" ? rebaseIso(v, shiftMs) : rebaseDeep(v, shiftMs, extraKeys);
  }
  return out;
}
