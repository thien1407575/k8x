/**
 * CS-40 (slice 40-2) — pure helpers for the pods table Ports column, the
 * sort-by-first-port header and the text filter. Frozen signatures
 * (openspec/changes/cs-40-pod-columns-actions/design.md §3). Tests:
 * `podPorts.test.ts`.
 *
 * Port data is untrusted cluster text (names) already sanitised + capped by Rust
 * (`PodRow.ports`); everything here returns plain strings for text nodes / `title`
 * attributes — never markup.
 */

export type PodPortProtocol = "TCP" | "UDP" | "SCTP";

/** Structural copy of the wire `PodPortRow` (kept local so this module needs no bindings change). */
export type PodPort = {
  container: string;
  name?: string | null;
  port: number;
  protocol: PodPortProtocol;
};

/** More distinct ports than this collapse into a `+N` suffix in the cell. */
export const MAX_PORTS_IN_CELL = 4;

function portLabel(p: PodPort): string {
  return p.protocol === "TCP" ? String(p.port) : `${p.port}/${p.protocol}`;
}

/** Distinct by (port, protocol), first occurrence wins, spec order. */
function distinctPorts(ports: readonly PodPort[]): PodPort[] {
  const seen = new Set<string>();
  const out: PodPort[] = [];
  for (const p of ports) {
    const key = `${p.port}/${p.protocol}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

/** Cell text: distinct `port` / `port/PROTO` (TCP bare) joined by ", "; `"—"` when none. */
export function portsCellText(ports: readonly PodPort[] | undefined): string {
  const all = distinctPorts(ports ?? []);
  if (all.length === 0) return "—";
  const shown = all.slice(0, MAX_PORTS_IN_CELL).map(portLabel).join(", ");
  const rest = all.length - MAX_PORTS_IN_CELL;
  return rest > 0 ? `${shown} +${rest}` : shown;
}

/** Tooltip: one `name:port/PROTO` (or `port/PROTO`) per line, spec order; none → `"No declared ports"`. */
export function portsTooltip(ports: readonly PodPort[] | undefined): string {
  if (ports === undefined || ports.length === 0) return "No declared ports";
  return ports
    .map((p) => {
      const base = `${p.port}/${p.protocol}`;
      return p.name ? `${p.name}:${base}` : base;
    })
    .join("\n");
}

/** Port number of the first declared port (spec order), else `null`. */
export function firstPort(ports: readonly PodPort[] | undefined): number | null {
  const first = ports?.[0];
  return first === undefined ? null : first.port;
}

/** Numeric compare of first ports; `null` is LAST in BOTH directions; ties → 0. */
export function comparePorts(
  a: readonly PodPort[] | undefined,
  b: readonly PodPort[] | undefined,
  dir: "asc" | "desc",
): number {
  const pa = firstPort(a);
  const pb = firstPort(b);
  if (pa === null || pb === null) {
    if (pa === pb) return 0;
    return pa === null ? 1 : -1;
  }
  return dir === "asc" ? pa - pb : pb - pa;
}

/** Strings the text filter matches against: per port `"8080"`, `"8080/TCP"` and the name (when any). */
export function portsFilterStrings(ports: readonly PodPort[] | undefined): string[] {
  const out: string[] = [];
  for (const p of ports ?? []) {
    out.push(String(p.port), `${p.port}/${p.protocol}`);
    if (p.name) out.push(p.name);
  }
  return out;
}

/** Declared TCP ports (the only ones `port-forward` supports), spec order, one entry per port number. */
export function tcpPorts(ports: readonly PodPort[] | undefined): PodPort[] {
  const seen = new Set<number>();
  const out: PodPort[] = [];
  for (const p of ports ?? []) {
    if (p.protocol !== "TCP" || seen.has(p.port)) continue;
    seen.add(p.port);
    out.push(p);
  }
  return out;
}
