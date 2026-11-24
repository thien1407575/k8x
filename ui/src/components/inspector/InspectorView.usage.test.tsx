/**
 * CS-17 Step B acceptance tests — Usage section of the pod Inspector
 * (openspec/changes/cs-17-pod-metrics/design.md §"Bước B" InspectorUsage;
 * UXR-30, DECISIONS #30: usage | request | limit | % req | % lim per
 * container + pod total, source + sample time, `—` + reason, never `0`).
 */
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { sectionMemory } from "../../lib/inspect/sectionState";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { LoadUsage } from "./InspectorUsage";
import type { Activity } from "../../lib/shell/activity";
import type { IpcError, PodDescribe, PodUsage } from "../../lib/api";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";
import { EMPTY_FIGURES, MOCK_POD_USAGE } from "../../lib/metrics/fixtures";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const DESCRIBE = MOCK_POD_DESCRIBE[NAME];

/** api (main) + envoy (native sidecar), sample 12 s old, 30 s window. */
function withSidecar(): PodUsage {
  return { ...structuredClone(MOCK_POD_USAGE["checkout-api-6b8d7f5c9-q8f2j"]), name: NAME };
}
/** metrics-server has no sample: requests/limits only. */
function noSample(): PodUsage {
  return structuredClone(MOCK_POD_USAGE[NAME]);
}

