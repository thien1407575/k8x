/**
 * CS-15 acceptance tests — LogsView (body of a `logs` activity)
 * (openspec/changes/cs-15-logs-viewer/design.md §"LogsView contract";
 * ui-shell §5.2 Logs / §7 states / §9 untrusted / §10 a11y; UXR-6).
 *
 * Real `LogSessions` store + a controllable fake `startLogs`; containers come
 * from an injected `loadContainers`. No IPC.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import LogsView, { DEFAULT_TAIL_LINES, SINCE_CHOICES, TAIL_CHOICES } from "./LogsView";
import { LogSessions } from "../../lib/logs/sessions";
import type { IpcError, LogEvent, LogsSession, PodContainers, StartLogsArgs } from "../../lib/api";
import type { Activity } from "../../lib/shell/activity";
import { MOCK_POD_CONTAINERS } from "../../lib/mock-data";

const POD = "checkout-api-7d9f8b6c4-x2k9p";
const CONTAINERS: PodContainers = MOCK_POD_CONTAINERS[POD];

type Call = { args: StartLogsArgs; onEvent: (e: LogEvent) => void; stop: ReturnType<typeof vi.fn> };
let calls: Call[] = [];
let failStart: IpcError | null = null;

async function fakeStart(args: StartLogsArgs, onEvent: (e: LogEvent) => void): Promise<LogsSession> {
  const stop = vi.fn(async () => undefined);
  calls.push({ args, onEvent, stop });
  if (failStart !== null) throw failStart;
  return { sessionId: `l-${calls.length}`, stop };
}

const ACTIVITY: Activity = {
  id: "a-7",
  kind: "logs",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${POD}`,
  zone: "bottom",
  pinned: false,
  sessionId: null,
};

let seq = 0;
function emit(e: Omit<Extract<LogEvent, { kind: "lines" }>, "seq" | "kind"> | { status: Extract<LogEvent, { kind: "status" }>["status"] }) {
  seq += 1;
  const c = calls[calls.length - 1];
  act(() => {
    if ("status" in e) c.onEvent({ kind: "status", seq, status: e.status });
    else c.onEvent({ kind: "lines", seq, ...e });
  });
}
function live(texts: Array<[string | null, string]>) {
  emit({ status: { state: "live" } });
  emit({ lines: texts.map(([ts, text]) => ({ ts, text })), bytes: 1 });
}

const loadContainers = vi.fn(async (): Promise<PodContainers> => structuredClone(CONTAINERS));

function setup(sessions = new LogSessions(fakeStart)) {
  const utils = render(<LogsView activity={ACTIVITY} sessions={sessions} loadContainers={loadContainers} />);
  return { sessions, ...utils };
}

async function started(n = 1) {
  await waitFor(() => expect(calls).toHaveLength(n));
}

const pressed = (el: HTMLElement) => el.getAttribute("aria-pressed");

beforeEach(() => {
  calls = [];
  failStart = null;
  seq = 0;
  loadContainers.mockClear();
});

describe("LogsView — start & render", () => {
  it("exports the frozen defaults", () => {
    expect(DEFAULT_TAIL_LINES).toBe(500);
    expect(TAIL_CHOICES).toEqual([100, 500, 1000, 5000, null]);
    expect(SINCE_CHOICES).toEqual([null, 300, 900, 3600, 21_600, 86_400]);
  });

  it("loads containers, then starts with the default container, tail 500, follow on", async () => {
    setup();
    expect(screen.getByTestId("logs-skeleton")).toBeTruthy();
    await started();
    expect(loadContainers).toHaveBeenCalledWith("prod-eu-west", "checkout", POD);
    expect(calls[0].args).toEqual({
      clusterId: "prod-eu-west",
      namespace: "checkout",
      pod: POD,
      container: "api",
      previous: false,
      follow: true,
      tailLines: 500,
      sinceSeconds: null,
    });
  });

  it("renders lines as inert text (ANSI stripped, markup not interpreted) with the showing line", async () => {
    const { container } = setup();
    await started();
    live([
      ["2026-11-12T09:00:00Z", "\u001b[31mERROR\u001b[0m boom"],
      ["2026-11-12T09:00:01Z", "<img src=x onerror=alert(1)>"],
      ["2026-11-12T09:00:02Z", "ok"],
    ]);
    const rows = await screen.findAllByTestId("log-line");
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain("ERROR boom");
    expect(rows[0].textContent).not.toContain("[31m");
    expect(rows[1].textContent).toContain("<img src=x onerror=alert(1)>");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryByTestId("logs-skeleton")).toBeNull();
    expect(screen.getByTestId("logs-showing").textContent).toBe("Showing 3 lines from 2026-11-12T09:00:00Z");
    const region = screen.getByTestId("logs-lines");
    expect(region.getAttribute("role")).toBe("log");
  });

  it("keeps streaming across unmount/remount (no new start, buffer kept)", async () => {
    const { sessions, unmount } = setup();
    await started();
    live([[null, "kept-line"]]);
    unmount();
    expect(calls[0].stop).not.toHaveBeenCalled();
    render(<LogsView activity={ACTIVITY} sessions={sessions} loadContainers={loadContainers} />);
    expect((await screen.findAllByTestId("log-line"))[0].textContent).toContain("kept-line");
    expect(calls).toHaveLength(1);
    expect(loadContainers).toHaveBeenCalledTimes(1);
  });
});

describe("LogsView — toolbar", () => {
  it("timestamps and wrap are display toggles (no restart)", async () => {
    setup();
    await started();
    live([["2026-11-12T09:00:00Z", "line"]]);
    await screen.findAllByTestId("log-line");
    expect(screen.queryByTestId("log-ts")).toBeNull();
    const ts = screen.getByRole("button", { name: "Show timestamps" });
    expect(pressed(ts)).toBe("false");
    fireEvent.click(ts);
    expect(pressed(ts)).toBe("true");
    expect(screen.getByTestId("log-ts").textContent).toBe("2026-11-12T09:00:00Z");

    const wrap = screen.getByRole("button", { name: "Wrap lines" });
    expect(screen.getByTestId("logs-lines").getAttribute("data-wrap")).toBe("false");
    fireEvent.click(wrap);
    expect(pressed(wrap)).toBe("true");
    expect(screen.getByTestId("logs-lines").getAttribute("data-wrap")).toBe("true");
    expect(calls).toHaveLength(1);
  });

  it("container picker lists every container and restarts on change (previous reset)", async () => {
    setup();
    await started();
    const picker = screen.getByRole("combobox", { name: "Container" }) as HTMLSelectElement;
    expect(Array.from(picker.options).map((o) => [o.value, o.textContent])).toEqual([
      ["api", "api"],
      ["istio-proxy", "istio-proxy"],
      ["migrate", "migrate (init)"],
    ]);
    expect(picker.value).toBe("api");
    fireEvent.change(picker, { target: { value: "istio-proxy" } });
    await started(2);
    expect(calls[0].stop).toHaveBeenCalled();
    expect(calls[1].args).toMatchObject({ container: "istio-proxy", previous: false, tailLines: 500 });
  });

  it("previous is enabled only for a restarted container and restarts with previous=true", async () => {
    setup();
    await started();
    const prev = screen.getByRole("button", { name: "Previous container" });
    expect((prev as HTMLButtonElement).disabled).toBe(false); // api restarted 7×
    fireEvent.click(prev);
    await started(2);
    expect(calls[1].args).toMatchObject({ container: "api", previous: true });
    expect(pressed(screen.getByRole("button", { name: "Previous container" }))).toBe("true");

    fireEvent.change(screen.getByRole("combobox", { name: "Container" }), { target: { value: "istio-proxy" } });
    await started(3);
    const disabled = screen.getByRole("button", { name: "Previous container" }) as HTMLButtonElement;
    expect(disabled.disabled).toBe(true);
    expect(disabled.getAttribute("title")).toBeTruthy();
    expect(calls[2].args.previous).toBe(false);
  });

  it("tail and since selects restart the stream", async () => {
    setup();
    await started();
    const tail = screen.getByRole("combobox", { name: "Tail lines" }) as HTMLSelectElement;
    expect(Array.from(tail.options).map((o) => o.value)).toEqual(["100", "500", "1000", "5000", "all"]);
    expect(tail.value).toBe("500");
    fireEvent.change(tail, { target: { value: "1000" } });
    await started(2);
    expect(calls[1].args).toMatchObject({ tailLines: 1000, sinceSeconds: null });

    const since = screen.getByRole("combobox", { name: "Since" }) as HTMLSelectElement;
    expect(Array.from(since.options).map((o) => o.value)).toEqual(["all", "300", "900", "3600", "21600", "86400"]);
    fireEvent.change(since, { target: { value: "3600" } });
    await started(3);
    expect(calls[2].args).toMatchObject({ tailLines: 1000, sinceSeconds: 3600 });

    fireEvent.change(tail, { target: { value: "all" } });
    await started(4);
    expect(calls[3].args.tailLines).toBeNull();
  });

  it("Load older restarts with 4× the tail; absent when tail is All", async () => {
    setup();
    await started();
    live([[null, "x"]]);
    fireEvent.click(screen.getByTestId("logs-load-older"));
    await started(2);
    expect(calls[1].args.tailLines).toBe(2000);
    fireEvent.change(screen.getByRole("combobox", { name: "Tail lines" }), { target: { value: "all" } });
    await started(3);
    expect(screen.queryByTestId("logs-load-older")).toBeNull();
  });
});

describe("LogsView — follow / pause", () => {
  it("pausing counts new lines; the indicator resumes follow", async () => {
    setup();
    await started();
    live([[null, "a"]]);
    const follow = screen.getByTestId("logs-follow");
    expect(pressed(follow)).toBe("true");
    expect(screen.queryByTestId("logs-new-lines")).toBeNull();
    fireEvent.click(follow);
    expect(pressed(follow)).toBe("false");
    emit({ lines: [{ ts: null, text: "b" }, { ts: null, text: "c" }], bytes: 2 });
    const indicator = await screen.findByTestId("logs-new-lines");
    expect(indicator.textContent).toContain("2 new lines");
    emit({ lines: [{ ts: null, text: "d" }], bytes: 1 });
    expect(screen.getByTestId("logs-new-lines").textContent).toContain("3 new lines");
    fireEvent.click(screen.getByTestId("logs-new-lines"));
    expect(pressed(screen.getByTestId("logs-follow"))).toBe("true");
    expect(screen.queryByTestId("logs-new-lines")).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

describe("LogsView — search", () => {
  async function withLines() {
    setup();
    await started();
    live([
      [null, "GET /a 200"],
      [null, "gateway TIMEOUT after 3s"],
      [null, "GET /b 200"],
      [null, "retry timeout again"],
    ]);
    await screen.findAllByTestId("log-line");
    return screen.getByRole("searchbox", { name: "Search logs" }) as HTMLInputElement;
  }

  it("literal search highlights hits and steps with Enter / Shift+Enter (wrapping)", async () => {
    const input = await withLines();
    expect(screen.queryByTestId("logs-match-count")).toBeNull();
    fireEvent.change(input, { target: { value: "timeout" } });
    expect(screen.getByTestId("logs-match-count").textContent).toBe("1/2");
    const marks = screen.getByTestId("logs-lines").querySelectorAll("mark");
    expect(Array.from(marks).map((m) => m.textContent)).toEqual(["TIMEOUT", "timeout"]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("logs-match-count").textContent).toBe("2/2");
    expect(pressed(screen.getByTestId("logs-follow"))).toBe("false"); // jumping pauses follow
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("logs-match-count").textContent).toBe("1/2");
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(screen.getByTestId("logs-match-count").textContent).toBe("2/2");
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(screen.getByTestId("logs-match-count").textContent).toBe("1/2");
    fireEvent.click(screen.getByRole("button", { name: "Previous match" }));
    expect(screen.getByTestId("logs-match-count").textContent).toBe("2/2");
  });

  it("no hits shows 0/0; Escape clears the query", async () => {
    const input = await withLines();
    fireEvent.change(input, { target: { value: "zzz" } });
    expect(screen.getByTestId("logs-match-count").textContent).toBe("0/0");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
    expect(screen.queryByTestId("logs-match-count")).toBeNull();
    expect(screen.getByTestId("logs-lines").querySelectorAll("mark")).toHaveLength(0);
  });

  it("regex mode uses the ReDoS guard and shows its error inline", async () => {
    const input = await withLines();
    const regex = screen.getByRole("button", { name: "Regular expression" });
    expect(pressed(regex)).toBe("false");
    fireEvent.click(regex);
    expect(pressed(regex)).toBe("true");
    fireEvent.change(input, { target: { value: "^GET /[ab]" } });
    expect(screen.getByTestId("logs-match-count").textContent).toBe("1/2");
    fireEvent.change(input, { target: { value: "(a+)+$" } });
    expect(screen.getByTestId("logs-search-error").textContent?.length).toBeGreaterThan(0);
    expect(screen.getByTestId("logs-lines").querySelectorAll("mark")).toHaveLength(0);
  });

  it("`/` in the log region focuses the search box", async () => {
    const input = await withLines();
    const region = screen.getByTestId("logs-lines");
    region.focus();
    fireEvent.keyDown(region, { key: "/" });
    expect(document.activeElement).toBe(input);
  });
});

describe("LogsView — states (ui-shell §7)", () => {
  it("startup failure shows the sanitized error and Restart starts again", async () => {
    failStart = { kind: "k8s", code: 403, reason: "Forbidden", hint: "missing pods/log in ns \"checkout\" — ask admin for RBAC" };
    setup();
    await started();
    const err = await screen.findByTestId("logs-error");
    expect(err.textContent).toContain("missing pods/log");
    failStart = null;
    fireEvent.click(within(err).getByTestId("logs-restart"));
    await started(2);
    expect(calls[1].args).toEqual(calls[0].args);
  });

  it("a failed status mid-stream keeps the lines and shows the error", async () => {
    setup();
    await started();
    live([[null, "before"]]);
    emit({
      status: {
        state: "failed",
        error: { kind: "k8s", code: 0, reason: "log stream interrupted: connection reset", hint: "re-run" },
      },
    });
    expect((await screen.findByTestId("logs-error")).textContent).toContain("interrupted");
    expect(screen.getAllByTestId("log-line")[0].textContent).toContain("before");
  });

  it("ended (eof / stopped) is announced with Restart", async () => {
    const { sessions } = setup();
    await started();
    live([[null, "x"]]);
    emit({ status: { state: "ended", reason: "eof" } });
    const ended = await screen.findByTestId("logs-ended");
    expect(ended.textContent).toContain("Stream ended");
    fireEvent.click(within(ended).getByTestId("logs-restart"));
    await started(2);
    await act(async () => {
      await sessions.stop(ACTIVITY.id);
    });
    expect((await screen.findByTestId("logs-ended")).textContent).toContain("Stream stopped");
  });

  it("container load failure shows the error and Restart retries the load", async () => {
    loadContainers.mockRejectedValueOnce({ kind: "k8s", code: 404, reason: "NotFound", hint: `pod "${POD}" not found` });
    setup();
    const err = await screen.findByTestId("logs-error");
    expect(err.textContent).toContain("not found");
    expect(calls).toHaveLength(0);
    fireEvent.click(within(err).getByTestId("logs-restart"));
    await started();
    expect(loadContainers).toHaveBeenCalledTimes(2);
  });
});
