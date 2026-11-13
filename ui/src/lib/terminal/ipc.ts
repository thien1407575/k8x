/**
 * Terminal IPC adapter (CS-10a, Zone C). Part of the UI adapter layer
 * (DECISIONS #14): the only module that calls the `terminal_*` commands.
 * Frozen contract: openspec/changes/cs-10a-local-shell/design.md §4.
 *
 * Rules (implementer):
 *   - ONE `Channel` per session; its `onmessage` is set BEFORE the invoke so
 *     early events are delivered; events are forwarded in order, and none
 *     are forwarded after `close()`;
 *   - the request carries `contextName`, `namespace`, `cols`, `rows` ONLY —
 *     never a program, argv, env, cwd, cluster, user or kubeconfig;
 *   - `isMockMode()` ⇒ reject with `TERMINAL_NEEDS_DESKTOP`, no IPC;
 *   - `close()` is idempotent (second call = no IPC); `ack()` failures are
 *     swallowed; typed `IpcError`s are rethrown verbatim;
 *   - never log terminal data.
 *
 * STUB (`[red]` commit).
 */
import type { PinStatus_Serialize, TerminalEvent_Serialize } from "../bindings";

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

export async function openTerminal(
  args: OpenTerminalArgs,
  onEvent: (e: TerminalEvent) => void,
): Promise<TerminalSession> {
  void args;
  void onEvent;
  throw new Error("openTerminal: not implemented (CS-10a stub)");
}
