/**
 * Pod exec IPC adapter + pure helpers (CS-10b-2, Zone C). The only module
 * that calls the `pod_exec_*` commands. Frozen contract:
 * openspec/changes/cs-10b-pod-exec/design.md §4 (pinned by `podExec.test.ts`).
 *
 * Rules (implementer):
 *   - ONE `Channel` per session; `onmessage` set BEFORE the invoke; events
 *     forwarded in order; none after `close()` or a failed open;
 *   - the request carries exactly `clusterId`, `namespace`, `pod`,
 *     `container`, `shell`, `cols`, `rows` — never a command/argv/env/context;
 *   - `isMockMode()` ⇒ reject with `POD_EXEC_NEEDS_DESKTOP`, no IPC;
 *   - `close()` idempotent (second call = no IPC); `ack()` failures swallowed;
 *     typed `IpcError`s rethrown verbatim; never log terminal data.
 */
import type { ContainerInfo, ExecExit_Serialize, ExecShell, PodContainers_Serialize } from "../bindings";
import type { TerminalEvent } from "./ipc";

export type PodExecExit = ExecExit_Serialize;
export type PodExecUiEvent =
  | { type: "output"; seq: number; data: string; bytes: number }
  | { type: "exit"; seq: number; exit: PodExecExit };

export type OpenPodExecArgs = {
  clusterId: string;
  namespace: string;
  pod: string;
  container: string;
  shell: ExecShell;
  cols: number;
  rows: number;
};

export type PodExecSession = {
  sessionId: string;
  write(data: string): Promise<void>;
  resize(cols: number, rows: number): Promise<void>;
  ack(bytes: number): Promise<void>;
  /** Idempotent; a second call is a no-op (no IPC). */
  close(): Promise<void>;
};

/** Mock mode ⇒ `openPodExec` rejects with this message (no IPC). */
export const POD_EXEC_NEEDS_DESKTOP = "Pod shell needs the k8x desktop app.";

/** Default shell (DECISIONS: `/bin/sh` first; bash only when explicitly chosen). */
export const DEFAULT_EXEC_SHELL: ExecShell = "sh";

export async function openPodExec(
  args: OpenPodExecArgs,
  onEvent: (e: PodExecUiEvent) => void,
): Promise<PodExecSession> {
  // CS-10b stub — implementer replaces.
  void args;
  void onEvent;
  throw new Error("CS-10b stub: openPodExec not implemented");
}

/**
 * Map an exec event onto the CS-10a terminal reducer contract
 * (`reduceTerminalEvent`): output passes through; exit ⇒ `code` =
 * `exit.code` for `exited`, else `null`.
 */
export function toTerminalEvent(e: PodExecUiEvent): TerminalEvent {
  // CS-10b stub — implementer replaces.
  void e;
  return { type: "exit", seq: 0, code: null };
}

/**
 * User-facing line for how the session ended, or `null` for a plain exit
 * (the terminal shows the code). `shellNotFound` names the shell path and
 * suggests `/bin/sh`; `failed` shows the reason token or "unknown error";
 * `connectionLost` says the connection to the pod was lost.
 */
export function execExitMessage(exit: PodExecExit, shell: ExecShell): string | null {
  // CS-10b stub — implementer replaces.
  void exit;
  void shell;
  return "";
}

/**
 * Container picker data: `main` containers only (init/ephemeral excluded),
 * spec order; `defaultName` = `defaultContainer` when it is a listed main
 * container, else the first main container, else `null`. `pick` = true when
 * there is more than one main container (the picker is shown).
 */
export function execContainers(pc: PodContainers_Serialize): {
  names: string[];
  defaultName: string | null;
  pick: boolean;
} {
  // CS-10b stub — implementer replaces.
  void pc;
  const none: ContainerInfo[] = [];
  return { names: none.map((c) => c.name), defaultName: null, pick: false };
}
