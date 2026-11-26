/**
 * CS-49 (design §2.2): the mutation dialog offers Retry only when trying again can
 * succeed — a k8s conflict, throttle or transient server error. Everything else
 * (desktop-only, validation, auth, config, not found, cancelled, safe cluster, unknown
 * shapes) fails closed.
 */
const RETRYABLE_K8S_CODES: ReadonlySet<number> = new Set([409, 429, 500, 502, 503, 504]);

export function isRetryableError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { kind?: unknown; code?: unknown };
  return e.kind === "k8s" && typeof e.code === "number" && RETRYABLE_K8S_CODES.has(e.code);
}
