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

export function ageText(secs: number | null): string {
  // CS-08b-1 STUB — implementer: module contract.
  void secs;
  return "";
}

export function eventAgeText(e: KubeEvent): string {
  // CS-08b-1 STUB — implementer: module contract.
  void e;
  return "";
}

export function eventTypeText(e: KubeEvent): string {
  // CS-08b-1 STUB — implementer: module contract.
  void e;
  return "";
}

export function isWarningEvent(e: KubeEvent): boolean {
  // CS-08b-1 STUB — implementer: module contract.
  void e;
  return false;
}

export function eventSourceText(e: KubeEvent): string {
  // CS-08b-1 STUB — implementer: module contract.
  void e;
  return "";
}

export function eventMessageText(e: KubeEvent): string {
  // CS-08b-1 STUB — implementer: module contract.
  void e;
  return "";
}

export function eventsHeading(r: ResourceEvents): string {
  // CS-08b-1 STUB — implementer: module contract.
  void r;
  return "";
}
