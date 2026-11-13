/**
 * Terminal session reducer (CS-10a, Zone C, pure). Frozen contract:
 * openspec/changes/cs-10a-local-shell/design.md §4.
 *
 * Rules (implementer): events with `seq <= lastSeq` are ignored (state
 * unchanged, nothing written, no ack); `output` ⇒ phase `live`, its `data`
 * is written verbatim (xterm interprets escapes — never HTML) and `bytes`
 * are added to `unacked`; once `unacked >= TERMINAL_ACK_THRESHOLD_BYTES` the
 * whole amount is returned as `ack` and `unacked` resets to 0; `pin` ⇒ pin
 * updated (opening ⇒ live); `exit` ⇒ phase `exited`, `exitCode`, and any
 * pending `unacked` is NOT acked (the session is gone).
 *
 * STUB (`[red]` commit).
 */
import type { TerminalEvent, TerminalPin } from "./ipc";

/** Ack once at least this many output bytes were consumed (Rust window = 256 KiB). */
export const TERMINAL_ACK_THRESHOLD_BYTES = 64 * 1024;

export type TerminalPhase = "opening" | "live" | "exited" | "failed";

export type TerminalState = {
  phase: TerminalPhase;
  lastSeq: number;
  pin: TerminalPin | null;
  exitCode: number | null;
  unacked: number;
  error: string | null;
};

export const INITIAL_TERMINAL_STATE: TerminalState = {
  phase: "opening",
  lastSeq: 0,
  pin: null,
  exitCode: null,
  unacked: 0,
  error: null,
};

/** Next state + bytes to ack now (0 = none) + text to write to xterm ("" = none). */
export function reduceTerminalEvent(
  s: TerminalState,
  e: TerminalEvent,
): { state: TerminalState; ack: number; write: string } {
  void e;
  return { state: s, ack: 0, write: "" };
}