const activity = (target = `pod/${NAME}`): Activity => ({
  id: "a-17",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target,
  zone: "right",
  pinned: false,
  sessionId: null,
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const okDescribe = () => vi.fn<LoadDescribe>(async () => structuredClone(DESCRIBE));
const okEvents = () => vi.fn<LoadEvents>(async () => ({ events: [], truncated: false }));

// CS-34 (design.md "Default open sections"): Usage is closed by default and a closed
// section renders no body, so every Usage assertion opens the section first.
beforeEach(() => sectionMemory.clear());

async function openUsage() {
  const toggle = await screen.findByTestId("section-usage-toggle");
  if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
}

async function withUsage(usage: PodUsage = withSidecar()) {
  const loadDescribe = okDescribe();
  const loadUsage = vi.fn<LoadUsage>(async () => usage);
  render(<InspectorView activity={activity()} loadDescribe={loadDescribe} loadEvents={okEvents()} loadUsage={loadUsage} />);
  await openUsage();
  await screen.findByTestId("inspector-usage-source");
  return { loadDescribe, loadUsage };
}

const cells = (testId: string) => Array.from(screen.getByTestId(testId).children).map((c) => c.textContent);

async function clickRefreshWhenEnabled() {
  const button = await screen.findByTestId("inspector-refresh");
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("InspectorView usage — loading", () => {
  it("loads usage once, only after the describe snapshot is shown", async () => {
    const d = deferred<PodDescribe>();
    const loadUsage = vi.fn<LoadUsage>(async () => withSidecar());
    render(<InspectorView activity={activity()} loadDescribe={() => d.promise} loadEvents={okEvents()} loadUsage={loadUsage} />);
    expect(loadUsage).not.toHaveBeenCalled();
    expect(screen.queryByTestId("inspector-usage")).toBeNull();
    await act(async () => d.resolve(structuredClone(DESCRIBE)));
    await openUsage();
    await screen.findByTestId("inspector-usage-source");
    expect(loadUsage).toHaveBeenCalledTimes(1);
    expect(loadUsage).toHaveBeenCalledWith("prod-eu-west", "checkout", NAME);
  });

  it("makes no usage call when the describe fails or the target is unsupported", async () => {
    const loadUsage = vi.fn<LoadUsage>(async () => withSidecar());
    const err: IpcError = { kind: "notFound", message: "cluster `prod-eu-west` is not connected" };
    const { unmount } = render(
      <InspectorView activity={activity()} loadDescribe={async () => Promise.reject(err)} loadEvents={okEvents()} loadUsage={loadUsage} />,
    );
    await screen.findByTestId("inspector-error");
    unmount();
    render(<InspectorView activity={activity("v1/pods")} loadDescribe={okDescribe()} loadEvents={okEvents()} loadUsage={loadUsage} />);
    await screen.findByTestId("inspector-error");
    expect(loadUsage).not.toHaveBeenCalled();
    expect(screen.queryByTestId("inspector-usage")).toBeNull();
  });

  it("shows a loading line until the first usage load resolves", async () => {
    const u = deferred<PodUsage>();
    render(<InspectorView activity={activity()} loadDescribe={okDescribe()} loadEvents={okEvents()} loadUsage={() => u.promise} />);
    await openUsage();
    const loading = await screen.findByTestId("inspector-usage-loading");
    expect(loading.textContent).toBe("Loading usage…");
    expect(loading.getAttribute("role")).toBe("status");
    expect(screen.getByTestId("inspector-status")).toBeTruthy();
    await act(async () => u.resolve(withSidecar()));
    expect(screen.queryByTestId("inspector-usage-loading")).toBeNull();
    expect(screen.getByTestId("inspector-usage-source")).toBeTruthy();
  });

  it("a usage error shows reason — hint with its own Retry; the describe stays visible", async () => {
    const err: IpcError = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: get pods" };
    const loadDescribe = okDescribe();
    const loadUsage = vi.fn<LoadUsage>().mockRejectedValueOnce(err).mockResolvedValueOnce(withSidecar());
    render(<InspectorView activity={activity()} loadDescribe={loadDescribe} loadEvents={okEvents()} loadUsage={loadUsage} />);
    await openUsage();
    const box = await screen.findByTestId("inspector-usage-error");
    expect(box.getAttribute("role")).toBe("alert");
    expect(box.textContent).toContain("Forbidden");
    expect(box.textContent).toContain("check RBAC: get pods");
    expect(screen.getByTestId("inspector-status").textContent).toContain("CrashLoopBackOff");
    expect(screen.queryByTestId("inspector-error")).toBeNull();
    fireEvent.click(screen.getByTestId("inspector-usage-retry"));
    await screen.findByTestId("inspector-usage-source");
    expect(loadUsage).toHaveBeenCalledTimes(2);
    expect(loadDescribe).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("inspector-usage-error")).toBeNull();
  });

  it("Refresh reloads describe AND usage, keeping the previous figures visible meanwhile", async () => {
    const second = deferred<PodUsage>();
    const loadDescribe = okDescribe();
    const loadUsage = vi.fn<LoadUsage>().mockResolvedValueOnce(withSidecar()).mockImplementationOnce(() => second.promise);
    render(<InspectorView activity={activity()} loadDescribe={loadDescribe} loadEvents={okEvents()} loadUsage={loadUsage} />);
    await openUsage();
    await screen.findByTestId("inspector-usage-cpu-api");
    fireEvent.click(screen.getByTestId("inspector-refresh"));
    await waitFor(() => expect(loadUsage).toHaveBeenCalledTimes(2));
    expect(loadDescribe).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("inspector-usage-cpu-api")).toBeTruthy();
    expect(screen.queryByTestId("inspector-usage-loading")).toBeNull();
    await act(async () => second.resolve(noSample()));
    await screen.findByTestId("inspector-usage-unavailable");
  });

  it("Refresh while a usage load is pending starts no second call; one coalesced follow-up", async () => {
    const first = deferred<PodUsage>();
    const loadDescribe = okDescribe();
    const loadUsage = vi
      .fn<LoadUsage>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementation(async () => withSidecar());
    render(<InspectorView activity={activity()} loadDescribe={loadDescribe} loadEvents={okEvents()} loadUsage={loadUsage} />);
    await openUsage();
    await screen.findByTestId("inspector-usage-loading");
    for (let i = 0; i < 5; i++) {
      await clickRefreshWhenEnabled();
    }
    await waitFor(() => expect(loadDescribe).toHaveBeenCalledTimes(6));
    expect(loadUsage, "no stacking while a load is pending").toHaveBeenCalledTimes(1);
    await act(async () => first.resolve(withSidecar()));
    await screen.findByTestId("inspector-usage-source");
    await waitFor(() => expect(loadUsage).toHaveBeenCalledTimes(2));
    expect(loadUsage, "exactly one coalesced follow-up").toHaveBeenCalledTimes(2);
  });

  it("settles under React StrictMode (no stuck loading line)", async () => {
    const loadUsage = vi.fn<LoadUsage>(async () => withSidecar());
    render(
      <StrictMode>
        <InspectorView activity={activity()} loadDescribe={okDescribe()} loadEvents={okEvents()} loadUsage={loadUsage} />
      </StrictMode>,
    );
    await openUsage();
    await screen.findByTestId("inspector-usage-source");
    expect(screen.queryByTestId("inspector-usage-loading")).toBeNull();
    expect(loadUsage.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("no automatic usage refresh (each load also GETs the pod)", async () => {
    vi.useFakeTimers();
    const loadUsage = vi.fn<LoadUsage>(async () => withSidecar());
    render(<InspectorView activity={activity()} loadDescribe={okDescribe()} loadEvents={okEvents()} loadUsage={loadUsage} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    // CS-34: Usage is closed by default; open it (RTL waitFor hangs on fake timers, so flush explicitly).
    const toggle = screen.getByTestId("section-usage-toggle");
    if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(loadUsage).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(loadUsage).toHaveBeenCalledTimes(1);
  });

  it("uses the fixture adapter when no loader is passed (App wiring unchanged)", async () => {
    render(<InspectorView activity={activity()} loadDescribe={okDescribe()} loadEvents={okEvents()} />);
    await openUsage();
    const line = await screen.findByTestId("inspector-usage-unavailable");
    expect(line.textContent).toContain("no sample for this pod");
  });
});

describe("InspectorView usage — content", () => {
  it("sits after the summary strip and after the Containers section (design.md/ui-ux §2 section order)", async () => {
    await withUsage();
    const section = screen.getByTestId("inspector-usage");
    expect(section.getAttribute("aria-label")).toBe("Usage");
    expect(within(section).getByRole("heading", { name: /^Usage/ })).toBeTruthy();
    const summary = screen.getByTestId("inspector-summary");
    const firstContainer = screen.getByTestId("inspector-container-api");
    expect(summary.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(firstContainer.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("labels the source, window and sample age", async () => {
    await withUsage();
    expect(screen.getByTestId("inspector-usage-source").textContent).toBe("metrics-server · 30s window · 12s ago");
    expect(screen.queryByTestId("inspector-usage-unavailable")).toBeNull();
  });

  it("CPU table: usage | request | limit | % req | % lim per container, sidecar labelled, pod total", async () => {
    await withUsage();
    const section = screen.getByTestId("inspector-usage");
    const table = within(section).getByRole("table", { name: "CPU" });
    expect(table).toBe(screen.getByTestId("inspector-usage-cpu"));
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
      "Container",
      "Usage",
      "Request",
      "Limit",
      "% req",
      "% lim",
    ]);
    expect(cells("inspector-usage-cpu-api")).toEqual(["api", "125m", "250m", "500m", "50%", "25%"]);
    expect(cells("inspector-usage-cpu-envoy")).toEqual(["envoy (sidecar)", "15m", "100m", "—", "15%", "no limit"]);
    expect(cells("inspector-usage-cpu-total")).toEqual(["Pod total", "140m", "350m", "—", "40%", "no limit"]);
  });

  it("Memory table is the working set", async () => {
    await withUsage();
    const table = within(screen.getByTestId("inspector-usage")).getByRole("table", { name: "Memory (working set)" });
    expect(table).toBe(screen.getByTestId("inspector-usage-memory"));
    expect(cells("inspector-usage-memory-api")).toEqual(["api", "128Mi", "256Mi", "512Mi", "50%", "25%"]);
    expect(cells("inspector-usage-memory-envoy")).toEqual(["envoy (sidecar)", "48Mi", "64Mi", "128Mi", "75%", "38%"]);
    expect(cells("inspector-usage-memory-total")).toEqual(["Pod total", "176Mi", "320Mi", "640Mi", "55%", "28%"]);
  });

  it("rows follow wire order, total last", async () => {
    await withUsage();
    const rows = Array.from(screen.getByTestId("inspector-usage-cpu").querySelectorAll("[data-testid^='inspector-usage-cpu-']"));
    expect(rows.map((r) => r.getAttribute("data-testid"))).toEqual([
      "inspector-usage-cpu-api",
      "inspector-usage-cpu-envoy",
      "inspector-usage-cpu-total",
    ]);
  });

  it("no sample → reason — hint; requests/limits still shown; usage and % are — (never 0)", async () => {
    const usage = noSample();
    if (usage.sample.state !== "unavailable") throw new Error("fixture changed");
    await withUsage(usage);
    const line = screen.getByTestId("inspector-usage-unavailable");
    expect(line.getAttribute("role")).toBe("status");
    expect(line.textContent).toBe(`no sample for this pod — ${usage.sample.hint}`);
    expect(screen.getByTestId("inspector-usage-source").textContent).toBe("metrics-server · unavailable");
    expect(cells("inspector-usage-cpu-api")).toEqual(["api", "—", "250m", "500m", "—", "—"]);
    expect(cells("inspector-usage-memory-api")).toEqual(["api", "—", "256Mi", "256Mi", "—", "—"]);
    expect(cells("inspector-usage-cpu-total")).toEqual(["Pod total", "—", "250m", "500m", "—", "—"]);
  });

  it("no request / no limit are spelled out in the % columns", async () => {
    const usage = withSidecar();
    usage.containers = [{ name: "app", role: "main", figures: structuredClone(EMPTY_FIGURES) }];
    usage.total = structuredClone(EMPTY_FIGURES);
    await withUsage(usage);
    expect(cells("inspector-usage-cpu-app")).toEqual(["app", "—", "—", "—", "no request", "no limit"]);
    expect(cells("inspector-usage-memory-total")).toEqual(["Pod total", "—", "—", "—", "no request", "no limit"]);
  });

  it("flags truncated container lists", async () => {
    await withUsage({ ...withSidecar(), truncated: true });
    const note = screen.getByTestId("inspector-usage-truncated");
    expect(note.getAttribute("role")).toBe("status");
    expect(note.textContent).toBe("Showing 2 containers — the pod has more; the total covers these 2 only.");
  });

  it("no truncated note when complete", async () => {
    await withUsage();
    expect(screen.queryByTestId("inspector-usage-truncated")).toBeNull();
  });

  it("the sample age keeps counting while the section is shown", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-13T10:00:00Z"));
    render(
      <InspectorView
        activity={activity()}
        loadDescribe={okDescribe()}
        loadEvents={okEvents()}
        loadUsage={async () => withSidecar()}
      />,
    );
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    }
    // CS-34: Usage is closed by default; open it, then flush the load.
    const toggle = screen.getByTestId("section-usage-toggle");
    if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    }
    expect(screen.getByTestId("inspector-usage-source").textContent).toBe("metrics-server · 30s window · 12s ago");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(screen.getByTestId("inspector-usage-source").textContent).toBe("metrics-server · 30s window · 17s ago");
  });

  it("keeps the CS-08a raw requests/limits block (source: kube API) unchanged", async () => {
    await withUsage();
    expect(screen.getByTestId("inspector-req-api-cpu").textContent).toBe("250m");
    expect(screen.getByTestId("inspector-fetched").textContent).toContain("source: kube API");
  });

  it("renders untrusted strings as text only", async () => {
    const usage = noSample();
    usage.sample = { state: "unavailable", reason: "error", hint: "<img src=x onerror=alert(1)>" };
    usage.containers[0].name = "<marquee>api</marquee>";
    await withUsage(usage);
    const section = screen.getByTestId("inspector-usage");
    expect(section.querySelector("img")).toBeNull();
    expect(section.querySelector("marquee")).toBeNull();
    expect(screen.getByTestId("inspector-usage-unavailable").textContent).toContain("<img src=x onerror=alert(1)>");
    expect(section.textContent).toContain("<marquee>api</marquee>");
  });
});
