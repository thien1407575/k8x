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
import { Channel } from "@tauri-apps/api/core";
import { isDemoMode, isMockMode } from "../api";
import { demoShell } from "../mock/demoWrites";
import {
  commands,
  type ContainerInfo,
  type ExecExit_Deserialize,
  type ExecExit_Serialize,
  type ExecShell,
  type IpcError,
  type PodContainers_Serialize,
  type PodExecEvent_Deserialize,
  type PodExecHandle,
} from "../bindings";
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

/**
 * `target` key of a pod-exec activity (design-review R6: the existing
 * `terminal` kind is reused; the exec target travels in `activity.target`):
 * `exec/<namespace>/<pod>/<container>/<shell>`. DNS-1123 names never contain
 * `/`, so the encoding is unambiguous; the shell is the wire enum only.
 */
export const EXEC_TARGET_PREFIX = "exec/";

export type PodExecTarget = {
  namespace: string;
  pod: string;
  container: string;
  shell: ExecShell;
};

/** Encode an exec target as an activity `target` key. */
export function execTargetKey(target: PodExecTarget): string {
  return `${EXEC_TARGET_PREFIX}${target.namespace}/${target.pod}/${target.container}/${target.shell}`;
}

/** Parse an activity `target` key; `null` when it is not an exec target. */
export function parseExecTarget(target: string): PodExecTarget | null {
  if (!target.startsWith(EXEC_TARGET_PREFIX)) return null;
  const parts = target.slice(EXEC_TARGET_PREFIX.length).split("/");
  if (parts.length !== 4) return null;
  const [namespace, pod, container, shell] = parts;
  if (namespace === "" || pod === "" || container === "") return null;
  if (shell !== "sh" && shell !== "bash") return null;
  return { namespace, pod, container, shell };
}

/** Unwrap the tauri-specta `typedError` result; rethrow the `IpcError` as-is. */
async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: IpcError }>,
): Promise<T> {
  const settled = await result;
  if (settled.status === "error") throw settled.error;
  return settled.data;
}

/** Wire → consumer contract: `failed.reason` optional on the wire, `null` when absent. */
function normalizeExit(exit: ExecExit_Deserialize): PodExecExit {
  return exit.kind === "failed" ? { kind: "failed", reason: exit.reason ?? null } : exit;
}

export async function openPodExec(
  args: OpenPodExecArgs,
  onEvent: (e: PodExecUiEvent) => void,
): Promise<PodExecSession> {
  if (isDemoMode()) {
    // CS-54: simulated shell — banner + echo only; reads and runs nothing.
    let seq = 0;
    const encoder = new TextEncoder();
    const shell = demoShell(
      (data) => onEvent({ type: "output", seq: seq++, data, bytes: encoder.encode(data).length }),
      () => onEvent({ type: "exit", seq: seq++, exit: { kind: "exited", code: 0 } }),
    );
    return {
      sessionId: shell.sessionId,
      write: shell.write,
      resize: () => Promise.resolve(),
      ack: () => Promise.resolve(),
      close: shell.close,
    };
  }
  if (isMockMode()) throw new Error(POD_EXEC_NEEDS_DESKTOP);

  // ONE Channel per session; the handler is set BEFORE the invoke so early
  // events are delivered too, in order.
  const channel = new Channel<PodExecEvent_Deserialize>();
  let closed = false;

  channel.onmessage = (message: PodExecEvent_Deserialize): void => {
    if (closed) return;
    const event: PodExecUiEvent =
      message.type === "exit"
        ? { type: "exit", seq: message.seq, exit: normalizeExit(message.exit) }
        : message;
    onEvent(event);
  };

  // ONLY these seven keys cross the boundary (design §4.1 — never a
  // command/argv/env/context/kubeconfig).
  const request = {
    clusterId: args.clusterId,
    namespace: args.namespace,
    pod: args.pod,
    container: args.container,
    shell: args.shell,
    cols: args.cols,
    rows: args.rows,
  };

  let handle: PodExecHandle;
  try {
    handle = await unwrap(commands.podExecOpen(request, channel));
  } catch (err) {
    closed = true; // nothing is delivered after a failed open
    throw err; // the typed IpcError, verbatim
  }
  const id = handle.sessionId;

  return {
    sessionId: id,
    write: async (data: string): Promise<void> => {
      await unwrap(commands.podExecWrite(id, data));
    },
    resize: async (cols: number, rows: number): Promise<void> => {
      await unwrap(commands.podExecResize(id, cols, rows));
    },
    ack: async (bytes: number): Promise<void> => {
      // Ack failures are swallowed (window closing, session already gone).
      try {
        await unwrap(commands.podExecAck(id, bytes));
      } catch {
        // credit is best-effort once the session is gone
      }
    },
    close: async (): Promise<void> => {
      if (closed) return; // idempotent — no second IPC
      closed = true; // cuts delivery at once, even before Rust confirms
      try {
        await unwrap(commands.podExecClose(id));
      } catch {
        // Already gone (exit removes the session) or window closing —
        // close must never reject during teardown.
      }
    },
  };
}

