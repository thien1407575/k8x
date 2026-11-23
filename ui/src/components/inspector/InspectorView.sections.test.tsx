/**
 * CS-34-1b [red] — Pod inspector sections on `InspectorSection`: collapse
 * defaults, toggling, jump bar, Conditions auto-open
 * (design.md §34-1b, spec "Default open sections", ui-ux §2 "Collapse behaviour").
 *
 * Section ids pinned here by the planner (design.md leaves them open):
 * `containers`, `events`, `usage`, `spec`, `conditions`, `metadata`
 * -> `section-<id>` / `section-<id>-toggle`, body DOM id `inspector-section-<id>-body`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { LoadUsage } from "./InspectorUsage";
import type { LoadPodSpec } from "./InspectorPodSpec";
import type { Activity } from "../../lib/shell/activity";
import type { PodDescribe } from "../../lib/api";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";
import { sectionMemory } from "../../lib/inspect/sectionState";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const FIXTURE = MOCK_POD_DESCRIBE[NAME];

const activity: Activity = {
  id: "a-34b-s",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
};

const scrollIntoView = vi.fn();

beforeEach(() => {
  sectionMemory.clear();
  scrollIntoView.mockClear();
  // jsdom has no scrollIntoView; the jump bar calls it.
  window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => vi.restoreAllMocks());

async function ready(d: PodDescribe = structuredClone(FIXTURE)) {
  render(
    <InspectorView
      activity={activity}
      loadDescribe={vi.fn<LoadDescribe>(async () => d)}
      loadEvents={vi.fn<LoadEvents>(async () => ({ events: [], truncated: false }))}
      loadUsage={vi.fn<LoadUsage>(() => new Promise(() => undefined))}
      loadPodSpec={vi.fn<LoadPodSpec>(() => new Promise(() => undefined))}
    />,
  );
  await screen.findByTestId("inspector-status");
}

const toggle = (id: string) => screen.getByTestId(`section-${id}-toggle`);
const expanded = (id: string) => toggle(id).getAttribute("aria-expanded");
const body = (id: string) => document.getElementById(`inspector-section-${id}-body`);

describe("InspectorView sections — defaults", () => {
  it("opens Containers, Events and Metadata", async () => {
    await ready();
    for (const id of ["containers", "events", "metadata"]) expect(expanded(id)).toBe("true");
    expect(within(screen.getByTestId("section-containers")).getByTestId("inspector-container-api")).toBeTruthy();
    expect(within(screen.getByTestId("section-metadata")).getByTestId("inspector-labels")).toBeTruthy();
  });

  it("closes Usage and Pod spec, and renders no body for them", async () => {
    await ready();
    for (const id of ["usage", "spec"]) {
      expect(expanded(id)).toBe("false");
      expect(body(id)).toBeNull();
    }
  });

  it("opens Conditions when a condition is False", async () => {
    await ready();
    expect(expanded("conditions")).toBe("true");
    expect(within(screen.getByTestId("section-conditions")).getByTestId("inspector-conditions")).toBeTruthy();
  });

  it("keeps Conditions closed when every condition is True", async () => {
    const d = structuredClone(FIXTURE);
    d.conditions = d.conditions.map((c) => ({ ...c, status: "True" }));
    await ready(d);
    expect(expanded("conditions")).toBe("false");
    expect(screen.queryByTestId("inspector-conditions")).toBeNull();
  });
});

describe("InspectorView sections — headings", () => {
  it("each heading is one h3 whose button owns aria-expanded and aria-controls", async () => {
    await ready();
    const h3 = toggle("events").closest("h3");
    expect(h3).not.toBeNull();
    expect(toggle("events").getAttribute("aria-controls")).toBe("inspector-section-events-body");
    expect(screen.getAllByRole("heading", { level: 3, name: /^Events/ })).toHaveLength(1);
    expect(toggle("events").textContent).toMatch(/^Events/);
  });

  it("activating a heading closes and reopens the body (closed = nothing rendered)", async () => {
    await ready();
    expect(screen.getByTestId("inspector-events")).toBeTruthy();
    fireEvent.click(toggle("events"));
    expect(expanded("events")).toBe("false");
    expect(screen.queryByTestId("inspector-events")).toBeNull();
    fireEvent.click(toggle("events"));
    expect(expanded("events")).toBe("true");
    expect(await screen.findByTestId("inspector-events")).toBeTruthy();
  });

  it("opening Usage renders its section body", async () => {
    await ready();
    fireEvent.click(toggle("usage"));
    expect(expanded("usage")).toBe("true");
    expect(body("usage")).not.toBeNull();
  });
});

describe("InspectorView sections — jump bar", () => {
  const chip = (title: RegExp) =>
    within(screen.getByRole("navigation", { name: "Sections" })).getByRole("button", { name: title });

  it("a chip opens a closed section, scrolls to it, focuses its heading and marks the chip", async () => {
    await ready();
    expect(expanded("usage")).toBe("false");
    fireEvent.click(chip(/^Usage/));
    expect(expanded("usage")).toBe("true");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    await waitFor(() => expect(document.activeElement).toBe(toggle("usage")));
    expect(chip(/^Usage/).getAttribute("aria-current")).toBe("location");
  });

  it("a chip never collapses an already open section", async () => {
    await ready();
    fireEvent.click(chip(/^Containers/));
    expect(expanded("containers")).toBe("true");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });
});
