/**
 * CS-41 [red] — InspectorView seeded from the prefetch cache
 * (openspec/changes/cs-41-inspector-prefetch/design.md §3, ui-ux.md).
 * New optional prop `peekDescribe`: a fresh hit renders at once, then ONE
 * revalidating `loadDescribe` swaps the data in place.
 */
import { describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { Activity } from "../../lib/shell/activity";
import type { PodDescribe } from "../../lib/api";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const FIXTURE = MOCK_POD_DESCRIBE[NAME];

const activity: Activity = {
  id: "a-41",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
};

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const fixture = (): PodDescribe => structuredClone(FIXTURE) as PodDescribe;

describe("InspectorView — prefetch seed (peekDescribe)", () => {
  it("a fresh hit renders the content on the FIRST render: no skeleton, cached time shown", () => {
    const cachedAt = new Date("2026-11-26T09:59:40Z").getTime();
    const pending = deferred<PodDescribe>();
    const load = vi.fn<LoadDescribe>(() => pending.promise);
    const peek = vi.fn((_c: string, _n: string, _p: string) => ({ data: fixture(), fetchedAt: cachedAt }));
    render(<InspectorView activity={activity} loadDescribe={load} peekDescribe={peek} />);
    // synchronous: nothing awaited
    expect(screen.queryByTestId("inspector-skeleton")).toBeNull();
    expect(screen.getByTestId("inspector-status")).toBeTruthy();
    expect(screen.getByTestId("inspector-fetched")).toBeTruthy();
    expect(peek).toHaveBeenCalledWith("prod-eu-west", "checkout", NAME);
  });

  it("revalidates with exactly ONE loadDescribe call and swaps the data in place", async () => {
    const pending = deferred<PodDescribe>();
    const load = vi.fn<LoadDescribe>(() => pending.promise);
    render(
      <InspectorView
        activity={activity}
        loadDescribe={load}
        peekDescribe={() => ({ data: fixture(), fetchedAt: new Date("2026-11-26T09:00:00Z").getTime() })}
      />,
    );
    expect(load).toHaveBeenCalledTimes(1);
    const before = screen.getByTestId("inspector-fetched").textContent;
    // the view stays up while the revalidation is pending (no skeleton flash)
    expect(screen.queryByTestId("inspector-skeleton")).toBeNull();
    await act(async () => {
      pending.resolve(fixture());
      await pending.promise;
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("inspector-skeleton")).toBeNull();
    expect(screen.getByTestId("inspector-fetched").textContent).not.toBe(before); // time swapped to "now"
  });

  it("a revalidation that answers 404 marks the seeded snapshot deleted (not the error frame)", async () => {
    const load = vi.fn<LoadDescribe>(() => Promise.reject({ kind: "k8s", reason: "NotFound", code: 404 }));
    render(
      <InspectorView
        activity={activity}
        loadDescribe={load}
        peekDescribe={() => ({ data: fixture(), fetchedAt: Date.now() })}
      />,
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByTestId("inspector-error")).toBeNull();
    expect(screen.getByTestId("inspector-status")).toBeTruthy(); // snapshot kept
  });

  it("guards (pass today): no peekDescribe, or a null peek, keeps the skeleton until the load settles", async () => {
    const pending = deferred<PodDescribe>();
    const load = vi.fn<LoadDescribe>(() => pending.promise);
    const { unmount } = render(<InspectorView activity={activity} loadDescribe={load} />);
    expect(screen.getByTestId("inspector-skeleton")).toBeTruthy();
    unmount();
    render(<InspectorView activity={activity} loadDescribe={load} peekDescribe={() => null} />);
    expect(screen.getByTestId("inspector-skeleton")).toBeTruthy();
    await act(async () => {
      pending.resolve(fixture());
      await pending.promise;
    });
    expect(screen.getByTestId("inspector-status")).toBeTruthy();
  });
});
