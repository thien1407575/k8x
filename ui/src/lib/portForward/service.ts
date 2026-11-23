/**
 * CS-25-2 (Zone C) - pure helpers + frozen types for Service port-forward.
 * Openspec: openspec/changes/cs-25-service-port-forward (design.md §4,
 * ui-ux.md §4, tasks.md "25-2 kickoff"). Contract pinned by `service.test.ts`.
 *
 * No IO, no React, no IPC here. Cluster JSON is untrusted DATA: every reader
 * tolerates missing/hostile shapes (never throws, never reads prototypes).
 */
import type { PortForwardEndReason, PortForwardInfo } from "./portForward";

/** CS-11 cap: forwards per window (backend re-checks). */
export const MAX_FORWARDS_PER_WINDOW = 8;

/** Disabled reason shown on every row + the header button at the cap. */
export const CAP_REACHED_REASON = "Port-forward limit reached (8 per window)";

/** Service-level disabled reasons (ui-ux.md §4 proposed copy). */
export const EXTERNAL_NAME_REASON = "ExternalName Services cannot be forwarded";
export const NO_SELECTOR_REASON = "Service has no selector";

/**
 * The three Service-state failures the backend sends as wire kind `invalid`
 * (OQ-25-8/9/15). ONE shared constant: the popover heading rule matches on
 * these exact strings; every other `invalid` is a port problem.
 */
export const SERVICE_STATE_MESSAGES: readonly string[] = [
  "No ready endpoints",
  "ExternalName services cannot be port-forwarded",
  "Service has no selector, so there are no pods to forward to",
];

/** One declared Service port as the UI needs it. `reason === null` => forwardable. */
export type ServicePortRow = {
  name: string | null;
  port: number;
  /** `TCP` when absent in the object. */
  protocol: string;
  targetPort: string | number | null;
  reason: string | null;
};

export type ServiceForwardModel = {
  /** `spec.ports` order. */
  ports: ServicePortRow[];
  /** Service-level reason (ExternalName / no selector) or `null`. */
  blockedReason: string | null;
};

/** What the popover hands back / what `ServiceForwardController.start` receives. */
export type StartServiceForwardArgs = {
  namespace: string;
  service: string;
  servicePort: number;
  /** `0` = any free port. */
  localPort: number;
};

/** A Service forward that ended; kept client-side until Restart or Dismiss. */
export type EndedServiceForward = {
  /** Registry id of the ended forward (Dismiss key). */
  forwardId: string;
  namespace: string;
  service: string;
  servicePort: number;
  localPort: number;
  reason: PortForwardEndReason;
};

/**
 * Everything `ObjectBody` (Service section) needs from the App. IPC lives in
 * the App wiring (`startServicePortForward` in `lib/api.ts`), never in the
 * component. Absent prop => the Service section renders exactly as in 21-2d
 * (no row buttons, no header button).
 */
export type ServiceForwardController = {
  /** Live forwards of this window (all kinds; the cap counts all of them). */
  forwards: ReadonlyArray<PortForwardInfo>;
  /** Ended Service forwards (any Service; the section filters by its own). */
  ended: ReadonlyArray<EndedServiceForward>;
  /** `false` => Restart is disabled for `clusterDisconnected` rows. */
  connected: boolean;
  /** Resolves when started; rejects with the typed `IpcError` (or an `Error`). */
  start: (args: StartServiceForwardArgs) => Promise<void>;
  stop: (forwardId: string) => void;
  dismiss: (forwardId: string) => void;
};

