/**
 * Terminal session reducer (CS-10a, Zone C, pure). Frozen contract:
 * openspec/changes/cs-10a-local-shell/design.md §4.
 *
 * Events with `seq <= lastSeq` are ignored (state unchanged, nothing
 * written, no ack); `output` ⇒ phase `live`, its `data` is written verbatim
 * (xterm interprets escapes — never HTML) and `bytes` are added to
 * `unacked`; once `unacked >= TERMINAL_ACK_THRESHOLD_BYTES` the whole
 * amount is returned as `ack` and `unacked` resets to 0; `pin` ⇒ pin
 * updated (opening ⇒ live); `exit` ⇒ phase `exited`, `exitCode`, and any
 * pending `unacked` is NOT acked (the session is gone). Events after
 * `exit` are ignored.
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
  // Duplicate/stale seq and anything after exit: state unchanged.
  if (s.phase === "exited" || e.seq <= s.lastSeq) return { state: s, ack: 0, write: "" };
  const base: TerminalState = { ...s, lastSeq: e.seq };
  switch (e.type) {
    case "output": {
      const unacked = s.unacked + e.bytes;
      if (unacked >= TERMINAL_ACK_THRESHOLD_BYTES) {
        return { state: { ...base, phase: "live", unacked: 0 }, ack: unacked, write: e.data };
      }
      return { state: { ...base, phase: "live", unacked }, ack: 0, write: e.data };
    }
    case "pin":
      return {
        state: { ...base, phase: s.phase === "opening" ? "live" : s.phase, pin: e.status },
        ack: 0,
        write: "",
      };
    case "exit":
      // Pending `unacked` is never acked — the session is gone.
      return { state: { ...base, phase: "exited", exitCode: e.code }, ack: 0, write: "" };
    case "detected":
    case "commandFinished":
      // CS-30: observation events only — phase, pin, exit code and credit are
      // unchanged; nothing is written to xterm (the bytes already arrived as
      // `output`). Chip state lives in the decoration layer (30-3).
      return { state: base, ack: 0, write: "" };
  }
}
