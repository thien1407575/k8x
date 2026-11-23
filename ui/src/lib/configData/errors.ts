/**
 * CS-24 24-2 — STATIC error copy for the config-data UI (design.md "Error
 * mapping"; design-gate rulings 5/6; OQ-24-25). Server text (`hint`,
 * `message`, `reason` other than the fixed tokens) is NEVER rendered.
 *
 * `IpcError.kind:"notFound"` means "cluster not connected" (connection-level
 * banner) — it is NOT a missing object and never maps to "<Kind> not found".
 */

/** Minimal structural view of an `IpcError` rejection (never trusted text). */
type ErrorShape = { kind?: unknown; code?: unknown; reason?: unknown };

function shape(err: unknown): ErrorShape {
  return typeof err === "object" && err !== null ? (err as ErrorShape) : {};
}

/** Row-level reveal error (feature B13; ruling 6). */
export function revealErrorText(err: unknown): string {
  const e = shape(err);
  if (e.kind === "k8s") {
    if (e.code === 403) return "No permission to read Secret";
    if (e.code === 404) return "Not found";
    if (e.code === 429 && e.reason === "RevealThrottled") {
      return "Too many reveals — wait a minute and try again";
    }
  }
  return "Could not reveal this key.";
}

/**
 * Panel-level load error (design-gate ruling 5): k8s 403/404 map to static
 * "<Kind>" text WITHOUT a Retry (the condition is not transient); every
 * other failure gets the generic static text + Retry. `fatal` marks the
 * 403/404 case so the section can hide the Retry button.
 */
export function panelErrorText(err: unknown, kind: "ConfigMap" | "Secret" | "Pod"): { text: string; fatal: boolean } {
  const e = shape(err);
  if (e.kind === "k8s") {
    if (e.code === 403) return { text: `No permission to read ${kind}`, fatal: true };
    if (e.code === 404) return { text: `${kind} not found`, fatal: true };
  }
  const text =
    kind === "Pod"
      ? "Could not load config references. Check the cluster connection, then retry."
      : "Could not load data. Check the cluster connection, then retry.";
  return { text, fatal: false };
}

/** Row status for a `RefValue` / `KeyList` `notFound` / `forbidden` variant. */
export function refStatusText(
  variant: "notFound" | "forbidden",
  kind: "configMap" | "secret",
  optional: boolean,
): string {
  const kindLabel = kind === "configMap" ? "ConfigMap" : "Secret";
  if (variant === "forbidden") return `No permission to read ${kindLabel}`;
  return optional ? "optional, not found" : "Not found";
}