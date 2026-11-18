/* eslint-disable @typescript-eslint/no-unused-vars -- CS-25-2 red-kickoff stub; the implementer deletes this line */
/**
 * CS-25-2 (Zone C) - pure helpers + frozen types for Service port-forward.
 * Openspec: openspec/changes/cs-25-service-port-forward (design.md §4,
 * ui-ux.md §4, tasks.md "25-2 kickoff"). Contract pinned by `service.test.ts`.
 *
 * STUB (planner [red] kickoff): the types are final, the functions throw.
 * The 25-2 implementer replaces every body; no IO, no React, no IPC here.
 */
import type { PortForwardEndReason, PortForwardInfo } from "./portForward";

/** CS-11 cap: forwards per window (backend re-checks). */
export const MAX_FORWARDS_PER_WINDOW = 8;

/** Disabled reason shown on every row + the header button at the cap. */
export const CAP_REACHED_REASON = "Port-forward limit reached (8 per window)";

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

/** Forwardability of a Service object (parsed JSON document). Never throws on hostile shapes. */
export function serviceForwardModel(_doc: unknown): ServiceForwardModel {
  throw new Error("not implemented: CS-25-2 serviceForwardModel");
}

/**
 * Default local port: the service port if >= 1024 and not used as `localPort`
 * by any forward in `forwards` (this window), else `0` (auto).
 */
export function defaultLocalPort(
  _servicePort: number,
  _forwards: ReadonlyArray<Pick<PortForwardInfo, "localPort">>,
): number {
  throw new Error("not implemented: CS-25-2 defaultLocalPort");
}

/** The forward started from `(namespace, service, servicePort)`; the LAST match wins; none => `undefined`. */
export function findServiceForward(
  _forwards: ReadonlyArray<PortForwardInfo>,
  _namespace: string,
  _service: string,
  _servicePort: number,
): PortForwardInfo | undefined {
  throw new Error("not implemented: CS-25-2 findServiceForward");
}

/** `true` when the window is at the CS-11 cap (`forwards.length >= MAX_FORWARDS_PER_WINDOW`). */
export function capReached(_forwards: ReadonlyArray<unknown>): boolean {
  throw new Error("not implemented: CS-25-2 capReached");
}

/** `localhost:<localPort>` - built from the numeric port only, never from cluster text. */
export function localhostAddress(_localPort: number): string {
  throw new Error("not implemented: CS-25-2 localhostAddress");
}

/** `Ended: ...` row label per reason (ui-ux.md §4). */
export function serviceEndedLabel(_reason: PortForwardEndReason): string {
  throw new Error("not implemented: CS-25-2 serviceEndedLabel");
}

/** Popover error heading: `Check the port` for a port-type `invalid`, else `Cannot forward to <service>`. */
export function serviceErrorHeading(_err: unknown, _service: string): string {
  throw new Error("not implemented: CS-25-2 serviceErrorHeading");
}

/** Popover error body: `k8s` => `reason — hint`; else `message`; static fallback otherwise. Verbatim, never rewritten. */
export function serviceErrorText(_err: unknown): string {
  throw new Error("not implemented: CS-25-2 serviceErrorText");
}
