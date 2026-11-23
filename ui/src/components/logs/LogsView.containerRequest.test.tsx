/**
 * CS-34-6 [red] — LogsView `containerRequest` (per-container Logs from the
 * Pod inspector; openspec/changes/cs-34-inspector-ux/design.md §34-6).
 * Same harness as LogsView.test.tsx: real `LogSessions` + fake `startLogs`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import LogsView from "./LogsView";
import { LogSessions } from "../../lib/logs/sessions";
import type { LogEvent, LogsSession, PodContainers, StartLogsArgs } from "../../lib/api";
import type { Activity } from "../../lib/shell/activity";
import { MOCK_POD_CONTAINERS } from "../../lib/mock-data";

const POD = "checkout-api-7d9f8b6c4-x2k9p";
const CONTAINERS: PodContainers = MOCK_POD_CONTAINERS[POD];

type Call = { args: StartLogsArgs; stop: ReturnType<typeof vi.fn> };
let calls: Call[] = [];

async function fakeStart(args: StartLogsArgs, onEvent: (e: LogEvent) => void): Promise<LogsSession> {
  void onEvent;
  const stop = vi.fn(async () => undefined);
  calls.push({ args, stop });
  return { sessionId: `l-${calls.length}`, stop };
}

const ACTIVITY: Activity = {
  id: "a-34-logs",
  kind: "logs",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${POD}`,
  zone: "bottom",
  pinned: false,
  sessionId: null,
};

const loadContainers = vi.fn(async (): Promise<PodContainers> => structuredClone(CONTAINERS));

async function started(n: number) {
  await waitFor(() => expect(calls).toHaveLength(n));
}

beforeEach(() => {
  calls = [];
  loadContainers.mockClear();
});

describe("LogsView — containerRequest", () => {
  it("boots with the requested container when it is listed", async () => {
    render(
      <LogsView
        activity={ACTIVITY}
        sessions={new LogSessions(fakeStart)}
        loadContainers={loadContainers}
        containerRequest={{ name: "istio-proxy", seq: 1 }}
      />,
    );
    await started(1);
    expect(calls[0].args).toMatchObject({ container: "istio-proxy", previous: false, tailLines: 500 });
    const picker = screen.getByRole("combobox", { name: "Container" }) as HTMLSelectElement;
    expect(picker.value).toBe("istio-proxy");
  });

  it("boots with the init container when that one is requested", async () => {
    render(
      <LogsView
        activity={ACTIVITY}
        sessions={new LogSessions(fakeStart)}
        loadContainers={loadContainers}
        containerRequest={{ name: "migrate", seq: 1 }}
      />,
    );
    await started(1);
    expect(calls[0].args.container).toBe("migrate");
  });

  it("falls back to the default container when the request is not listed", async () => {
    render(
      <LogsView
        activity={ACTIVITY}
        sessions={new LogSessions(fakeStart)}
        loadContainers={loadContainers}
        containerRequest={{ name: "gone", seq: 1 }}
      />,
    );
    await started(1);
    expect(calls[0].args.container).toBe("api");
  });

  it("a new request seq after boot restarts the session on that container", async () => {
    const sessions = new LogSessions(fakeStart);
    const { rerender } = render(
      <LogsView activity={ACTIVITY} sessions={sessions} loadContainers={loadContainers} />,
    );
    await started(1);
    expect(calls[0].args.container).toBe("api");

    rerender(
      <LogsView
        activity={ACTIVITY}
        sessions={sessions}
        loadContainers={loadContainers}
        containerRequest={{ name: "istio-proxy", seq: 2 }}
      />,
    );
    await started(2);
    expect(calls[0].stop).toHaveBeenCalled();
    expect(calls[1].args).toMatchObject({ container: "istio-proxy", previous: false });

    // Same seq again: no extra restart.
    rerender(
      <LogsView
        activity={ACTIVITY}
        sessions={sessions}
        loadContainers={loadContainers}
        containerRequest={{ name: "istio-proxy", seq: 2 }}
      />,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveLength(2);
  });
});
