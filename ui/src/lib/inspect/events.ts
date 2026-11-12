/**
 * Inspector Events helpers (CS-08b-1 — frozen in
 * openspec/changes/cs-08b-inspector-events/design.md §TypeScript; test
 * `events.test.ts`). Pure module: no React, no IPC.
 *
 * Every string of a `KubeEvent` is untrusted cluster data. Rust already
 * sanitizes (control/bidi/zero-width → U+FFFD, URL userinfo masked, capped);
 * the UI sanitizes AGAIN through `displayText` (CS-08a → `sanitizeLogText`)
 * and renders text nodes only.
 *
 * - `ageText(secs)`: kubectl-style, same rules as the pods table AGE column —
 *   `null` → `"—"`; `< 60` → `"<n>s"`; `< 3600` → `"<n>m"`; `< 86400` →
 *   `"<n>h"`; else `"<n>d"` (floor).
 * - `eventAgeText(e)`: `ageText(e.ageSecs)`; when `e.count > 1` AND
 *   `e.firstAgeSecs !== null` → `"<age> (x<count> over <ageText(firstAgeSecs)>)"`
 *   (kubectl describe "Age" column).
 * - `eventTypeText(e)`: `"Normal" | "Warning" | "Other"` (the wire value).
 * - `isWarningEvent(e)`: `e.type === "Warning"`.
 * - `eventSourceText(e)`: `displayText(e.source)` (`—` when absent).
 * - `eventMessageText(e)`: `displayText(e.message)` (`—` when absent).
 * - `eventsHeading(r)`: `"Events"` when empty; else `"Events (<n>)"`, and
 *   with warnings `"Events (<n> · <w> warning)"` / `"… <w> warnings)"`.
 */
import type { KubeEvent, ResourceEvents } from "../api";
import { displayText } from "./inspect";

export function ageText(secs: number | null): string {
  if (secs === null) return "—";
  if (secs < 60) return `${Math.floor(secs)}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  if (secs < 86_400) return `${Math.floor(secs / 3600)}h`;
  return `${Math.floor(secs / 86_400)}d`;
}

export function eventAgeText(e: KubeEvent): string {
  const age = ageText(e.ageSecs);
  if (e.count > 1 && e.firstAgeSecs !== null) {
    return `${age} (x${e.count} over ${ageText(e.firstAgeSecs)})`;
  }
  return age;
}

export function eventTypeText(e: KubeEvent): string {
  return e.type;
}

export function isWarningEvent(e: KubeEvent): boolean {
  return e.type === "Warning";
}

export function eventSourceText(e: KubeEvent): string {
  return displayText(e.source);
}

export function eventMessageText(e: KubeEvent): string {
  return displayText(e.message);
}

export function eventsHeading(r: ResourceEvents): string {
  const n = r.events.length;
  if (n === 0) return "Events";
  const w = r.events.filter(isWarningEvent).length;
  if (w === 0) return `Events (${n})`;
  const word = w === 1 ? "warning" : "warnings";
  return `Events (${n} · ${w} ${word})`;
}
