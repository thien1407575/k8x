/**
 * CS-32 slice 32-3 acceptance tests — History section mounted in the pod
 * Inspector (ui-ux.md §3). READ-ONLY for implementers.
 *
 * Contract: InspectorView mounts `<InspectorHistory clusterId namespace pod
 * containers reloadToken={loadTick} />` right after `InspectorUsage`, only
 * once the describe snapshot is shown. `containers` is derived from the
 * describe snapshot (non-init containers, `cpuLimitMillis(resources.limits)`).
 * The api wrappers are replaced with a partial `vi.mock` so InspectorView.tsx
 * needs no new prop.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return {
    ...actual,
    prometheusDiscover: vi.fn(),
    podHistory: vi.fn(),
  };
});

import * as api from "../../lib/api";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { LoadUsage } from "./InspectorUsage";
import type { Activity } from "../../lib/shell/activity";
import type { PodDescribe } from "../../lib/api";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";
import { MOCK_POD_USAGE, PROM_DISCOVERY_ONE, PROM_HISTORY_CPU, PROM_HISTORY_THROTTLE, PROM_TARGET_SPEC } from "../../lib/metrics/fixtures";
import { resetTargets, setTarget } from "../../lib/metrics/promTarget";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const activity = (): Activity => ({
  id: "a-32",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
});

/** `api` gets a 500m CPU limit; every other container keeps no CPU limit. */
function describeWithCpuLimit(): PodDescribe {
  const d = structuredClone(MOCK_POD_DESCRIBE[NAME]) as PodDescribe;
  for (const c of d.containers) {
    if (c.name === "api") c.resources.limits = [...c.resources.limits, { resource: "cpu", value: "500m" }];
  }
  return d;
}

const okEvents = () => vi.fn<LoadEvents>(async () => ({ events: [], truncated: false }));
const okUsage = (): LoadUsage => async () => structuredClone(MOCK_POD_USAGE[NAME]);

function mountView(loadDescribe: LoadDescribe = async () => describeWithCpuLimit()) {
  return render(<InspectorView activity={activity()} loadDescribe={loadDescribe} loadEvents={okEvents()} loadUsage={okUsage()} />);
}

const podHistory = () => vi.mocked(api.podHistory);
const prometheusDiscover = () => vi.mocked(api.prometheusDiscover);

beforeEach(() => {
  resetTargets();
  podHistory().mockReset().mockImplementation(async () => structuredClone(PROM_HISTORY_CPU));
  prometheusDiscover().mockReset().mockResolvedValue(structuredClone(PROM_DISCOVERY_ONE));
});
afterEach(() => vi.useRealTimers());

describe("InspectorView history — mounting", () => {
  it("shows the History section after the describe snapshot, with no Prometheus request until a target is chosen", async () => {
    mountView();
    const section = await screen.findByTestId("inspector-history");
    expect(section.getAttribute("aria-label") ?? section.querySelector("h3")?.textContent).toBeTruthy();
    expect(screen.getByTestId("history-no-target")).toBeTruthy();
    expect(podHistory()).not.toHaveBeenCalled();
    expect(prometheusDiscover()).not.toHaveBeenCalled();
  });

  it("is not shown while describe is loading", async () => {
    let resolve!: (d: PodDescribe) => void;
    mountView(() => new Promise<PodDescribe>((r) => (resolve = r)));
    expect(screen.queryByTestId("inspector-history")).toBeNull();
    await act(async () => resolve(describeWithCpuLimit()));
    expect(await screen.findByTestId("inspector-history")).toBeTruthy();
  });

  it("sits right after the Usage section", async () => {
    mountView();
    const history = await screen.findByTestId("inspector-history");
    const usage = await screen.findByTestId("inspector-usage");
    expect(usage.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("with a session target it requests history for this pod", async () => {
    setTarget("prod-eu-west", PROM_TARGET_SPEC);
    mountView();
    await screen.findByTestId("history-chart");
    expect(podHistory()).toHaveBeenCalledTimes(1);
    expect(podHistory()).toHaveBeenCalledWith("prod-eu-west", PROM_TARGET_SPEC, {
      selector: { namespace: "checkout", pods: [NAME] },
      metric: "cpuUsage",
      window: "1h",
    });
  });
});

describe("InspectorView history — CPU limits come from describe", () => {
  it("throttling: the container with a CPU limit is drawn, the others get a no-limit row", async () => {
    setTarget("prod-eu-west", PROM_TARGET_SPEC);
    podHistory().mockImplementation(async (_c, _t, r) =>
      structuredClone(r.metric === "cpuThrottling" ? PROM_HISTORY_THROTTLE : PROM_HISTORY_CPU),
    );
    mountView();
    await screen.findByTestId("history-chart");
    fireEvent.click(screen.getByRole("tab", { name: "Throttling" }));
    await waitFor(() => expect(screen.getByTestId("history-throttle-nolimit-istio-proxy")).toBeTruthy());
    expect(screen.queryByTestId("history-throttle-nolimit-api")).toBeNull();
  });

  it("init containers are not offered as no-limit rows", async () => {
    setTarget("prod-eu-west", PROM_TARGET_SPEC);
    podHistory().mockImplementation(async (_c, _t, r) =>
      structuredClone(r.metric === "cpuThrottling" ? PROM_HISTORY_THROTTLE : PROM_HISTORY_CPU),
    );
    mountView();
    await screen.findByTestId("history-chart");
    fireEvent.click(screen.getByRole("tab", { name: "Throttling" }));
    await screen.findByTestId("history-throttle-nolimit-istio-proxy");
    expect(screen.queryByTestId("history-throttle-nolimit-migrate")).toBeNull();
  });
});

describe("InspectorView history — Refresh", () => {
  it("the Inspector Refresh button reloads history once the 15 s floor has passed", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-21T10:00:00Z"));
    setTarget("prod-eu-west", PROM_TARGET_SPEC);
    mountView();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(podHistory()).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_100);
    });
    const refresh = screen.getByTestId("inspector-refresh") as HTMLButtonElement;
    // RTL `waitFor` does not drive vitest fake timers (it hangs); flush explicitly instead.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(refresh.disabled).toBe(false);
    fireEvent.click(refresh);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(podHistory()).toHaveBeenCalledTimes(2);
  });
});
