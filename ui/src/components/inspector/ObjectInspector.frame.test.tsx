/**
 * CS-34-1c [red] — `ObjectInspector` (Service, ConfigMap, Secret and other
 * kinds) on the shared frame: header, summary strip, jump bar, single Refresh,
 * Copy name, states (design.md §34-1b/1c "Frozen interfaces", ui-ux §2/§5,
 * spec "One inspector frame").
 *
 * Frame part ids come from `InspectorFrame` with `idPrefix="object-inspector"`:
 * `object-inspector-header|summary|jump|body|skeleton|refresh|copy-name|close`.
 * Section ids pinned here by the planner (design.md leaves them open):
 * Service `ports`/`events`/`metadata`/`json`; ConfigMap + Secret
 * `data`/`events`/`metadata`/`json`; every other kind `events`/`metadata`/`json`
 * -> `section-<id>` / `section-<id>-toggle`.
 *
 * Deliberately NOT pinned (frozen tests win): the default state of the `json`
 * section and the order of sections (`ObjectInspector.body.test.tsx`,
 * `ObjectBody.test.tsx`, `ObjectBody.sections.test.tsx` pin JSON on load and
 * Overview -> kind section -> JSON); where `actions` (Delete) renders
 * (`ObjectInspector.test.tsx` pins the "Object actions" toolbar).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ObjectInspector, { type ObjectInspectorProps } from "./ObjectInspector";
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
const copyText = vi.hoisted(() => vi.fn<(t: string) => Promise<void>>(async () => undefined));
vi.mock("../../lib/clipboard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/clipboard")>()),
  copyText,
}));

const scrollIntoView = vi.fn();
beforeEach(() => {
  sectionMemory.clear();
  scrollIntoView.mockClear();
  copyText.mockClear();
  window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
  api.resourceConfigmapData.mockReset().mockImplementation(async () => configMapData());
  api.resourceSecretKeys.mockReset().mockImplementation(async () => secretKeys());
  api.secretReveal.mockReset().mockImplementation(async () => textReveal());
});
afterEach(() => vi.restoreAllMocks());

const SERVICE = {
  apiVersion: "v1",
  kind: "Service",
  metadata: { name: "web", namespace: "shop" },
  spec: {
    type: "ClusterIP",
    clusterIP: "10.0.0.10",
    selector: { app: "web" },
    ports: [
      { name: "http", port: 80, targetPort: 8080 },
      { name: "metrics", port: 9100, protocol: "TCP", targetPort: "metrics" },
      { name: "dns", port: 53, protocol: "UDP", targetPort: 53 },
    ],
  },
};
const CONFIGMAP = {
  apiVersion: "v1",
  kind: "ConfigMap",
  metadata: { name: "app-config", namespace: "demo" },
  data: { LOG_LEVEL: "info", "app.properties": "server.port=8080" },
  binaryData: { "logo.png": "AAAA" },
};
const SECRET = {
  apiVersion: "v1",
  kind: "Secret",
  type: "Opaque",
  metadata: { name: "db-creds", namespace: "demo" },
  data: { "api-token": "<masked>", "blob.bin": "<masked>", password: "<masked>" },
};
const DEPLOYMENT = {
  apiVersion: "apps/v1",
  kind: "Deployment",
  metadata: { name: "web", namespace: "checkout" },
  spec: { replicas: 2 },
};

const CASES = {
  service: { target: "obj/v1/services@web", namespace: "shop", name: "web", doc: SERVICE, masked: false },
  configmap: { target: "obj/v1/configmaps@app-config", namespace: "demo", name: "app-config", doc: CONFIGMAP, masked: false },
  secret: { target: "obj/v1/secrets@db-creds", namespace: "demo", name: "db-creds", doc: SECRET, masked: true },
  deployment: { target: "obj/apps/v1/deployments@web", namespace: "checkout", name: "web", doc: DEPLOYMENT, masked: false },
} as const;
type Kind = keyof typeof CASES;

const viewOf = (d: Record<string, unknown>, masked: boolean): ObjectView => ({
  json: JSON.stringify(d),
  kind: String(d.kind),
  apiVersion: String(d.apiVersion),
  masked,
  truncated: false,
});
const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };

const activityOf = (kind: Kind): Activity => ({
  id: `a-34c-${kind}`,
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: CASES[kind].namespace,
  target: CASES[kind].target,
  zone: "right",
  pinned: false,
  sessionId: null,
});

type LoadObject = (clusterId: string, target: ResourceRef) => Promise<ObjectView>;

function setup(kind: Kind, over: Partial<ObjectInspectorProps> = {}) {
  const c = CASES[kind];
  const loadObject = vi.fn<LoadObject>(async () => viewOf(c.doc, c.masked));
  const loadEvents = vi.fn<(clusterId: string, target: ResourceRef) => Promise<ResourceEvents_Serialize>>(async () => noEvents);
  const onClose = vi.fn();
  const utils = render(
    <ObjectInspector
      activity={activityOf(kind)}
      loadManifest={vi.fn<(clusterId: string, target: ResourceRef) => Promise<ManifestView>>()}
      loadObject={loadObject}
      loadEvents={loadEvents}
      onClose={onClose}
      {...over}
    />,
  );
  return { ...utils, loadObject: over.loadObject ?? loadObject, loadEvents, onClose };
}

async function ready(kind: Kind, over: Partial<ObjectInspectorProps> = {}) {
  const s = setup(kind, over);
  await screen.findByTestId("object-body-overview");
  return s;
}

describe("ObjectInspector on the frame — header", () => {
  it.each(["service", "configmap", "secret", "deployment"] as const)(
    "%s: header exists from the first frame, name from the target",
    (kind) => {
      setup(kind, { loadObject: () => new Promise(() => undefined) });
      const header = screen.getByTestId("object-inspector-header");
      expect(within(header).getByRole("heading", { level: 2 }).textContent).toBe(CASES[kind].name);
    },
  );

  it("keeps the header and Close after the object load resolves", async () => {
    await ready("service");
    expect(within(screen.getByTestId("object-inspector-header")).getByRole("heading", { level: 2 }).textContent).toBe("web");
    expect(screen.getByTestId("object-inspector-close")).toBeTruthy();
  });

  it("Service header row 2 has the namespace chip and the type chip", async () => {
    await ready("service");
    const header = screen.getByTestId("object-inspector-header");
    expect(header.textContent).toContain("shop");
    expect(header.textContent).toContain("ClusterIP");
  });

  it("Secret header row 2 has the namespace chip and the Secret type", async () => {
    await ready("secret");
    const header = screen.getByTestId("object-inspector-header");
    expect(header.textContent).toContain("demo");
    expect(header.textContent).toContain("Opaque");
  });

  it("ConfigMap header row 2 has the namespace chip", async () => {
    await ready("configmap");
    expect(screen.getByTestId("object-inspector-header").textContent).toContain("demo");
  });

  it("Copy name in the header copies the target name", async () => {
    await ready("secret");
    fireEvent.click(within(screen.getByTestId("object-inspector-header")).getByTestId("object-inspector-copy-name"));
    await waitFor(() => expect(copyText).toHaveBeenCalledWith("db-creds"));
  });

  it("Close X and Esc still call onClose", async () => {
    const { onClose } = await ready("configmap");
    fireEvent.click(screen.getByTestId("object-inspector-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByTestId("object-inspector-refresh"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("ObjectInspector on the frame — single header Refresh", () => {
  it("ConfigMap: exactly one Refresh; the section-level Refresh is gone", async () => {
    await ready("configmap");
    await screen.findByTestId("configmap-section");
    expect(screen.getAllByTestId("object-inspector-refresh")).toHaveLength(1);
    expect(screen.queryByTestId("configmap-refresh")).toBeNull();
  });

  it("Secret: no section Refresh either", async () => {
    await ready("secret");
    await screen.findByTestId("secret-section");
    expect(screen.getAllByTestId("object-inspector-refresh")).toHaveLength(1);
    expect(screen.queryByTestId("secret-refresh")).toBeNull();
  });

  it("header Refresh reloads the object, its events and the Secret keys", async () => {
    const { loadObject, loadEvents } = await ready("secret");
    await screen.findByTestId("secret-row-password");
    expect(loadObject).toHaveBeenCalledTimes(1);
    expect(loadEvents).toHaveBeenCalledTimes(1);
    expect(api.resourceSecretKeys).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("object-inspector-refresh"));
    await waitFor(() => expect(loadObject).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(loadEvents).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(api.resourceSecretKeys).toHaveBeenCalledTimes(2));
  });

  it("header Refresh reloads the ConfigMap data", async () => {
    await ready("configmap");
    await screen.findByTestId("configmap-section");
    expect(api.resourceConfigmapData).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("object-inspector-refresh"));
    await waitFor(() => expect(api.resourceConfigmapData).toHaveBeenCalledTimes(2));
  });
});

describe("ObjectInspector on the frame — summary strip", () => {
  it("Service: Cluster IP and Ports under the header", async () => {
    await ready("service");
    const strip = screen.getByTestId("object-inspector-summary");
    expect(strip.textContent).toMatch(/Cluster IP/);
    expect(strip.textContent).toContain("10.0.0.10");
    expect(strip.textContent).toMatch(/Ports/);
    expect(
      screen.getByTestId("object-inspector-header").compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("ConfigMap: Keys and Binary counts", async () => {
    await ready("configmap");
    const strip = screen.getByTestId("object-inspector-summary");
    await waitFor(() => expect(strip.textContent).toMatch(/Keys\s*3/));
    expect(strip.textContent).toMatch(/Binary\s*1/);
  });

  it("Secret: Keys count only (no value, no key name in the strip)", async () => {
    await ready("secret");
    const strip = screen.getByTestId("object-inspector-summary");
    await waitFor(() => expect(strip.textContent).toMatch(/Keys\s*3/));
    expect(strip.textContent).not.toContain("password");
  });
});

// CS-46 integrity-ack: the "Sections" jump bar is replaced by the ONE frame tablist
// (Overview | YAML | Events | Related); the kind sections live in the Overview tab.
describe("ObjectInspector on the frame — tablist", () => {
  const sections: Record<Kind, string[]> = {
    service: ["ports", "metadata"],
    configmap: ["data", "metadata"],
    secret: ["data", "metadata"],
    deployment: ["metadata"],
  };
  it.each(["service", "configmap", "secret", "deployment"] as const)(
    "%s: one tablist with the model tabs, no Sections jump nav, kind sections in Overview",
    async (kind) => {
      await ready(kind);
      const tablist = screen.getByRole("tablist", { name: "Inspector views" });
      for (const title of ["Overview", "YAML", "Events", "Related"]) {
        expect(within(tablist).getByRole("tab", { name: title })).toBeTruthy();
      }
      expect(within(tablist).getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
      expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
      expect(screen.queryByTestId("object-inspector-jump")).toBeNull();
      for (const id of sections[kind]) expect(await screen.findByTestId(`section-${id}`)).toBeTruthy();
    },
  );
});

describe("ObjectInspector on the frame — states", () => {
  it("a failed load keeps the frame header and offers Retry that reloads only the object", async () => {
    const loadObject = vi
      .fn<LoadObject>()
      .mockRejectedValueOnce({ kind: "k8s", code: 500, reason: "InternalError", hint: "try later" })
      .mockResolvedValue(viewOf(SERVICE, false));
    const { loadEvents } = setup("service", { loadObject });
    expect(await screen.findByTestId("object-body-error")).toBeTruthy();
    expect(screen.getByTestId("object-inspector-header")).toBeTruthy();
    fireEvent.click(screen.getByTestId("object-body-retry"));
    expect(await screen.findByTestId("object-body-overview")).toBeTruthy();
    expect(loadObject).toHaveBeenCalledTimes(2);
    expect(loadEvents).toHaveBeenCalledTimes(1);
  });

  it("an invalid target still shows the alert with zero loads", () => {
    const { loadObject, loadEvents } = setup("service", {
      activity: { ...activityOf("service"), target: "obj/not-a-gvr@x" },
    });
    expect(screen.getByTestId("object-inspector-invalid")).toBeTruthy();
    expect(loadObject).not.toHaveBeenCalled();
    expect(loadEvents).not.toHaveBeenCalled();
  });
});
