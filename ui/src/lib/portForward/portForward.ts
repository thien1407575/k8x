/**
 * Port-forward IPC adapter + pure helpers (CS-11-2, Zone C). The only module
 * that calls the `port_forward_*` commands. Frozen contract:
 * openspec/changes/cs-11-port-forward/design.md §4.1 (pinned by
 * `portForward.test.ts`).
 *
 * Rules (implementer):
 *   - ONE `Channel` per forward; `onmessage` set BEFORE the invoke; the only
 *     event is `ended` (forwarded as its reason); none after `stop()` or a
 *     failed start;
 *   - the request carries exactly `clusterId`, `namespace`, `pod`,
 *     `remotePort`, `localPort` — never a host/bind address, context,
 *     kubeconfig or container;
 *   - `isMockMode()` ⇒ `startPortForward` rejects with
 *     `PORT_FORWARD_NEEDS_DESKTOP` and `listPortForwards` resolves `[]`, no IPC;
 *   - `stop()` idempotent (second call = no IPC; never rejects); typed
 *     `IpcError`s from start/list rethrown verbatim.
 */
import type { ContainerKind, PortForwardEndReason, PortForwardInfo, PortInfo_Serialize } from "../bindings";

export type { PortForwardEndReason, PortForwardInfo };

/** Mock mode ⇒ `startPortForward` rejects with this message (no IPC). */
export const PORT_FORWARD_NEEDS_DESKTOP = "Port forwarding needs the k8x desktop app.";

/** Lowest local port the dialog accepts (empty / 0 = any free port). */
export const MIN_LOCAL_PORT = 1024;

export type StartPortForwardArgs = {
  clusterId: string;
  namespace: string;
  pod: string;
  remotePort: number;
  /** `0` = any free port. */
  localPort: number;
};

export type PortForwardHandle = {
  /** Snapshot returned by `port_forward_start` (bound port included). */
  info: PortForwardInfo;
  /** Idempotent; a second call is a no-op (no IPC); never rejects. */
  stop(): Promise<void>;
};

/** One declared container port offered by the dialog's picker. */
export type DeclaredPort = { container: string; name: string | null; port: number };

export type PortParse = { ok: true; port: number } | { ok: false; message: string };

/** Container shape `declaredPorts` reads (subset of `ContainerDescribe`). */
export type PortedContainer = {
  name: string;
  kind: ContainerKind;
  ports: ReadonlyArray<PortInfo_Serialize>;
};

const NOT_IMPLEMENTED = "port-forward UI not implemented";

/** Start a forward; `onEnded` receives the reason of an `ended` event. */
export async function startPortForward(
  args: StartPortForwardArgs,
  onEnded: (reason: PortForwardEndReason) => void,
): Promise<PortForwardHandle> {
  void args;
  void onEnded;
  throw new Error(NOT_IMPLEMENTED);
}

/** Live forwards of this window (counters included). Mock mode ⇒ `[]`. */
export async function listPortForwards(): Promise<PortForwardInfo[]> {
  throw new Error(NOT_IMPLEMENTED);
}

/** Local port field: trimmed `""` or `"0"` ⇒ 0 (any free port); else 1024–65535 digits only. */
export function parseLocalPort(text: string): PortParse {
  void text;
  return { ok: false, message: NOT_IMPLEMENTED };
}

/** Remote (pod) port field: 1–65535, digits only. */
export function parseRemotePort(text: string): PortParse {
  void text;
  return { ok: false, message: NOT_IMPLEMENTED };
}

/** Main containers only, TCP only (protocol absent or "TCP"), spec order, first occurrence of a port wins. */
export function declaredPorts(containers: ReadonlyArray<PortedContainer>): DeclaredPort[] {
  void containers;
  return [];
}

/** `127.0.0.1:<localPort>` — the copyable address. */
export function localAddress(info: Pick<PortForwardInfo, "localPort">): string {
  void info;
  return NOT_IMPLEMENTED;
}

/** User-facing text for an `ended` reason. */
export function endedMessage(reason: PortForwardEndReason): string {
  void reason;
  return NOT_IMPLEMENTED;
}

/** Statusbar badge accessible label; `null` when there is no active forward (badge hidden). */
export function activeForwardsLabel(count: number): string | null {
  void count;
  return NOT_IMPLEMENTED;
}
