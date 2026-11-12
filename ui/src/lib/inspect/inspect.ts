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
import { sanitizeLogText } from "../logs/text";

/** `target` prefix of pod `inspector` activities. */
export const INSPECTOR_TARGET_PREFIX = "pod/";

export function inspectorTarget(pod: string): string {
  return `${INSPECTOR_TARGET_PREFIX}${pod}`;
}

export function podOfInspectorTarget(target: string): string | null {
  if (!target.startsWith(INSPECTOR_TARGET_PREFIX)) return null;
  const name = target.slice(INSPECTOR_TARGET_PREFIX.length);
  return name.length > 0 ? name : null;
}

export function displayText(s: string | null | undefined): string {
  if (s === null || s === undefined || s === "") return "—";
  return sanitizeLogText(s);
}

export function quantityOf(list: readonly ResourceQuantity[], resource: string): string {
  const entry = list.find((q) => q.resource === resource);
  // Absent resource → "—", never a fabricated "0" (UXR-30 #5).
  return entry ? sanitizeLogText(entry.value) : "—";
}

export function stateText(state: ContainerStateInfo): string {
  switch (state.state) {
    case "running":
      return state.startedAt ? `Running since ${displayText(state.startedAt)}` : "Running";
    case "waiting":
      return state.reason ? `Waiting (${displayText(state.reason)})` : "Waiting";
    case "terminated": {
      const reason = state.reason ? displayText(state.reason) : null;
      // exitCode 0 is a real value — test against null, not truthiness.
      const exit = state.exitCode !== null && state.exitCode !== undefined ? `exit ${state.exitCode}` : null;
      if (reason !== null && exit !== null) return `Terminated (${reason}, ${exit})`;
      if (reason !== null) return `Terminated (${reason})`;
      if (exit !== null) return `Terminated (${exit})`;
      return "Terminated";
    }
    default:
      return "Unknown";
  }
}

export function envSourceText(env: EnvVarInfo): string {
  const from = env.from;
  switch (from.source) {
    case "value":
      // Literal value verbatim (Rust already redacted sensitive names); an
      // empty value stays empty — NOT "—".
      return sanitizeLogText(from.value);
    case "secretKeyRef":
      return `secret ${displayText(from.name)}/${displayText(from.key)}`;
    case "configMapKeyRef":
      return `configmap ${displayText(from.name)}/${displayText(from.key)}`;
    case "fieldRef":
      return `field ${displayText(from.path)}`;
    case "resourceFieldRef":
      return `resource ${displayText(from.resource)}`;
    default:
      return "—";
  }
}

export function qosText(qos: QosClass | null): string {
  return qos === null ? "—" : qos;
}
