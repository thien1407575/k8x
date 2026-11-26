/**
 * CS-34-1c [red] — Secret masking inside the frame (design.md §34-1c
 * "collapsing Secret Data re-masks", ui-ux §2 "Collapse behaviour", §4 "Secret
 * reveal / auto-hide (unchanged from CS-24)", spec "Deleted state"). Reveal
 * stays the audited per-key `secretReveal` path; no reveal-all.
 *
 * Section id `data` -> `section-data-toggle`. The frame's header Refresh is the
 * only Refresh and it re-masks every value.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ObjectInspector from "./ObjectInspector";
import type { Activity } from "../../lib/shell/activity";
import type { ManifestView, ObjectView, ResourceEvents_Serialize, ResourceRef } from "../../lib/bindings";
import { sectionMemory } from "../../lib/inspect/sectionState";
import { MARKER, secretKeys, textReveal } from "../../lib/configData/configData.fixtures";

const api = vi.hoisted(() => ({
  resourceConfigmapData: vi.fn(),
  resourceSecretKeys: vi.fn(),
  secretReveal: vi.fn(),
}));
vi.mock("../../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/api")>()),
  ...api,
}));

beforeEach(() => {
  sectionMemory.clear();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  api.resourceConfigmapData.mockReset();
  api.resourceSecretKeys.mockReset().mockImplementation(async () => secretKeys());
  api.secretReveal.mockReset().mockImplementation(async () => textReveal());
});
afterEach(() => vi.restoreAllMocks());

const activity: Activity = {
  id: "a-34c-secret",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "demo",
  target: "obj/v1/secrets@db-creds",
  zone: "right",
  pinned: false,
  sessionId: null,
};
const SECRET = {
  apiVersion: "v1",
  kind: "Secret",
  type: "Opaque",
  metadata: { name: "db-creds", namespace: "demo" },
  data: { "api-token": "<masked>", "blob.bin": "<masked>", password: "<masked>" },
};

async function ready() {
  const view: ObjectView = {
    json: JSON.stringify(SECRET),
    kind: "Secret",
    apiVersion: "v1",
    masked: true,
    truncated: false,
  };
  const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };
  const utils = render(
    <ObjectInspector
      activity={activity}
      loadManifest={vi.fn<(c: string, t: ResourceRef) => Promise<ManifestView>>()}
      loadObject={vi.fn<(c: string, t: ResourceRef) => Promise<ObjectView>>(async () => view)}
      loadEvents={vi.fn<(c: string, t: ResourceRef) => Promise<ResourceEvents_Serialize>>(async () => noEvents)}
      onClose={() => undefined}
    />,
  );
  const row = await screen.findByTestId("secret-row-password");
  return { ...utils, row };
}

async function reveal(row: HTMLElement) {
  fireEvent.click(within(row).getByTestId("secret-reveal"));
  await within(row).findByTestId("secret-value");
}

describe("Secret Data inside the frame", () => {
  it("the Data section holds the masked rows; nothing is revealed by default", async () => {
    const { row } = await ready();
    expect(within(screen.getByTestId("section-data")).getByTestId("secret-section")).toBeTruthy();
    expect(within(row).getByTestId("secret-mask")).toBeTruthy();
    expect(screen.queryByTestId("secret-value")).toBeNull();
    expect(api.secretReveal).not.toHaveBeenCalled();
  });

  it("collapsing Data removes the section and every revealed value from the DOM", async () => {
    const { row, container } = await ready();
    await reveal(row);
    expect(container.innerHTML).toContain(MARKER);
    fireEvent.click(screen.getByTestId("section-data-toggle"));
    expect(screen.getByTestId("section-data-toggle").getAttribute("aria-expanded")).toBe("false");
    expect(container.innerHTML).not.toContain(MARKER);
    expect(screen.queryByTestId("secret-section")).toBeNull();
    expect(screen.queryByTestId("secret-value")).toBeNull();
  });

  it("reopening Data shows every key masked again and does not re-reveal", async () => {
    const { row, container } = await ready();
    await reveal(row);
    expect(api.secretReveal).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("section-data-toggle"));
    fireEvent.click(screen.getByTestId("section-data-toggle"));
    const again = await screen.findByTestId("secret-row-password");
    expect(within(again).getByTestId("secret-mask")).toBeTruthy();
    expect(screen.queryByTestId("secret-value")).toBeNull();
    expect(container.innerHTML).not.toContain(MARKER);
    expect(api.secretReveal).toHaveBeenCalledTimes(1);
  });

  it("header Refresh re-masks a revealed value", async () => {
    const { row, container } = await ready();
    await reveal(row);
    fireEvent.click(screen.getByTestId("object-inspector-refresh"));
    await waitFor(() => expect(container.innerHTML).not.toContain(MARKER));
    const again = await screen.findByTestId("secret-row-password");
    expect(within(again).getByTestId("secret-mask")).toBeTruthy();
    expect(screen.queryByTestId("secret-value")).toBeNull();
  });

  // CS-46 integrity-ack: Events is a tab now. Visiting it (and back) or collapsing Metadata
  // neither re-masks nor collapses Data.
  it("visiting the Events tab or collapsing Metadata does not re-mask or collapse Data", async () => {
    const { row, container } = await ready();
    await reveal(row);
    fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    fireEvent.click(screen.getByTestId("section-metadata-toggle"));
    expect(screen.getByTestId("section-data-toggle").getAttribute("aria-expanded")).toBe("true");
    expect(container.innerHTML).toContain(MARKER);
  });
});
