/**
 * CS-10a acceptance — terminal session reducer (design.md §4, pure).
 * Planner-owned — READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import {
  INITIAL_TERMINAL_STATE,
  TERMINAL_ACK_THRESHOLD_BYTES,
  reduceTerminalEvent,
  type TerminalState,
} from "./session";
import type { TerminalEvent } from "./ipc";

const out = (seq: number, data: string, bytes = new TextEncoder().encode(data).length): TerminalEvent => ({
  type: "output",
  seq,
  data,
  bytes,
});

function run(events: TerminalEvent[], from: TerminalState = INITIAL_TERMINAL_STATE) {
  let state = from;
  const writes: string[] = [];
  const acks: number[] = [];
  for (const e of events) {
    const r = reduceTerminalEvent(state, e);
    state = r.state;
    if (r.write !== "") writes.push(r.write);
    if (r.ack > 0) acks.push(r.ack);
  }
  return { state, writes, acks };
}

describe("reduceTerminalEvent", () => {
  it("starts opening with nothing pending", () => {
    expect(INITIAL_TERMINAL_STATE).toEqual({
      phase: "opening",
      lastSeq: 0,
      pin: null,
      exitCode: null,
      unacked: 0,
      error: null,
    });
    expect(TERMINAL_ACK_THRESHOLD_BYTES).toBe(65536);
  });

  it("output is written verbatim (escapes kept) and the session becomes live", () => {
    const data = "\u001b[31mred\u001b[0m <b>not html</b>\r\n";
    const { state, writes, acks } = run([out(1, data)]);
    expect(writes).toEqual([data]);
    expect(state.phase).toBe("live");
    expect(state.lastSeq).toBe(1);
    expect(state.unacked).toBe(new TextEncoder().encode(data).length);
    expect(acks).toEqual([]);
  });

  it("acks the whole consumed amount once the threshold is reached, then resets", () => {
    const half = TERMINAL_ACK_THRESHOLD_BYTES / 2;
    const { state, acks } = run([out(1, "a", half), out(2, "b", half - 1), out(3, "c", 10), out(4, "d", 5)]);
    expect(acks).toEqual([TERMINAL_ACK_THRESHOLD_BYTES + 9]);
    expect(state.unacked).toBe(5);
  });

  it("ignores duplicate and stale seq (state unchanged, nothing written or acked)", () => {
    const first = run([out(1, "x", 1), out(2, "y", 1)]);
    expect(first.state.lastSeq).toBe(2);
    const dup = reduceTerminalEvent(first.state, out(2, "y", TERMINAL_ACK_THRESHOLD_BYTES));
    expect(dup).toEqual({ state: first.state, ack: 0, write: "" });
    const stale = reduceTerminalEvent(first.state, out(1, "x", 1));
    expect(stale.state).toBe(first.state);
    expect(stale.write).toBe("");
  });

  it("pin events update the pin and write nothing", () => {
    const lost: TerminalEvent = {
      type: "pin",
      seq: 1,
      status: { state: "lost", reason: { kind: "switched", context: "other", namespace: null } },
    };
    const { state, writes } = run([lost]);
    expect(state.pin).toEqual(lost.status);
    expect(writes).toEqual([]);
    expect(state.lastSeq).toBe(1);
    const back = reduceTerminalEvent(state, { type: "pin", seq: 2, status: { state: "applied" } });
    expect(back.state.pin).toEqual({ state: "applied" });
  });

  it("exit ends the session with its code and never acks pending bytes", () => {
    const { state, acks } = run([out(1, "bye", 100), { type: "exit", seq: 2, code: 3 }]);
    expect(state.phase).toBe("exited");
    expect(state.exitCode).toBe(3);
    expect(acks).toEqual([]);
    const unknown = run([{ type: "exit", seq: 1, code: null }]);
    expect(unknown.state.phase).toBe("exited");
    expect(unknown.state.exitCode).toBeNull();
  });

  it("events after exit are ignored", () => {
    const { state } = run([{ type: "exit", seq: 1, code: 0 }]);
    const r = reduceTerminalEvent(state, out(2, "late", 4));
    expect(r.write).toBe("");
    expect(r.state.phase).toBe("exited");
  });
});
