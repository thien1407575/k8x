/**
 * Session-only Prometheus target store (CS-32 slice 32-3, Q4).
 *
 * STUB (red): signatures FROZEN, bodies placeholders. Contract — test
 * `promTarget.test.ts`. The target is a `namespace/service:port` string kept
 * in a module-level Map keyed by cluster id; it is never persisted (no web
 * storage, config or IPC) and never reachable by agent commands.
 */

export type ParsedTarget = { ok: true; spec: string } | { ok: false; error: string };

/**
 * Trim, then validate like Rust `parse_target`: namespace DNS-1123 label,
 * service DNS-1035 label, port 1..=65535 (no leading zero) or an IANA
 * service name. The error is a static string and never echoes the input.
 */
export function parseTargetInput(_raw: string): ParsedTarget {
  return { ok: false, error: "" };
}

/** The target chosen for this cluster in this window session, or `null`. */
export function getTarget(_clusterId: string): string | null {
  return null;
}

/** Stores a VALID spec (invalid -> ignored, returns `false`). */
export function setTarget(_clusterId: string, _spec: string): boolean {
  return false;
}

export function clearTarget(_clusterId: string): void {}

/** Test helper: forget every target. */
export function resetTargets(): void {}