/** Plain-object reader (never arrays, never prototypes). */
function rec(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Forwardability of a Service object (parsed JSON document). Never throws on hostile shapes. */
export function serviceForwardModel(doc: unknown): ServiceForwardModel {
  const spec = rec(rec(doc)?.spec) ?? {};
  // Gate order mirrors the backend resolver: ExternalName -> no selector ->
  // per-port protocol (design.md §2; a Service-level reason wins).
  let blockedReason: string | null = null;
  if (spec.type === "ExternalName") blockedReason = EXTERNAL_NAME_REASON;
  else {
    const selector = rec(spec.selector);
    if (selector === null || Object.keys(selector).length === 0) blockedReason = NO_SELECTOR_REASON;
  }
  const ports: ServicePortRow[] = [];
  for (const entry of Array.isArray(spec.ports) ? spec.ports : []) {
    const p = rec(entry);
    if (p === null) continue;
    const port = p.port;
    // A declared port is an integer 1..=65535; anything else is skipped.
    if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) continue;
    const name = typeof p.name === "string" && p.name !== "" ? p.name : null;
    const protocol = typeof p.protocol === "string" && p.protocol !== "" ? p.protocol : "TCP";
    const targetPort = typeof p.targetPort === "string" || typeof p.targetPort === "number" ? p.targetPort : null;
    const reason = blockedReason ?? (protocol === "TCP" ? null : `${protocol} is not supported`);
    ports.push({ name, port, protocol, targetPort, reason });
  }
  return { ports, blockedReason };
}

/**
 * Default local port: the service port if >= 1024 and not used as `localPort`
 * by any forward in `forwards` (this window), else `0` (auto).
 */
export function defaultLocalPort(
  servicePort: number,
  forwards: ReadonlyArray<Pick<PortForwardInfo, "localPort">>,
): number {
  if (servicePort < 1024) return 0;
  return forwards.some((f) => f.localPort === servicePort) ? 0 : servicePort;
}

/** The forward started from `(namespace, service, servicePort)`; the LAST match wins; none => `undefined`. */
export function findServiceForward(
  forwards: ReadonlyArray<PortForwardInfo>,
  namespace: string,
  service: string,
  servicePort: number,
): PortForwardInfo | undefined {
  let found: PortForwardInfo | undefined;
  for (const f of forwards) {
    if (f.namespace === namespace && f.service === service && f.servicePort === servicePort) found = f;
  }
  return found;
}

/** `true` when the window is at the CS-11 cap (`forwards.length >= MAX_FORWARDS_PER_WINDOW`). */
export function capReached(forwards: ReadonlyArray<unknown>): boolean {
  return forwards.length >= MAX_FORWARDS_PER_WINDOW;
}

/** `localhost:<localPort>` - built from the numeric port only, never from cluster text. */
export function localhostAddress(localPort: number): string {
  return `localhost:${localPort}`;
}

/** `Ended: ...` row label per reason (ui-ux.md §4). */
export function serviceEndedLabel(reason: PortForwardEndReason): string {
  switch (reason.kind) {
    case "podNotFound":
      return "Ended: pod no longer exists";
    case "clusterDisconnected":
      return "Ended: cluster disconnected";
    case "forbidden":
      return "Ended: permission denied";
    case "listenerFailed":
      return "Ended: local listener failed";
  }
}

/** Popover error heading: `Check the port` for a port-type `invalid`, else `Cannot forward to <service>`. */
export function serviceErrorHeading(err: unknown, service: string): string {
  if (typeof err === "object" && err !== null) {
    const e = err as { kind?: unknown; message?: unknown };
    // OQ-25-15: the three Service-state invalids keep the Service heading;
    // every other `invalid` is a port problem.
    if (e.kind === "invalid" && !SERVICE_STATE_MESSAGES.includes(e.message as string)) {
      return "Check the port";
    }
  }
  return `Cannot forward to ${service}`;
}

/** Popover error body: `k8s` => `reason — hint`; else `message`; static fallback otherwise. Verbatim, never rewritten. */
export function serviceErrorText(err: unknown): string {
  if (err instanceof Error && err.message !== "") return err.message;
  if (typeof err === "string" && err !== "") return err;
  if (typeof err === "object" && err !== null) {
    const e = err as { kind?: unknown; message?: unknown; reason?: unknown; hint?: unknown };
    if (e.kind === "k8s") {
      const reason = typeof e.reason === "string" ? e.reason : "Error";
      const hint = typeof e.hint === "string" ? e.hint : "";
      return hint === "" ? reason : `${reason} — ${hint}`;
    }
    if (typeof e.message === "string" && e.message !== "") return e.message;
  }
  return "The forward could not be started.";
}
