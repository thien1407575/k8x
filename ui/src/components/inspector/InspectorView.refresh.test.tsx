/**
 * cs-ui-q3 [red] slice q3-6 acceptance: Inspector header and container blocks
 * (principles 2 and 4). The resource name is never ellipsised (wraps, full
 * name stays in `title`), the namespace is plain text (no boxed chip), the
 * state keeps its text + tone but loses the box, and a container is a
 * divider-separated block, not a nested bordered card. Frame ids per
 * InspectorView.frame.test.tsx. Planner-owned, READ-ONLY for implementers.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { LoadUsage } from "./InspectorUsage";
import type { LoadPodSpec } from "./InspectorPodSpec";
import type { Activity } from "../../lib/shell/activity";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";

afterEach(() => vi.restoreAllMocks());
const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const activity: Activity = {
  id: "a-q3",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
};
const toks = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

async function ready() {
  render(
    <InspectorView
      activity={activity}
      loadDescribe={vi.fn<LoadDescribe>(async () => structuredClone(MOCK_POD_DESCRIBE[NAME]))}
      loadEvents={vi.fn<LoadEvents>(async () => ({ events: [], truncated: false }))}
      loadUsage={vi.fn<LoadUsage>(() => new Promise(() => undefined))}
      loadPodSpec={vi.fn<LoadPodSpec>(() => new Promise(() => undefined))}
      copyName={vi.fn(async () => undefined)}
    />,
  );
  await screen.findByTestId("inspector-status");
  return screen.getByTestId("inspector-header");
}

describe("Inspector header and containers (q3-6)", () => {
  it("the resource name wraps instead of truncating; full name stays in title", async () => {
    const h = await ready();
    const h2 = within(h).getByRole("heading", { level: 2 });
    expect(toks(h2)).not.toContain("truncate");
    expect(toks(h2).some((c) => c === "break-all" || c === "[overflow-wrap:anywhere]" || c === "wrap-anywhere")).toBe(true);
    expect(h2.getAttribute("title")).toBe(NAME);
  });

  it("state chip keeps its text and tone but has no border; namespace is plain text", async () => {
    const h = await ready();
    const st = within(h).getByTestId("inspector-status");
    expect(st.textContent).toContain("CrashLoopBackOff");
    expect(toks(st)).not.toContain("border");
    const ns = Array.from(h.querySelectorAll("span")).find((s) => s.textContent === "checkout");
    expect(ns).toBeDefined();
    expect(toks(ns as Element)).not.toContain("border");
  });

  it("a container is not a nested bordered card", async () => {
    await ready();
    const c = screen.getAllByTestId(/^inspector-container-/)[0];
    const t = toks(c);
    expect(t).not.toContain("border");
    expect(t).not.toContain("rounded");
    expect(t.some((x) => /^bg-panel/.test(x))).toBe(false);
  });
});
