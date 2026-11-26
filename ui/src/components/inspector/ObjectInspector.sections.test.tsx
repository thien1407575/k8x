/**
 * CS-34-1c [red] — `ObjectInspector` sections on `InspectorSection`: primary
 * section, Events and Metadata open by default, heading buttons, closed = no
 * body, jump bar (design.md §34-1b/1c, spec "One inspector frame", ui-ux §2
 * "Collapse behaviour").
 *
 * Section ids pinned here by the planner: Service `ports`/`events`/`metadata`/`json`;
 * ConfigMap + Secret `data`/`events`/`metadata`/`json`; other kinds
 * `events`/`metadata`/`json` -> `section-<id>`, `section-<id>-toggle`, body DOM
 * id `inspector-section-<id>-body`.
 *
 * The default state of `json` and section order are NOT pinned: frozen
 * `ObjectInspector.body.test.tsx` / `ObjectBody*.test.tsx` expect
 * `object-body-json` on load and Overview -> kind section -> JSON (see tasks.md
 * "Red status - 34-1c").
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

const scrollIntoView = vi.fn();
beforeEach(() => {
  sectionMemory.clear();
  scrollIntoView.mockClear();
  window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
  api.resourceConfigmapData.mockReset().mockImplementation(async () => configMapData());
  api.resourceSecretKeys.mockReset().mockImplementation(async () => secretKeys());
  api.secretReveal.mockReset().mockImplementation(async () => textReveal());
});
afterEach(() => vi.restoreAllMocks());

const DOCS = {
  service: {
    target: "obj/v1/services@web",
    namespace: "shop",
    masked: false,
    doc: {
      apiVersion: "v1",
      kind: "Service",
      metadata: { name: "web", namespace: "shop", labels: { app: "web" } },
      spec: { type: "ClusterIP", clusterIP: "10.0.0.10", ports: [{ name: "http", port: 80, targetPort: 8080 }] },
    },
  },
  configmap: {
    target: "obj/v1/configmaps@app-config",
    namespace: "demo",
    masked: false,
    doc: {
      apiVersion: "v1",
      kind: "ConfigMap",
      metadata: { name: "app-config", namespace: "demo", labels: { app: "web" } },
      data: { LOG_LEVEL: "info", "app.properties": "server.port=8080" },
      binaryData: { "logo.png": "AAAA" },
    },
  },
  secret: {
    target: "obj/v1/secrets@db-creds",
    namespace: "demo",
    masked: true,
    doc: {
      apiVersion: "v1",
      kind: "Secret",
      type: "Opaque",
      metadata: { name: "db-creds", namespace: "demo", labels: { app: "web" } },
      data: { "api-token": "<masked>", "blob.bin": "<masked>", password: "<masked>" },
    },
  },
  deployment: {
    target: "obj/apps/v1/deployments@web",
    namespace: "checkout",
    masked: false,
    doc: {
      apiVersion: "apps/v1",
      kind: "Deployment",
      metadata: { name: "web", namespace: "checkout", labels: { app: "web" } },
      spec: { replicas: 2 },
    },
  },
} as const;
type Kind = keyof typeof DOCS;

// CS-46 integrity-ack: Events and Raw JSON are whole tabs now (Events / YAML), not collapsible
// sections. The kind section (Ports / Data) and Metadata stay collapsible sections of Overview.
const PRIMARY: Record<Kind, string | null> = { service: "ports", configmap: "data", secret: "data", deployment: null };

async function ready(kind: Kind) {
  const d = DOCS[kind];
  const activity: Activity = {
    id: `a-34c-s-${kind}`,
    kind: "inspector",
    clusterId: "prod-eu-west",
    namespace: d.namespace,
    target: d.target,
    zone: "right",
    pinned: false,
    sessionId: null,
  };
  const view: ObjectView = {
    json: JSON.stringify(d.doc),
    kind: d.doc.kind,
    apiVersion: d.doc.apiVersion,
    masked: d.masked,
    truncated: false,
  };
  const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };
  render(
    <ObjectInspector
      activity={activity}
      loadManifest={vi.fn<(c: string, t: ResourceRef) => Promise<ManifestView>>()}
      loadObject={vi.fn<(c: string, t: ResourceRef) => Promise<ObjectView>>(async () => view)}
      loadEvents={vi.fn<(c: string, t: ResourceRef) => Promise<ResourceEvents_Serialize>>(async () => noEvents)}
      onClose={() => undefined}
    />,
  );
  await screen.findByTestId("object-body-overview");
}

const toggle = (id: string) => screen.getByTestId(`section-${id}-toggle`);
const expanded = (id: string) => toggle(id).getAttribute("aria-expanded");
const body = (id: string) => document.getElementById(`inspector-section-${id}-body`);

const tab = (name: string) => screen.getByRole("tab", { name });
const part = (p: "overview" | "events" | "yaml") => document.querySelector<HTMLElement>(`[data-part="${p}"]`);

describe("ObjectInspector sections — defaults", () => {
  it.each(["service", "configmap", "secret", "deployment"] as const)(
    "%s: the kind section (if any) and Metadata are open in Overview; Events is its own tab",
    async (kind) => {
      await ready(kind);
      const primary = PRIMARY[kind];
      for (const id of primary === null ? ["metadata"] : [primary, "metadata"]) expect(expanded(id)).toBe("true");
      expect(body("metadata")).not.toBeNull();
      expect(within(screen.getByTestId("section-metadata")).getByTestId("object-body-overview")).toBeTruthy();
      expect(screen.queryByTestId("section-events")).toBeNull();
      fireEvent.click(tab("Events"));
      expect(part("events")?.hidden).toBe(false);
      expect(within(part("events")!).getByTestId("object-events-empty")).toBeTruthy();
    },
  );

  it("each kind has a YAML tab that owns the JSON body (no collapsible Raw JSON section)", async () => {
    await ready("service");
    expect(screen.queryByTestId("section-json")).toBeNull();
    fireEvent.click(tab("YAML"));
    expect(part("yaml")?.hidden).toBe(false);
    expect(within(part("yaml")!).getByTestId("object-body-json")).toBeTruthy();
  });
});

describe("ObjectInspector sections — headings", () => {
  it("each heading is one h3 whose button owns aria-expanded and aria-controls", async () => {
    await ready("configmap");
    expect(toggle("data").closest("h3")).not.toBeNull();
    expect(toggle("data").getAttribute("aria-controls")).toBe("inspector-section-data-body");
    expect(toggle("data").textContent).toMatch(/^Data/);
    expect(toggle("metadata").closest("h3")).not.toBeNull();
    expect(toggle("metadata").getAttribute("aria-controls")).toBe("inspector-section-metadata-body");
  });

  it("activating the Ports heading closes and reopens its body (closed = nothing rendered)", async () => {
    await ready("service");
    expect(screen.getByTestId("object-body-section-service")).toBeTruthy();
    fireEvent.click(toggle("ports"));
    expect(expanded("ports")).toBe("false");
    expect(body("ports")).toBeNull();
    expect(screen.queryByTestId("object-body-section-service")).toBeNull();
    fireEvent.click(toggle("ports"));
    expect(expanded("ports")).toBe("true");
    expect(await screen.findByTestId("object-body-section-service")).toBeTruthy();
  });

  it("closing Metadata removes its rows from the DOM", async () => {
    await ready("deployment");
    expect(screen.getByTestId("object-body-labels")).toBeTruthy();
    fireEvent.click(toggle("metadata"));
    expect(expanded("metadata")).toBe("false");
    expect(screen.queryByTestId("object-body-overview")).toBeNull();
  });

  it("the YAML tab shows the JSON body and hides the Overview part; Overview returns", async () => {
    await ready("deployment");
    expect(part("yaml")?.hidden).toBe(true);
    fireEvent.click(tab("YAML"));
    await waitFor(() => expect(part("yaml")?.hidden).toBe(false));
    expect(part("overview")?.hidden).toBe(true);
    expect(within(part("yaml")!).getByTestId("object-body-json")).toBeTruthy();
    fireEvent.click(tab("Overview"));
    expect(part("overview")?.hidden).toBe(false);
    expect(part("yaml")?.hidden).toBe(true);
  });

  it("the Data heading owns the ConfigMap data section", async () => {
    await ready("configmap");
    expect(await within(screen.getByTestId("section-data")).findByTestId("configmap-section")).toBeTruthy();
    fireEvent.click(toggle("data"));
    expect(expanded("data")).toBe("false");
    expect(screen.queryByTestId("configmap-section")).toBeNull();
  });

  it("the Ports heading owns the Service section", async () => {
    await ready("service");
    expect(within(screen.getByTestId("section-ports")).getByTestId("object-body-section-service")).toBeTruthy();
  });
});

describe("ObjectInspector sections — tab navigation (replaces the jump bar)", () => {
  it("there is no Sections jump bar; the tablist selects one part at a time", async () => {
    await ready("service");
    expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
    expect(tab("Overview").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(tab("Events"));
    expect(tab("Events").getAttribute("aria-selected")).toBe("true");
    expect(part("events")?.hidden).toBe(false);
    expect(part("overview")?.hidden).toBe(true);
  });

  it("a tab round trip never collapses or reopens a section", async () => {
    await ready("secret");
    fireEvent.click(toggle("metadata"));
    expect(expanded("metadata")).toBe("false");
    expect(expanded("data")).toBe("true");
    fireEvent.click(tab("Events"));
    fireEvent.click(tab("Overview"));
    expect(expanded("metadata")).toBe("false");
    expect(expanded("data")).toBe("true");
  });
});
