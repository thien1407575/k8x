/**
 * CS-24 24-2 [red] — pod `InspectorView` mounts the "Config & env" section
 * (OQ-24-23): after the describe loads, after `inspector-podspec`, collapsed,
 * lazy; `inspector-refresh` re-masks.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { LoadUsage } from "./InspectorUsage";
import type { Activity } from "../../lib/shell/activity";
import type { LoadPodConfigRefs, RevealSecret } from "../../lib/configData/types";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";
import { MARKER, podRefs, textReveal } from "../../lib/configData/configData.fixtures";

afterEach(() => vi.restoreAllMocks());

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const activity: Activity = {
  id: "a-24",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
};

function setup() {
  const loadPodConfigRefs = vi.fn<LoadPodConfigRefs>(async () => podRefs());
  const revealSecret = vi.fn<RevealSecret>(async () => textReveal());
  const utils = render(
    <InspectorView
      activity={activity}
      loadDescribe={vi.fn<LoadDescribe>(async () => structuredClone(MOCK_POD_DESCRIBE[NAME]))}
      loadEvents={vi.fn<LoadEvents>(async () => ({ events: [], truncated: false }))}
      loadUsage={vi.fn<LoadUsage>(() => new Promise(() => undefined))}
      loadPodConfigRefs={loadPodConfigRefs}
      revealSecret={revealSecret}
    />,
  );
  return { ...utils, loadPodConfigRefs, revealSecret };
}

describe("InspectorView - pod Config & env", () => {
  it("toggle appears after the describe loads, after the Events section; collapsed and lazy", async () => {
    const { loadPodConfigRefs } = setup();
    const toggle = await screen.findByTestId("pod-config-toggle");
    // CS-34 (ui-ux §2/§3.1): Environment/Config sits third, right after Events; Pod spec is a
    // closed diagnostic section whose body is not rendered, so Events is the stable anchor.
    const events = await screen.findByTestId("section-events");
    expect(events.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(loadPodConfigRefs).not.toHaveBeenCalled();
  });

  it("click => exactly one fetch with (cluster, namespace, pod name)", async () => {
    const { loadPodConfigRefs } = setup();
    fireEvent.click(await screen.findByTestId("pod-config-toggle"));
    await screen.findByTestId("pod-env-web-LOG_LEVEL");
    expect(loadPodConfigRefs).toHaveBeenCalledTimes(1);
    expect(loadPodConfigRefs).toHaveBeenCalledWith("prod-eu-west", "checkout", NAME);
  });

  it("inspector Refresh re-masks a revealed value", async () => {
    const { container } = setup();
    fireEvent.click(await screen.findByTestId("pod-config-toggle"));
    const row = await screen.findByTestId("pod-env-web-DB_PASSWORD");
    fireEvent.click(within(row).getByTestId("secret-reveal"));
    await within(row).findByTestId("secret-value");
    expect(container.innerHTML).toContain(MARKER);
    fireEvent.click(screen.getByTestId("inspector-refresh"));
    expect(container.innerHTML).not.toContain(MARKER);
  });
});
