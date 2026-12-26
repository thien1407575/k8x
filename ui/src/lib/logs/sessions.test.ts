/**
 * CS-15 acceptance tests — log sessions store
 * (openspec/changes/cs-15-logs-viewer/design.md §TypeScript "sessions.ts").
 * `startLogs` is a controllable fake; no IPC.
 */
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { LOGS_TARGET_PREFIX, LogSessions, logsTarget, podOfTarget, type LogOptions, type LogTarget } from "./sessions";
import type { IpcError, LogEvent, LogsSession, StartLogsArgs } from "../api";

type Call = {
  args: StartLogsArgs;
  onEvent: (e: LogEvent) => void;
  resolve: (s: LogsSession) => void;
  reject: (e: unknown) => void;
  stop: Mock<() => Promise<void>>;
};

let calls: Call[] = [];

function fakeStart(args: StartLogsArgs, onEvent: (e: LogEvent) => void): Promise<LogsSession> {
  return new Promise((resolve, reject) => {
    calls.push({ args, onEvent, resolve, reject, stop: vi.fn(async () => undefined) });
  });
}

const TARGET: LogTarget = { clusterId: "prod-eu-west", namespace: "checkout", pod: "checkout-api-1" };
const OPTS: LogOptions = { container: "api", previous: false, tailLines: 500, sinceSeconds: null };

async function flush() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

async function resolveCall(i: number, id = `l-${i + 1}`) {
  calls[i].resolve({ sessionId: id, stop: calls[i].stop });
  await flush();
}

let seq = 0;
function lines(c: Call, texts: string[]) {
  seq += 1;
  c.onEvent({
    kind: "lines",
    seq,
    lines: texts.map((text) => ({ ts: null, text })),
    bytes: texts.reduce((n, t) => n + t.length, 0),
  });
}
function status(c: Call, s: Extract<LogEvent, { kind: "status" }>["status"]) {
  seq += 1;
  c.onEvent({ kind: "status", seq, status: s });
}

beforeEach(() => {
  calls = [];
  seq = 0;
});

describe("logs target helpers", () => {
  it("round-trips pod/<name>", () => {
    expect(LOGS_TARGET_PREFIX).toBe("pod/");
    expect(logsTarget("api-1")).toBe("pod/api-1");
    expect(podOfTarget("pod/api-1")).toBe("api-1");
    expect(podOfTarget("pod/")).toBeNull();
    expect(podOfTarget("v1/pods")).toBeNull();
    expect(podOfTarget("")).toBeNull();
  });
});

