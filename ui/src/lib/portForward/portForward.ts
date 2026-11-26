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
import { Channel } from "@tauri-apps/api/core";
import { isDemoMode, isMockMode } from "../api";
import { demoListPortForwards, demoStartPortForward, demoStopPortForward } from "../mock/demoWrites";
import {
  commands,
  type ContainerKind,
  type IpcError,
  type PortForwardEndReason,
  type PortForwardEvent,
  type PortForwardInfo,
  type PortInfo_Serialize,
} from "../bindings";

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

/** Unwrap the tauri-specta `typedError` result; rethrow the `IpcError` as-is. */
async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: IpcError }>,
): Promise<T> {
  const settled = await result;
  if (settled.status === "error") throw settled.error;
  return settled.data;
}

/** Start a forward; `onEnded` receives the reason of an `ended` event. */
export async function startPortForward(
  args: StartPortForwardArgs,
  onEnded: (reason: PortForwardEndReason) => void,
): Promise<PortForwardHandle> {
  if (isDemoMode()) return demoStartPortForward(args); // CS-54: simulated, `onEnded` never fires
  if (isMockMode()) throw new Error(PORT_FORWARD_NEEDS_DESKTOP);

  // ONE Channel per forward; the handler is set BEFORE the invoke so an
  // early `ended` is delivered too. The only event is `ended`.
  const channel = new Channel<PortForwardEvent>();
  let stopped = false;

  channel.onmessage = (message: PortForwardEvent): void => {
    if (stopped) return;
    if (message.type === "ended") onEnded(message.reason);
  };

  // ONLY these five keys cross the boundary (design §4.1 — never a
  // host/bind address, context, kubeconfig or container).
  const request = {
    clusterId: args.clusterId,
    namespace: args.namespace,
    pod: args.pod,
    remotePort: args.remotePort,
    localPort: args.localPort,
  };

  let info: PortForwardInfo;
  try {
    info = await unwrap(commands.portForwardStart(request, channel));
  } catch (err) {
    stopped = true; // nothing is delivered after a failed start
    throw err; // the typed IpcError, verbatim
  }
  const id = info.forwardId;

  return {
    info,
    stop: async (): Promise<void> => {
      if (stopped) return; // idempotent — no second IPC
      stopped = true; // cuts delivery at once, even before Rust confirms
      try {
        await unwrap(commands.portForwardStop(id));
      } catch {
        // Already gone (ended removes the forward) or window closing —
        // stop must never reject during teardown.
      }
    },
  };
}

/**
 * Stop a forward listed by the backend that has no local handle (e.g. after a
 * webview reload). Never rejects; mock mode is a no-op.
 */
export async function stopPortForwardById(forwardId: string): Promise<void> {
  if (isDemoMode()) return demoStopPortForward(forwardId);
  if (isMockMode()) return;
  try {
    await unwrap(commands.portForwardStop(forwardId));
  } catch {
    // Already ended, or not owned by this window — nothing to stop.
  }
}

/** Live forwards of this window (counters included). Mock mode ⇒ `[]`. */
export async function listPortForwards(): Promise<PortForwardInfo[]> {
  if (isDemoMode()) return demoListPortForwards();
  if (isMockMode()) return [];
  return unwrap(commands.portForwardList());
}

const LOCAL_PORT_MESSAGE = "Local port must be between 1024 and 65535 (empty = any free port).";
const REMOTE_PORT_MESSAGE = "Remote port must be between 1 and 65535.";

/** Local port field: trimmed `""` or `"0"` ⇒ 0 (any free port); else 1024–65535 digits only. */
export function parseLocalPort(text: string): PortParse {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed === "0") return { ok: true, port: 0 };
  if (!/^\d+$/.test(trimmed)) return { ok: false, message: LOCAL_PORT_MESSAGE };
  const port = Number(trimmed);
  if (port < MIN_LOCAL_PORT || port > 65535) return { ok: false, message: LOCAL_PORT_MESSAGE };
  return { ok: true, port };
}

/** Remote (pod) port field: 1–65535, digits only. */
export function parseRemotePort(text: string): PortParse {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return { ok: false, message: REMOTE_PORT_MESSAGE };
  const port = Number(trimmed);
  if (port < 1 || port > 65535) return { ok: false, message: REMOTE_PORT_MESSAGE };
  return { ok: true, port };
}

/** Main containers only, TCP only (protocol absent or "TCP"), spec order, first occurrence of a port wins. */
export function declaredPorts(containers: ReadonlyArray<PortedContainer>): DeclaredPort[] {
  const out: DeclaredPort[] = [];
  const seen = new Set<number>();
  for (const container of containers) {
    if (container.kind !== "main") continue;
    for (const port of container.ports) {
      if (port.protocol !== null && port.protocol !== "TCP") continue;
      if (seen.has(port.containerPort)) continue;
      seen.add(port.containerPort);
      out.push({ container: container.name, name: port.name, port: port.containerPort });
    }
  }
  return out;
}

/** `127.0.0.1:<localPort>` — the copyable address. */
export function localAddress(info: Pick<PortForwardInfo, "localPort">): string {
  return `127.0.0.1:${info.localPort}`;
}

/** User-facing text for an `ended` reason (ui-ux §2.5 copy). */
export function endedMessage(reason: PortForwardEndReason): string {
  switch (reason.kind) {
    case "podNotFound":
      return "The pod no longer exists, so this forward was closed.";
    case "forbidden":
      return "Access was denied: you need permission on pods/portforward in this namespace.";
    case "clusterDisconnected":
      return "The cluster disconnected, so this forward was closed. Start it again after reconnecting.";
    case "listenerFailed":
      return "The local listener on 127.0.0.1 failed, so this forward was closed.";
  }
}

/** Statusbar badge accessible label; `null` when there is no active forward (badge hidden). */
export function activeForwardsLabel(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? "1 active port forward" : `${count} active port forwards`;
}
