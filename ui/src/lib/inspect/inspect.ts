/**
 * Inspector helpers (CS-08a — ui-shell §5.2 "Inspector", §9 untrusted
 * content; frozen in openspec/changes/cs-08a-row-keys-describe/design.md
 * §TypeScript). Pure module: no React, no IPC.
 *
 * Every string coming from `PodDescribe` is untrusted cluster data. Rust
 * already sanitizes (control/bidi → U+FFFD, capped); the UI sanitizes AGAIN
 * through `sanitizeLogText` (CS-15) before display — defence in depth — and
 * renders text nodes only.
 *
 * - `inspectorTarget(pod)` = `pod/<name>`; `podOfInspectorTarget(target)` =
 *   the name, `null` unless `target` is `pod/<non-empty>`.
 * - `displayText(s)`: `null`/`undefined`/`""` → `"—"`; else `sanitizeLogText(s)`.
 * - `quantityOf(list, resource)`: the `value` of the entry named `resource`
 *   (sanitized), else `"—"` — **never** `"0"` (UXR-30 #5).
 * - `stateText(state)`:
 *   running → `Running` (+ ` since <startedAt>` when known);
 *   waiting → `Waiting` (+ ` (<reason>)` when known);
 *   terminated → `Terminated` + ` (<reason>, exit <code>)` / ` (<reason>)` /
 *   ` (exit <code>)` depending on what is known;
 *   unknown → `Unknown`. Reason/time pass through `displayText` rules
 *   (sanitized).
 * - `envSourceText(env)`: value → the value (sanitized; `""` → `""`, Rust
 *   already put `***REDACTED***` for sensitive names); secretKeyRef →
 *   `secret <name>/<key>`; configMapKeyRef → `configmap <name>/<key>`;
 *   fieldRef → `field <path>`; resourceFieldRef → `resource <resource>`;
 *   unknown → `—`. Never anything else — there is no Secret value to show.
 * - `qosText(q)`: the class name, `null` → `"—"`.
 */
import type { ContainerStateInfo, EnvVarInfo, QosClass, ResourceQuantity } from "../api";

/** `target` prefix of pod `inspector` activities. */
export const INSPECTOR_TARGET_PREFIX = "pod/";

export function inspectorTarget(pod: string): string {
  return `${INSPECTOR_TARGET_PREFIX}${pod}`;
}

export function podOfInspectorTarget(target: string): string | null {
  // STUB (CS-08a [red]) — implementer: see module docs.
  void target;
  return null;
}

export function displayText(s: string | null | undefined): string {
  // STUB (CS-08a [red]) — implementer: see module docs.
  void s;
  return "";
}

export function quantityOf(list: readonly ResourceQuantity[], resource: string): string {
  // STUB (CS-08a [red]) — implementer: see module docs.
  void list;
  void resource;
  return "";
}

export function stateText(state: ContainerStateInfo): string {
  // STUB (CS-08a [red]) — implementer: see module docs.
  void state;
  return "";
}

export function envSourceText(env: EnvVarInfo): string {
  // STUB (CS-08a [red]) — implementer: see module docs.
  void env;
  return "";
}

export function qosText(qos: QosClass | null): string {
  // STUB (CS-08a [red]) — implementer: see module docs.
  void qos;
  return "";
}
