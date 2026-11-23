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

const PRIMARY: Record<Kind, string> = { service: "ports", configmap: "data", secret: "data", deployment: "events" };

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

describe("ObjectInspector sections — defaults", () => {
  it.each(["service", "configmap", "secret", "deployment"] as const)(
    "%s: the primary section, Events and Metadata are open",
    async (kind) => {
      await ready(kind);
      for (const id of [PRIMARY[kind], "events", "metadata"]) expect(expanded(id)).toBe("true");
      expect(body("metadata")).not.toBeNull();
      expect(within(screen.getByTestId("section-metadata")).getByTestId("object-body-overview")).toBeTruthy();
      expect(within(screen.getByTestId("section-events")).getByTestId("object-events-empty")).toBeTruthy();
    },
  );

  it("each kind has a Raw JSON section whose heading owns the JSON body", async () => {
    await ready("service");
    expect(screen.getByTestId("section-json")).toBeTruthy();
    expect(toggle("json").getAttribute("aria-controls")).toBe("inspector-section-json-body");
    expect(toggle("json").textContent).toMatch(/JSON/);
  });
});

describe("ObjectInspector sections — headings", () => {
  it("each heading is one h3 whose button owns aria-expanded and aria-controls", async () => {
    await ready("configmap");
    expect(toggle("events").closest("h3")).not.toBeNull();
    expect(toggle("events").getAttribute("aria-controls")).toBe("inspector-section-events-body");
    expect(toggle("events").textContent).toMatch(/^Events/);
  });

  it("activating the Events heading closes and reopens its body (closed = nothing rendered)", async () => {
    await ready("service");
    expect(screen.getByTestId("object-events-empty")).toBeTruthy();
    fireEvent.click(toggle("events"));
    expect(expanded("events")).toBe("false");
    expect(body("events")).toBeNull();
    expect(screen.queryByTestId("object-events-empty")).toBeNull();
    fireEvent.click(toggle("events"));
    expect(expanded("events")).toBe("true");
    expect(await screen.findByTestId("object-events-empty")).toBeTruthy();
  });

  it("closing Metadata removes its rows from the DOM", async () => {
    await ready("deployment");
    expect(screen.getByTestId("object-body-labels")).toBeTruthy();
    fireEvent.click(toggle("metadata"));
    expect(expanded("metadata")).toBe("false");
    expect(screen.queryByTestId("object-body-overview")).toBeNull();
  });

  it("the JSON heading toggles the JSON body (default state not pinned)", async () => {
    await ready("deployment");
    const start = expanded("json") === "true";
    expect(screen.queryByTestId("object-body-json") !== null).toBe(start);
    fireEvent.click(toggle("json"));
    expect(expanded("json")).toBe(start ? "false" : "true");
    await waitFor(() => expect(screen.queryByTestId("object-body-json") !== null).toBe(!start));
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

describe("ObjectInspector sections — jump bar", () => {
  const chip = (title: RegExp) =>
    within(screen.getByRole("navigation", { name: "Sections" })).getByRole("button", { name: title });

  it("a chip opens a closed section, scrolls to it, focuses its heading and marks the chip", async () => {
    await ready("service");
    fireEvent.click(toggle("metadata"));
    expect(expanded("metadata")).toBe("false");
    fireEvent.click(chip(/^Metadata/));
    expect(expanded("metadata")).toBe("true");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    await waitFor(() => expect(document.activeElement).toBe(toggle("metadata")));
    expect(chip(/^Metadata/).getAttribute("aria-current")).toBe("location");
  });

  it("a chip never collapses an already open section", async () => {
    await ready("secret");
    fireEvent.click(chip(/^Events/));
    expect(expanded("events")).toBe("true");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
  });
});
