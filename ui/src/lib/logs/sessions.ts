/**
 * Log sessions store (CS-15 — openspec/changes/cs-15-logs-viewer/design.md
 * §TypeScript "sessions.ts"). An external store (for `useSyncExternalStore`)
 * that owns every log session of the window, keyed by ACTIVITY id, so a
 * logs tab keeps streaming while hidden or moved between zones (UXR-14) and
 * the view can remount without losing its buffer. No React; IPC only through
 * the injected `startLogs` (the `lib/api.ts` adapter in the app).
 *
 * Semantics (frozen):
 * - `start(key, target, options)`: supersedes any session of `key` (its
 *   handle is stopped), installs a NEW empty {@link LogBuffer}, phase
 *   `starting`, notifies, then calls `startLogs({...target, ...options,
 *   follow: true}, onEvent)`. Only the latest `start` per key wins: a handle
 *   that resolves for a superseded start is stopped immediately and ignored.
 * - events: `lines` → `buffer.append`; `status live` → phase `live`;
 *   `status ended` → phase `ended {reason}`; `status failed` → phase
 *   `failed {error}`. Ended/failed clear `sessionId`.
 * - `startLogs` resolves → `sessionId` is recorded and
 *   `onSessionChange(key, id)` fires — UNLESS the phase is already terminal
 *   (fast EOF), then `sessionId` stays `null` and no callback fires.
 *   `startLogs` rejects → phase `failed {error}` (the typed `IpcError`).
 * - every transition of `sessionId` to `null` (ended, failed, stop,
 *   dispose) fires `onSessionChange(key, null)` exactly once.
 * - `stop(key)`: stops the handle (idempotent), phase `ended {stopped}` when
 *   it was `starting`/`live`, keeps the buffer. Unknown key → no-op.
 * - `dispose(key)`: `stop` + forget the entry. `disposeAll()`: every key.
 * - `get(key)` returns the SAME snapshot object until the next change of
 *   that key (referential stability for `useSyncExternalStore`); `version`
 *   differs between snapshots whose buffer content changed.
 * - listeners are notified synchronously after every change.
 */
import type { IpcError, LogEvent, LogsSession, StartLogsArgs } from "../api";
import { LogBuffer } from "./ring";

/** `target` prefix of `logs` activities: `pod/<name>`. */
export const LOGS_TARGET_PREFIX = "pod/";

/** `pod/<name>` for a pod name. */
export function logsTarget(pod: string): string {
  // STUB (cs-15 [red]).
  void pod;
  return "";
}

/** Pod name of a `logs` activity target, `null` when not `pod/<non-empty>`. */
export function podOfTarget(target: string): string | null {
  // STUB (cs-15 [red]).
  void target;
  return null;
}

export type LogTarget = { clusterId: string; namespace: string; pod: string };

export type LogOptions = {
  container: string;
  previous: boolean;
  tailLines: number | null;
  sinceSeconds: number | null;
};

export type LogPhase =
  | { state: "starting" }
  | { state: "live" }
  | { state: "ended"; reason: "eof" | "stopped" }
  | { state: "failed"; error: IpcError };

export type LogSessionSnapshot = {
  readonly target: LogTarget;
  readonly options: LogOptions;
  readonly phase: LogPhase;
  /** Rust session id while the stream may still deliver; `null` otherwise. */
  readonly sessionId: string | null;
  readonly buffer: LogBuffer;
  /** Copy of `buffer.version` at snapshot time. */
  readonly version: number;
};

export type StartLogsFn = (args: StartLogsArgs, onEvent: (event: LogEvent) => void) => Promise<LogsSession>;

export class LogSessions {
  constructor(
    private readonly startLogs: StartLogsFn,
    private readonly onSessionChange?: (key: string, sessionId: string | null) => void,
  ) {}

  start(key: string, target: LogTarget, options: LogOptions): Promise<void> {
    // STUB (cs-15 [red]).
    void key;
    void target;
    void options;
    void this.startLogs;
    void this.onSessionChange;
    void LogBuffer;
    return Promise.resolve();
  }

  stop(key: string): Promise<void> {
    void key;
    return Promise.resolve();
  }

  dispose(key: string): Promise<void> {
    void key;
    return Promise.resolve();
  }

  disposeAll(): Promise<void> {
    return Promise.resolve();
  }

  get(key: string): LogSessionSnapshot | undefined {
    void key;
    return undefined;
  }

  subscribe(listener: () => void): () => void {
    void listener;
    return () => undefined;
  }
}
