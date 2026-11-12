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
  return `${LOGS_TARGET_PREFIX}${pod}`;
}

/** Pod name of a `logs` activity target, `null` when not `pod/<non-empty>`. */
export function podOfTarget(target: string): string | null {
  if (!target.startsWith(LOGS_TARGET_PREFIX)) return null;
  const pod = target.slice(LOGS_TARGET_PREFIX.length);
  return pod.length > 0 ? pod : null;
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

/** Mutable internal state of one activity's session (keyed by activity id). */
type Entry = {
  readonly target: LogTarget;
  readonly options: LogOptions;
  phase: LogPhase;
  sessionId: string | null;
  readonly buffer: LogBuffer;
  handle: LogsSession | null;
  handleStopped: boolean;
  snapshot: LogSessionSnapshot;
};

function isTerminal(phase: LogPhase): boolean {
  return phase.state === "ended" || phase.state === "failed";
}

export class LogSessions {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly startLogs: StartLogsFn,
    private readonly onSessionChange?: (key: string, sessionId: string | null) => void,
  ) {}

  start(key: string, target: LogTarget, options: LogOptions): Promise<void> {
    // Supersede any session of this key: stop its handle, release its id.
    const prev = this.entries.get(key);
    if (prev) {
      void this.stopHandle(prev);
      if (prev.sessionId !== null) {
        prev.sessionId = null;
        this.onSessionChange?.(key, null);
      }
    }
    const phase: LogPhase = { state: "starting" };
    const buffer = new LogBuffer();
    const entry: Entry = {
      target,
      options,
      phase,
      sessionId: null,
      buffer,
      handle: null,
      handleStopped: false,
      snapshot: { target, options, phase, sessionId: null, buffer, version: buffer.version },
    };
    this.entries.set(key, entry);
    this.notify();

    // Only the latest start per key wins: events and the late handle of a
    // superseded start are ignored (identity check against the map).
    const onEvent = (event: LogEvent): void => {
      if (this.entries.get(key) !== entry) return;
      this.applyEvent(key, entry, event);
    };
    return this.startLogs({ ...target, ...options, follow: true }, onEvent).then(
      (handle) => {
        if (this.entries.get(key) !== entry) {
          // Superseded while pending: stop immediately, never record.
          void handle.stop().catch(() => undefined);
          return;
        }
        entry.handle = handle;
        if (isTerminal(entry.phase)) {
          // Fast EOF (or stopped while pending): no id, no callback; make
          // sure a late handle cannot keep streaming (stop is idempotent).
          void this.stopHandle(entry);
          return;
        }
        entry.sessionId = handle.sessionId;
        entry.snapshot = this.snapshotOf(entry);
        this.notify();
        this.onSessionChange?.(key, handle.sessionId);
      },
      (err: unknown) => {
        if (this.entries.get(key) !== entry) return;
        entry.phase = { state: "failed", error: err as IpcError };
        entry.snapshot = this.snapshotOf(entry);
        this.notify();
      },
    );
  }

  async stop(key: string): Promise<void> {
    const entry = this.entries.get(key);
    if (!entry) return;
    await this.stopHandle(entry);
    if (!isTerminal(entry.phase)) {
      entry.phase = { state: "ended", reason: "stopped" };
      const hadId = entry.sessionId !== null;
      entry.sessionId = null;
      entry.snapshot = this.snapshotOf(entry);
      this.notify();
      if (hadId) this.onSessionChange?.(key, null);
    }
  }

  async dispose(key: string): Promise<void> {
    if (!this.entries.has(key)) return;
    await this.stop(key);
    this.entries.delete(key);
    this.notify();
  }

  async disposeAll(): Promise<void> {
    await Promise.all([...this.entries.keys()].map((key) => this.dispose(key)));
  }

  get(key: string): LogSessionSnapshot | undefined {
    return this.entries.get(key)?.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Apply one Channel event of the CURRENT entry of `key`. */
  private applyEvent(key: string, entry: Entry, event: LogEvent): void {
    if (isTerminal(entry.phase)) return; // nothing follows a terminal status
    if (event.kind === "lines") {
      entry.buffer.append(event.lines);
    } else if (event.status.state === "live") {
      entry.phase = { state: "live" };
    } else if (event.status.state === "ended") {
      entry.phase = { state: "ended", reason: event.status.reason };
    } else {
      entry.phase = { state: "failed", error: event.status.error };
    }
    const clearedId = isTerminal(entry.phase) && entry.sessionId !== null;
    if (clearedId) entry.sessionId = null;
    entry.snapshot = this.snapshotOf(entry);
    this.notify();
    if (clearedId) this.onSessionChange?.(key, null);
  }

  /** Stop the handle once (idempotent; `stop` never rejects per contract). */
  private async stopHandle(entry: Entry): Promise<void> {
    if (!entry.handle || entry.handleStopped) return;
    entry.handleStopped = true;
    try {
      await entry.handle.stop();
    } catch {
      // Teardown-safe: a closing window must never surface an error.
    }
  }

  private snapshotOf(entry: Entry): LogSessionSnapshot {
    return {
      target: entry.target,
      options: entry.options,
      phase: entry.phase,
      sessionId: entry.sessionId,
      buffer: entry.buffer,
      version: entry.buffer.version,
    };
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}
