/**
 * CS-50 acceptance — LogsView UX (openspec/changes/cs-50-logs-ux design.md
 * §4–§7). New file: the CS-15 `LogsView.test.tsx` is NOT edited. Same harness
 * as CS-15 (real `LogSessions`, fake `startLogs`, injected `loadContainers`).
 * RED today: no level tag/colour, raw timestamps, no target header, text
 * "Load older", no previous-container banner.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import LogsView from "./LogsView";
import { LogSessions } from "../../lib/logs/sessions";
import type { LogEvent, LogsSession, PodContainers, StartLogsArgs } from "../../lib/api";
import type { Activity } from "../../lib/shell/activity";
import { MOCK_POD_CONTAINERS } from "../../lib/mock-data";

const POD = "checkout-api-7d9f8b6c4-x2k9p";
const CONTAINERS: PodContainers = MOCK_POD_CONTAINERS[POD]; // api restarted 7×

type Call = { args: StartLogsArgs; onEvent: (e: LogEvent) => void };
let calls: Call[] = [];
let seq = 0;

async function fakeStart(args: StartLogsArgs, onEvent: (e: LogEvent) => void): Promise<LogsSession> {
  calls.push({ args, onEvent });
  return { sessionId: `l-${calls.length}`, stop: vi.fn(async () => undefined) };
}

const ACTIVITY: Activity = {
  id: "a-50",
  kind: "logs",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${POD}`,
  zone: "bottom",
  pinned: false,
  sessionId: null,
};

const loadContainers = vi.fn(async (): Promise<PodContainers> => structuredClone(CONTAINERS));

function emitLines(lines: Array<[string | null, string]>) {
  seq += 1;
  const c = calls[calls.length - 1];
  act(() => c.onEvent({ kind: "status", seq, status: { state: "live" } }));
  seq += 1;
  act(() =>
    c.onEvent({ kind: "lines", seq, lines: lines.map(([ts, text]) => ({ ts, text })), bytes: 1 }),
  );
}

async function setup() {
  const utils = render(
    <LogsView activity={ACTIVITY} sessions={new LogSessions(fakeStart)} loadContainers={loadContainers} />,
  );
  await waitFor(() => expect(calls).toHaveLength(1));
  return utils;
}

beforeEach(() => {
  calls = [];
  seq = 0;
  loadContainers.mockClear();
});

describe("CS-50 — level colour (tokens only, never colour alone)", () => {
  it("tags each recognised line with data-level, a text tag and a token class", async () => {
    await setup();
    emitLines([
      [null, 'level=error msg="boom"'],
      [null, "level=warn msg=slow"],
      [null, "level=info msg=up"],
      [null, "level=debug msg=probe"],
      [null, "plain line"],
    ]);
    const rows = await screen.findAllByTestId("log-line");
    expect(rows.map((r) => r.getAttribute("data-level"))).toEqual(["error", "warn", "info", "debug", null]);

    const tag = (row: HTMLElement) => within(row).queryByTestId("log-level");
    expect(tag(rows[0])?.textContent).toBe("ERR");
    expect(tag(rows[1])?.textContent).toBe("WARN");
    expect(tag(rows[2])?.textContent).toBe("INFO");
    expect(tag(rows[3])?.textContent).toBe("DBG");
    expect(tag(rows[4])).toBeNull();

    expect(tag(rows[0])?.classList.contains("text-err")).toBe(true);
    expect(tag(rows[1])?.classList.contains("text-warn")).toBe(true);
    expect(tag(rows[2])?.classList.contains("text-info")).toBe(true);
    expect(tag(rows[3])?.classList.contains("text-faint")).toBe(true);
  });

  it("colours the message of an error line only; no literal colour classes", async () => {
    const { container } = await setup();
    emitLines([
      [null, "level=error msg=boom"],
      [null, "level=info msg=up"],
    ]);
    const rows = await screen.findAllByTestId("log-line");
    expect(within(rows[0]).getByTestId("log-msg").classList.contains("text-err")).toBe(true);
    expect(within(rows[1]).getByTestId("log-msg").classList.contains("text-err")).toBe(false);
    // C1: tokens only — no bracketed/arbitrary colour utilities in the view.
    expect(container.innerHTML).not.toMatch(/(?:text|bg|border)-\[#|text-(?:red|green|yellow|blue|amber)-\d/);
  });

  it("a search hit keeps working inside a coloured line", async () => {
    await setup();
    emitLines([[null, "level=error msg=boom"]]);
    await screen.findAllByTestId("log-line");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search logs" }), { target: { value: "boom" } });
    expect(screen.getByTestId("log-line").querySelector("mark")?.textContent).toBe("boom");
  });
});

describe("CS-50 — readable timestamps", () => {
  it("shows UTC HH:MM:SS.mmm and keeps the full RFC 3339 value as the tooltip", async () => {
    await setup();
    emitLines([["2026-11-12T09:00:00.123456789Z", "line"]]);
    await screen.findAllByTestId("log-line");
    fireEvent.click(screen.getByRole("button", { name: "Show timestamps" }));
    const ts = screen.getByTestId("log-ts");
    expect(ts.textContent).toBe("09:00:00.123");
    expect(ts.getAttribute("title")).toBe("2026-11-12T09:00:00.123456789Z");
  });
});

describe("CS-50 — target and labels at full size", () => {
  it("shows the pod target in a header at the body size, and nothing in the view uses text-2xs", async () => {
    const { container } = await setup();
    const target = screen.getByTestId("logs-target");
    expect(target.textContent).toContain(POD);
    expect(target.className).not.toMatch(/text-2xs/);
    expect(container.querySelector(".text-2xs")).toBeNull();
  });
});

describe("CS-50 — Load older is an icon", () => {
  it("is icon-only with an accessible name, a 24 px target and the load-older glyph", async () => {
    await setup();
    emitLines([[null, "x"]]);
    const btn = screen.getByTestId("logs-load-older");
    expect(btn.getAttribute("aria-label")).toBe("Load older lines");
    expect(btn.getAttribute("title")).toBe("Load older lines");
    expect((btn.textContent ?? "").trim()).toBe("");
    expect(btn.querySelector('svg[data-icon="load-older"]')).not.toBeNull();
    expect(btn.className).toContain("min-h-hit");
    fireEvent.click(btn);
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].args.tailLines).toBe(2000);
  });
});

describe("CS-50 — Follow", () => {
  it("is an icon toggle named Follow, pressed by default, no visible text", async () => {
    await setup();
    const follow = screen.getByTestId("logs-follow");
    expect(follow.getAttribute("aria-label")).toBe("Follow");
    expect(follow.getAttribute("aria-pressed")).toBe("true");
    expect((follow.textContent ?? "").trim()).toBe("");
    expect(follow.querySelector("svg")).not.toBeNull();
  });
});

describe("CS-50 — previous container banner", () => {
  it("appears only while previous is on and names the container and restart count", async () => {
    await setup();
    expect(screen.queryByTestId("logs-previous-banner")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Previous container" }));
    await waitFor(() => expect(calls).toHaveLength(2));
    const banner = await screen.findByTestId("logs-previous-banner");
    expect(banner.textContent).toContain("api");
    expect(banner.textContent).toContain("7");
    expect(banner.getAttribute("role")).toBe("status");

    fireEvent.click(screen.getByRole("button", { name: "Previous container" }));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(screen.queryByTestId("logs-previous-banner")).toBeNull();
  });
});
