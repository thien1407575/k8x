/**
 * CS-40 (slice 40-2) — pure helpers for the pods table Ports column, the
 * sort-by-first-port header and the text filter. STUB: the planner commits the
 * frozen signatures with the red tests; the implementer fills the bodies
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

const NOT_IMPLEMENTED = "CS-40 40-2: not implemented";

/** Cell text: distinct `port` / `port/PROTO` (TCP bare) joined by ", "; `"—"` when none. */
export function portsCellText(_ports: readonly PodPort[] | undefined): string {
  throw new Error(NOT_IMPLEMENTED);
}

/** Tooltip: one `name:port/PROTO` (or `port/PROTO`) per line, spec order; none → `"No declared ports"`. */
export function portsTooltip(_ports: readonly PodPort[] | undefined): string {
  throw new Error(NOT_IMPLEMENTED);
}

/** Port number of the first declared port (spec order), else `null`. */
export function firstPort(_ports: readonly PodPort[] | undefined): number | null {
  throw new Error(NOT_IMPLEMENTED);
}

/** Numeric compare of first ports; `null` is LAST in BOTH directions; ties → 0. */
export function comparePorts(
  _a: readonly PodPort[] | undefined,
  _b: readonly PodPort[] | undefined,
  _dir: "asc" | "desc",
): number {
  throw new Error(NOT_IMPLEMENTED);
}

/** Strings the text filter matches against: per port `"8080"`, `"8080/TCP"` and the name (when any). */
export function portsFilterStrings(_ports: readonly PodPort[] | undefined): string[] {
  throw new Error(NOT_IMPLEMENTED);
}

/** Declared TCP ports (the only ones `port-forward` supports), spec order, one entry per port number. */
export function tcpPorts(_ports: readonly PodPort[] | undefined): PodPort[] {
  throw new Error(NOT_IMPLEMENTED);
}
