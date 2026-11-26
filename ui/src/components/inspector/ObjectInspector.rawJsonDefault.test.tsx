/**
 * CS-34-3 [red] — Raw JSON is collapsed by default in `ObjectInspector`
 * (ui-ux §2 "Collapse behaviour": collapsed = Usage, Pod spec, Conditions,
 * Connection, Raw JSON; §5 table "Raw JSON: collapsed, masked for Secret";
 * Opus ruling R-1c-1: "Collapsed-by-default moves to 34-3").
 *
 * ISOLATED FILE ON PURPOSE: the frozen `ObjectInspector.body.test.tsx` and
 * `ObjectInspector.topology.test.tsx` (default props) still read `object-body-json`
 * right after load, so this pin can only go green once Opus has adapted those two
 * frozen files with a superseded-assertion commit (same style as 34-1b: each such
 * test opens `section-json` first). Until then this file is the one expected to stay
 * red — see tasks.md "Red status - 34-3". The `remember` memory is cleared per test
 * so the default is what is observed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ObjectInspector from "./ObjectInspector";
import type { Activity } from "../../lib/shell/activity";
import type { ManifestView, ObjectView, ResourceEvents_Serialize, ResourceRef } from "../../lib/bindings";
import { sectionMemory } from "../../lib/inspect/sectionState";
import { configMapData, secretKeys, textReveal } from "../../lib/configData/configData.fixtures";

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
  api.resourceConfigmapData.mockReset().mockImplementation(async () => configMapData());
  api.resourceSecretKeys.mockReset().mockImplementation(async () => secretKeys());
  api.secretReveal.mockReset().mockImplementation(async () => textReveal());
});
afterEach(() => {
  sectionMemory.clear();
  vi.restoreAllMocks();
});

const CASES = {
  deployment: {
    target: "obj/apps/v1/deployments@web",
    namespace: "checkout",
    masked: false,
    doc: { apiVersion: "apps/v1", kind: "Deployment", metadata: { name: "web", namespace: "checkout" }, spec: { replicas: 2 } },
  },
  secret: {
    target: "obj/v1/secrets@db-creds",
    namespace: "demo",
    masked: true,
    doc: {
      apiVersion: "v1",
      kind: "Secret",
      type: "Opaque",
      metadata: { name: "db-creds", namespace: "demo" },
      data: { password: "<masked>" },
    },
  },
} as const;
type Kind = keyof typeof CASES;

async function ready(kind: Kind) {
  const c = CASES[kind];
  const view: ObjectView = {
    json: JSON.stringify(c.doc),
    kind: c.doc.kind,
    apiVersion: c.doc.apiVersion,
    masked: c.masked,
    truncated: false,
  };
  const activity: Activity = {
    id: `a-34-3-json-${kind}`,
    kind: "inspector",
    clusterId: "prod-eu-west",
    namespace: c.namespace,
    target: c.target,
    zone: "right",
    pinned: false,
    sessionId: null,
  };
  const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };
  render(
    <ObjectInspector
      activity={activity}
      loadManifest={vi.fn<(cl: string, t: ResourceRef) => Promise<ManifestView>>()}
      loadObject={vi.fn<(cl: string, t: ResourceRef) => Promise<ObjectView>>(async () => view)}
      loadEvents={vi.fn<(cl: string, t: ResourceRef) => Promise<ResourceEvents_Serialize>>(async () => noEvents)}
      serviceEndpoints={false}
      onClose={vi.fn()}
    />,
  );
  await screen.findByTestId("object-body-overview");
}

// CS-46 integrity-ack: Raw JSON is the YAML tab now (no collapsible section). The tab is not
// selected by default, so its part is hidden; selecting it shows the JSON, Overview hides it again.
const yamlPart = () => document.querySelector<HTMLElement>('[data-part="yaml"]');

describe("ObjectInspector — Raw JSON default (R-1c-1)", () => {
  it.each(["deployment", "secret"] as const)("%s: the YAML tab is not selected and its part is hidden", async (kind) => {
    await ready(kind);
    expect(screen.queryByTestId("section-json-toggle")).toBeNull();
    expect(screen.getByRole("tab", { name: "YAML" }).getAttribute("aria-selected")).toBe("false");
    expect(yamlPart()?.hidden).toBe(true);
  });

  it("selecting YAML shows the JSON; going back to Overview hides it again", async () => {
    await ready("deployment");
    fireEvent.click(screen.getByRole("tab", { name: "YAML" }));
    expect(screen.getByRole("tab", { name: "YAML" }).getAttribute("aria-selected")).toBe("true");
    expect(yamlPart()?.hidden).toBe(false);
    expect(screen.getByTestId("object-body-json").textContent).toContain('"Deployment"');
    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    await waitFor(() => expect(yamlPart()?.hidden).toBe(true));
  });

  it("Metadata is open by default; Events is its own tab", async () => {
    await ready("deployment");
    expect(screen.getByTestId("section-metadata-toggle").getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByTestId("section-events-toggle")).toBeNull();
    expect(screen.getByRole("tab", { name: "Events" })).toBeTruthy();
  });
});