/**
 * Map an exec event onto the CS-10a terminal reducer contract
 * (`reduceTerminalEvent`): output passes through; exit ⇒ `code` =
 * `exit.code` for `exited`, else `null`.
 */
export function toTerminalEvent(e: PodExecUiEvent): TerminalEvent {
  if (e.type === "output") return e;
  return { type: "exit", seq: e.seq, code: e.exit.kind === "exited" ? e.exit.code : null };
}

/**
 * User-facing line for how the session ended, or `null` for a plain exit
 * (the terminal shows the code). `shellNotFound` names the shell path and
 * suggests `/bin/sh`; `failed` shows the reason token or "unknown error";
 * `connectionLost` says the connection to the pod was lost.
 */
export function execExitMessage(exit: PodExecExit, shell: ExecShell): string | null {
  switch (exit.kind) {
    case "exited":
      return null;
    case "shellNotFound":
      // R1: name the path that was tried; only bash suggests /bin/sh.
      return shell === "bash"
        ? "/bin/bash was not found in this container. Open with /bin/sh instead?"
        : "/bin/sh was not found in this container.";
    case "connectionLost":
      return "The connection to the pod was lost.";
    case "failed":
      return exit.reason !== null && exit.reason !== ""
        ? `The shell ended with an error: ${exit.reason}.`
        : "The shell ended with an unknown error.";
  }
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
  const main: ContainerInfo[] = pc.containers.filter((c) => c.kind === "main");
  const names = main.map((c) => c.name);
  const defaultName =
    pc.defaultContainer !== null && names.includes(pc.defaultContainer)
      ? pc.defaultContainer
      : (names[0] ?? null);
  return { names, defaultName, pick: names.length > 1 };
}

/**
 * Error text of a failed exec open (ui-ux §2.6): `k8s` ⇒ `reason — hint`
 * (the k8s variant carries NO message field); every other kind ⇒ its
 * `message`; an `Error` ⇒ its message; anything else ⇒ a static fallback.
 * Rendered as a React text node — never HTML.
 */
export function execOpenErrorText(err: unknown): string {
  if (err instanceof Error && err.message !== "") return err.message;
  if (typeof err === "object" && err !== null) {
    const e = err as { kind?: unknown; message?: unknown; reason?: unknown; hint?: unknown };
    if (e.kind === "k8s") {
      const reason = typeof e.reason === "string" ? e.reason : "Error";
      const hint = typeof e.hint === "string" ? e.hint : "";
      return hint === "" ? reason : `${reason} — ${hint}`;
    }
    if (typeof e.message === "string" && e.message !== "") return e.message;
  }
  return "The shell could not be opened.";
}