describe("LogSessions", () => {
  it("start: starting phase + empty buffer, then calls startLogs with follow=true", async () => {
    const changes: Array<[string, string | null]> = [];
    const s = new LogSessions(fakeStart, (k, id) => changes.push([k, id]));
    const notified = vi.fn();
    s.subscribe(notified);
    void s.start("a-1", TARGET, OPTS);
    const snap = s.get("a-1");
    expect(snap?.phase).toEqual({ state: "starting" });
    expect(snap?.buffer.size).toBe(0);
    expect(snap?.sessionId).toBeNull();
    expect(notified).toHaveBeenCalled();
    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual({ ...TARGET, ...OPTS, follow: true });
    await resolveCall(0);
    expect(s.get("a-1")?.sessionId).toBe("l-1");
    expect(changes).toEqual([["a-1", "l-1"]]);
  });

  it("events drive the buffer and the phase; snapshots are stable between changes", async () => {
    const s = new LogSessions(fakeStart);
    void s.start("a-1", TARGET, OPTS);
    await flush();
    await resolveCall(0);
    const before = s.get("a-1");
    expect(s.get("a-1")).toBe(before);
    status(calls[0], { state: "live" });
    lines(calls[0], ["one", "two"]);
    const after = s.get("a-1");
    expect(after).not.toBe(before);
    expect(after?.phase).toEqual({ state: "live" });
    expect(after?.buffer.toArray().map((l) => l.text)).toEqual(["one", "two"]);
    expect(after?.version).not.toBe(before?.version);
    expect(s.get("a-1")).toBe(after);
  });

  it("ended / failed clear the session id and report it once", async () => {
    const changes: Array<[string, string | null]> = [];
    const s = new LogSessions(fakeStart, (k, id) => changes.push([k, id]));
    void s.start("a-1", TARGET, OPTS);
    await flush();
    await resolveCall(0);
    status(calls[0], { state: "live" });
    status(calls[0], { state: "ended", reason: "eof" });
    expect(s.get("a-1")?.phase).toEqual({ state: "ended", reason: "eof" });
    expect(s.get("a-1")?.sessionId).toBeNull();
    expect(changes).toEqual([
      ["a-1", "l-1"],
      ["a-1", null],
    ]);

    const err: IpcError = { kind: "k8s", code: 403, reason: "Forbidden", hint: "missing pods/log" };
    void s.start("a-2", TARGET, OPTS);
    await flush();
    await resolveCall(1, "l-2");
    status(calls[1], { state: "failed", error: err });
    expect(s.get("a-2")?.phase).toEqual({ state: "failed", error: err });
    expect(changes.slice(2)).toEqual([
      ["a-2", "l-2"],
      ["a-2", null],
    ]);
  });

  it("a stream that already ended before startLogs resolved never records the id", async () => {
    const changes: Array<[string, string | null]> = [];
    const s = new LogSessions(fakeStart, (k, id) => changes.push([k, id]));
    void s.start("a-1", TARGET, OPTS);
    await flush();
    status(calls[0], { state: "live" });
    lines(calls[0], ["fast"]);
    status(calls[0], { state: "ended", reason: "eof" });
    await resolveCall(0);
    expect(s.get("a-1")?.sessionId).toBeNull();
    expect(s.get("a-1")?.buffer.size).toBe(1);
    expect(changes).toEqual([]);
  });

  it("a synchronous startLogs failure becomes phase failed", async () => {
    const s = new LogSessions(fakeStart);
    void s.start("a-1", TARGET, OPTS);
    await flush();
    const err: IpcError = { kind: "notFound", message: "cluster `prod-eu-west` is not connected" };
    calls[0].reject(err);
    await flush();
    expect(s.get("a-1")?.phase).toEqual({ state: "failed", error: err });
    expect(s.get("a-1")?.sessionId).toBeNull();
  });

  it("restart supersedes the old session: old handle stopped, new empty buffer, late events ignored", async () => {
    const s = new LogSessions(fakeStart);
    void s.start("a-1", TARGET, OPTS);
    await flush();
    await resolveCall(0);
    status(calls[0], { state: "live" });
    lines(calls[0], ["old"]);
    void s.start("a-1", TARGET, { ...OPTS, previous: true });
    await flush();
    expect(calls[0].stop).toHaveBeenCalled();
    expect(calls).toHaveLength(2);
    expect(calls[1].args.previous).toBe(true);
    expect(s.get("a-1")?.buffer.size).toBe(0);
    lines(calls[0], ["late-from-old"]);
    expect(s.get("a-1")?.buffer.size).toBe(0);
    expect(s.get("a-1")?.options.previous).toBe(true);
  });

  it("a handle resolving for a superseded start is stopped and ignored", async () => {
    const s = new LogSessions(fakeStart);
    void s.start("a-1", TARGET, OPTS);
    await flush();
    void s.start("a-1", TARGET, { ...OPTS, tailLines: 2000 });
    await flush();
    await resolveCall(1, "l-2");
    await resolveCall(0, "l-1"); // late resolve of the first start
    expect(calls[0].stop).toHaveBeenCalled();
    expect(s.get("a-1")?.sessionId).toBe("l-2");
  });

  it("stop keeps the buffer, marks ended/stopped, is idempotent; dispose forgets", async () => {
    const changes: Array<[string, string | null]> = [];
    const s = new LogSessions(fakeStart, (k, id) => changes.push([k, id]));
    void s.start("a-1", TARGET, OPTS);
    await flush();
    await resolveCall(0);
    status(calls[0], { state: "live" });
    lines(calls[0], ["kept"]);
    await s.stop("a-1");
    await s.stop("a-1");
    expect(calls[0].stop).toHaveBeenCalledTimes(1);
    expect(s.get("a-1")?.phase).toEqual({ state: "ended", reason: "stopped" });
    expect(s.get("a-1")?.buffer.size).toBe(1);
    expect(changes).toEqual([
      ["a-1", "l-1"],
      ["a-1", null],
    ]);
    await s.dispose("a-1");
    expect(s.get("a-1")).toBeUndefined();
    await s.stop("nope");
    await s.dispose("nope");
  });

  it("disposeAll stops every live session; unsubscribe stops notifications", async () => {
    const s = new LogSessions(fakeStart);
    const listener = vi.fn();
    const off = s.subscribe(listener);
    void s.start("a-1", TARGET, OPTS);
    void s.start("a-2", TARGET, OPTS);
    await flush();
    await resolveCall(0);
    await resolveCall(1, "l-2");
    off();
    listener.mockClear();
    await s.disposeAll();
    expect(calls[0].stop).toHaveBeenCalled();
    expect(calls[1].stop).toHaveBeenCalled();
    expect(s.get("a-1")).toBeUndefined();
    expect(s.get("a-2")).toBeUndefined();
    expect(listener).not.toHaveBeenCalled();
  });
});
