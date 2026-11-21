/**
 * Session-only Prometheus target store (CS-32 slice 32-3, Q4).
 *
 * Contract — test `promTarget.test.ts`. The target is a `namespace/service:port`
 * string kept in a module-level Map keyed by cluster id; it is never persisted
 * (no web storage, config or IPC) and never reachable by agent commands.
 */

export type ParsedTarget = { ok: true; spec: string } | { ok: false; error: string };

const TARGET_ERROR = "Enter the Prometheus target as namespace/service:port (lowercase letters, digits and '-').";

const NAMESPACE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const SERVICE = /^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$/;
const NUMERIC_PORT = /^[1-9][0-9]{0,4}$/;
const PORT_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function validPort(port: string): boolean {
  if (/^[0-9]+$/.test(port)) return NUMERIC_PORT.test(port) && Number(port) <= 65535;
  return port.length <= 15 && PORT_NAME.test(port) && /[a-z]/.test(port);
}

/**
 * Trim, then validate like Rust `parse_target`: namespace DNS-1123 label,
 * service DNS-1035 label, port 1..=65535 (no leading zero) or an IANA
 * service name. The error is a static string and never echoes the input.
 */
export function parseTargetInput(raw: string): ParsedTarget {
  const spec = raw.trim();
  const m = /^([^/:]+)\/([^/:]+):([^/:]+)$/.exec(spec);
  if (m && NAMESPACE.test(m[1]) && SERVICE.test(m[2]) && validPort(m[3])) return { ok: true, spec };
  return { ok: false, error: TARGET_ERROR };
}

const targets = new Map<string, string>();

/** The target chosen for this cluster in this window session, or `null`. */
export function getTarget(clusterId: string): string | null {
  return targets.get(clusterId) ?? null;
}

/** Stores a VALID spec (invalid -> ignored, returns `false`). */
export function setTarget(clusterId: string, spec: string): boolean {
  const parsed = parseTargetInput(spec);
  if (!parsed.ok) return false;
  targets.set(clusterId, parsed.spec);
  return true;
}

export function clearTarget(clusterId: string): void {
  targets.delete(clusterId);
}

/** Test helper: forget every target. */
export function resetTargets(): void {
  targets.clear();
}
