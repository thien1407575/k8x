/**
 * Terminal IPC adapter (CS-10a, Zone C). Part of the UI adapter layer
 * (DECISIONS #14, Q9 exception): the only module that calls the `terminal_*`
 * commands. Frozen contract: openspec/changes/cs-10a-local-shell/design.md §4.
 *
 * Rules:
 *   - ONE `Channel` per session; its `onmessage` is set BEFORE the invoke so
 *     early events are delivered; events are forwarded in order, and none
 *     are forwarded after `close()` or a failed open;
 *   - the request carries `contextName`, `namespace`, `cols`, `rows` ONLY —
 *     never a program, argv, env, cwd, cluster, user or kubeconfig;
 *   - `isMockMode()` ⇒ reject with `TERMINAL_NEEDS_DESKTOP`, no IPC;
 *   - `close()` is idempotent (second call = no IPC); `ack()` failures are
 *     swallowed; typed `IpcError`s are rethrown verbatim;
 *   - never log terminal data.
 */
import { Channel } from "@tauri-apps/api/core";
import { isDemoMode, isMockMode } from "../api";
import { demoTerminal } from "../mock/demoWrites";
import {
  commands,
  type IpcError,
  type PinStatus_Deserialize,
  type PinStatus_Serialize,
  type TerminalEvent_Deserialize,
  type TerminalEvent_Serialize,
  type TerminalHandle_Serialize,
} from "../bindings";

export type TerminalPin = PinStatus_Serialize;
export type TerminalEvent = TerminalEvent_Serialize;
export type OpenTerminalArgs = { contextName: string; namespace: string | null; cols: number; rows: number };
export type TerminalSession = {
  sessionId: string;
  pin: TerminalPin;
  write(data: string): Promise<void>;
  resize(cols: number, rows: number): Promise<void>;
  ack(bytes: number): Promise<void>;
  /** Idempotent; a second call is a no-op (no IPC). */
  close(): Promise<void>;
};

/** Mock mode (`isMockMode()`) ⇒ `openTerminal` rejects with this message (no IPC). */
export const TERMINAL_NEEDS_DESKTOP = "The terminal needs the k8x desktop app.";

/** Unwrap the tauri-specta `typedError` result; rethrow the `IpcError` as-is. */
async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: IpcError }>,
): Promise<T> {
  const settled = await result;
  if (settled.status === "error") throw settled.error;
  return settled.data;
}

/** Wire → consumer contract: `switched.namespace` optional on the wire,
 *  `string | null` in `TerminalPin`. */
function normalizePin(status: PinStatus_Deserialize): TerminalPin {
  switch (status.state) {
    case "applied":
      return { state: "applied" };
    case "notApplied":
      return { state: "notApplied", reason: status.reason };
    case "lost": {
      const reason = status.reason;
      if (reason.kind === "switched") {
        return {
          state: "lost",
          reason: { kind: "switched", context: reason.context, namespace: reason.namespace ?? null },
        };
      }
      return { state: "lost", reason };
    }
  }
}

export async function openTerminal(
  args: OpenTerminalArgs,
  onEvent: (e: TerminalEvent) => void,
): Promise<TerminalSession> {
  if (isDemoMode()) {
    // CS-54: simulated shell — banner + echo only; reads and runs nothing.
    const shell = demoTerminal(onEvent);
    return {
      sessionId: shell.sessionId,
      pin: { state: "applied" },
      write: shell.write,
      resize: () => Promise.resolve(),
      ack: () => Promise.resolve(),
      close: shell.close,
    };
  }
  if (isMockMode()) throw new Error(TERMINAL_NEEDS_DESKTOP);

  // ONE Channel per session; the handler is set BEFORE the invoke so early
  // events are delivered too, in order.
  const channel = new Channel<TerminalEvent_Deserialize>();
  let closed = false;

  channel.onmessage = (message: TerminalEvent_Deserialize): void => {
    if (closed) return;
    // Normalize the wire type (`exit.code` / `switched.namespace` / the
    // optional `detected` intent fields / `commandFinished.exitCode`) to the
    // consumer contract.
    const event: TerminalEvent =
      message.type === "exit"
        ? { type: "exit", seq: message.seq, code: message.code ?? null }
        : message.type === "pin"
          ? { type: "pin", seq: message.seq, status: normalizePin(message.status) }
          : message.type === "detected"
            ? {
                type: "detected",
                seq: message.seq,
                id: message.id,
                intent: {
                  ...message.intent,
                  name: message.intent.name ?? null,
                  selector: message.intent.selector ?? null,
                  container: message.intent.container ?? null,
                },
              }
            : message.type === "commandFinished"
              ? { type: "commandFinished", seq: message.seq, id: message.id, exitCode: message.exitCode ?? null }
              : message;
    onEvent(event);
  };

  // ONLY these four keys cross the boundary (MUST 2 — no program/argv/env/
  // cwd/cluster/user/kubeconfig).
  const request = {
    contextName: args.contextName,
    namespace: args.namespace,
    cols: args.cols,
    rows: args.rows,
  };

  let handle: TerminalHandle_Serialize;
  try {
    handle = await unwrap(commands.terminalOpen(request, channel));
  } catch (err) {
    closed = true; // nothing is delivered after a failed open
    throw err; // the typed IpcError, verbatim
  }
  const id = handle.sessionId;

  return {
    sessionId: id,
    pin: handle.pin,
    write: async (data: string): Promise<void> => {
      await unwrap(commands.terminalWrite(id, data));
    },
    resize: async (cols: number, rows: number): Promise<void> => {
      await unwrap(commands.terminalResize(id, cols, rows));
    },
    ack: async (bytes: number): Promise<void> => {
      // Ack failures are swallowed (window closing, session already gone).
      try {
        await unwrap(commands.terminalAck(id, bytes));
      } catch {
        // credit is best-effort once the session is gone
      }
    },
    close: async (): Promise<void> => {
      if (closed) return; // idempotent — no second IPC
      closed = true; // cuts delivery at once, even before Rust confirms
      try {
        await unwrap(commands.terminalClose(id));
      } catch {
        // Already gone (exit removes the session) or window closing —
        // close must never reject during teardown.
      }
    },
  };
}
