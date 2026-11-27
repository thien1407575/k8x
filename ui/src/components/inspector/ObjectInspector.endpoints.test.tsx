/**
 * CS-34-5b [red] — Service Endpoints section in `ObjectInspector`
 * (design.md §34-5a/§34-5b, ui-ux §3.3 + §4 "Related-object links" + §2 empty copy,
 * spec "Service endpoints"). Planner-owned: READ-ONLY for implementers.
 *
 * The backend command is reached through `lib/api` `resourceServiceEndpoints(clusterId,
 * namespace, service): Promise<ServiceEndpoints_Serialize>` (wrapper added by 34-5b;
 * mocked here like the config loaders in the 34-1c reds, so the wrapper itself is not
 * imported). No new prop is needed: the section is ON by default; `serviceEndpoints`
 * (stub from 34-3) switches it off.
 *
 * Pinned DOM: section id `endpoints` (title "Endpoints", jump chip, `section-endpoints`),
 * placed between Ports and Events (ui-ux §3.3/§5); default OPEN (wireframe `[v] Endpoints`);
 * fetched ONLY while open (first open, header Refresh while open) — never for other kinds
 * or when the setting is off. Rows, in the order received (the backend sorts): testid
 * `service-endpoint-row`, address (mono), `service-endpoint-status` "Ready" | "Not ready",
 * pod name (a button named "Open Pod <name>" calling the existing
 * `onShowResource({ gvr: "v1/pods", namespace: <service ns>, select: <pod> })` when that prop
 * is given, else plain text), node text; "—" for a null pod/node. States: `service-endpoints-loading`
 * (aria-busy), `service-endpoints-empty` ("No endpoints. Check that the selector matches
 * running pods."), `service-endpoints-forbidden` ("No permission", NEVER the empty copy),
 * `service-endpoints-error` (role=alert) + `service-endpoints-retry`. Cluster strings are
 * text nodes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ObjectInspector, { type ObjectInspectorProps } from "./ObjectInspector";
import type { Activity } from "../../lib/shell/activity";
import type {
  EndpointRow_Serialize,
  ManifestView,
  ObjectView,
  ResourceEvents_Serialize,
  ResourceRef,
  ServiceEndpoints_Serialize,
} from "../../lib/bindings";
import { sectionMemory } from "../../lib/inspect/sectionState";
import { configMapData, secretKeys, textReveal } from "../../lib/configData/configData.fixtures";

type LoadEndpoints = (clusterId: string, namespace: string, service: string) => Promise<ServiceEndpoints_Serialize>;

const api = vi.hoisted(() => ({
  resourceConfigmapData: vi.fn(),
  resourceSecretKeys: vi.fn(),
  secretReveal: vi.fn(),
  resourceServiceEndpoints: vi.fn<LoadEndpoints>(),
}));
vi.mock("../../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/api")>()),
  ...api,
}));

const ROWS: EndpointRow_Serialize[] = [
  { address: "10.0.2.14", ready: true, pod: "web-7d9f-abcde", node: "ip-10-0-1-5" },
  { address: "10.0.2.15", ready: true, pod: "web-7d9f-fghij", node: "ip-10-0-1-6" },
  { address: "10.0.2.16", ready: false, pod: "web-7d9f-klmno", node: "ip-10-0-1-5" },
];
const listed = (endpoints: EndpointRow_Serialize[], truncated = false): ServiceEndpoints_Serialize => ({
  type: "listed",
  endpoints,
  truncated,
});

beforeEach(() => {
  sectionMemory.clear();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  api.resourceConfigmapData.mockReset().mockImplementation(async () => configMapData());
  api.resourceSecretKeys.mockReset().mockImplementation(async () => secretKeys());
  api.secretReveal.mockReset().mockImplementation(async () => textReveal());
  api.resourceServiceEndpoints.mockReset().mockImplementation(async () => listed(ROWS));
});
afterEach(() => {
  sectionMemory.clear();
  vi.restoreAllMocks();
});

const CASES = {
  service: {
    target: "obj/v1/services@web",
    namespace: "shop",
    masked: false,
    doc: {
      apiVersion: "v1",
      kind: "Service",
      metadata: { name: "web", namespace: "shop" },
      spec: { type: "ClusterIP", clusterIP: "10.0.0.10", ports: [{ name: "http", port: 80, targetPort: 8080 }] },
    },
  },
  configmap: {
    target: "obj/v1/configmaps@app-config",
    namespace: "demo",
    masked: false,
    doc: { apiVersion: "v1", kind: "ConfigMap", metadata: { name: "app-config", namespace: "demo" }, data: { LOG_LEVEL: "info" } },
  },
  secret: {
    target: "obj/v1/secrets@db-creds",
    namespace: "demo",
    masked: true,
    doc: { apiVersion: "v1", kind: "Secret", type: "Opaque", metadata: { name: "db-creds", namespace: "demo" }, data: { password: "<masked>" } },
  },
  deployment: {
    target: "obj/apps/v1/deployments@web",
    namespace: "checkout",
    masked: false,
    doc: { apiVersion: "apps/v1", kind: "Deployment", metadata: { name: "web", namespace: "checkout" }, spec: { replicas: 2 } },
  },
} as const;
type Kind = keyof typeof CASES;

async function ready(kind: Kind = "service", over: Partial<ObjectInspectorProps> = {}) {
  const c = CASES[kind];
  const view: ObjectView = {
    json: JSON.stringify(c.doc),
    kind: c.doc.kind,
    apiVersion: c.doc.apiVersion,
    masked: c.masked,
    truncated: false,
  };
  const activity: Activity = {
    id: `a-34-5b-${kind}`,
    kind: "inspector",
    clusterId: "prod-eu-west",
    namespace: c.namespace,
    target: c.target,
    zone: "right",
    pinned: false,
    sessionId: null,
  };
  const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };
  const utils = render(
    <ObjectInspector
      activity={activity}
      loadManifest={vi.fn<(cl: string, t: ResourceRef) => Promise<ManifestView>>()}
      loadObject={vi.fn<(cl: string, t: ResourceRef) => Promise<ObjectView>>(async () => view)}
      loadEvents={vi.fn<(cl: string, t: ResourceRef) => Promise<ResourceEvents_Serialize>>(async () => noEvents)}
      onClose={vi.fn()}
      {...over}
    />,
  );
  await screen.findByTestId("object-body-overview");
  return utils;
}

const rows = () => screen.findAllByTestId("service-endpoint-row");
const toggle = () => screen.getByTestId("section-endpoints-toggle");
const sectionIds = () =>
  [...document.querySelectorAll<HTMLElement>('[data-testid^="section-"]')]
    .map((e) => e.getAttribute("data-testid") ?? "")
    .filter((t) => /^section-[a-z]+$/.test(t))
    .map((t) => t.slice("section-".length));

describe("Service Endpoints — rows", () => {
  it("is open by default and fetches once for the service of this window's cluster", async () => {
    await ready();
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(toggle().textContent).toMatch(/^Endpoints/);
    await rows();
    expect(api.resourceServiceEndpoints).toHaveBeenCalledTimes(1);
    expect(api.resourceServiceEndpoints).toHaveBeenCalledWith("prod-eu-west", "shop", "web");
  });

  it("lists IP, readiness, pod and node, in the order received", async () => {
    await ready();
    const list = await rows();
    expect(list).toHaveLength(3);
    expect(list.map((r) => within(r).getByTestId("service-endpoint-status").textContent)).toEqual(["Ready", "Ready", "Not ready"]);
    expect(list[0].textContent).toContain("10.0.2.14");
    expect(list[0].textContent).toContain("web-7d9f-abcde");
    expect(list[0].textContent).toContain("ip-10-0-1-5");
    expect(list[2].textContent).toContain("10.0.2.16");
    expect(list[2].textContent).toContain("web-7d9f-klmno");
    // not-ready rows are not moved (OQ-34-I3)
    expect(list.map((r) => (r.textContent ?? "").match(/10\.0\.2\.\d+/)?.[0])).toEqual(["10.0.2.14", "10.0.2.15", "10.0.2.16"]);
  });

  it("the pod name opens the Pod inspector through onShowResource", async () => {
    const onShowResource = vi.fn();
    await ready("service", { onShowResource });
    const [first] = await rows();
    fireEvent.click(within(first).getByRole("button", { name: "Open Pod web-7d9f-abcde" }));
    expect(onShowResource).toHaveBeenCalledTimes(1);
    expect(onShowResource).toHaveBeenCalledWith({ gvr: "v1/pods", namespace: "shop", select: "web-7d9f-abcde" });
  });

  it("without onShowResource the pod name is plain text", async () => {
    await ready();
    const [first] = await rows();
    expect(first.textContent).toContain("web-7d9f-abcde");
    expect(within(first).queryByRole("button")).toBeNull();
  });

  it("a row without pod or node shows an em dash and no link", async () => {
    api.resourceServiceEndpoints.mockImplementation(async () => listed([{ address: "10.0.2.20", ready: true, pod: null, node: null }]));
    await ready("service", { onShowResource: vi.fn() });
    const [row] = await rows();
    expect(row.textContent).toContain("10.0.2.20");
    expect((row.textContent ?? "").match(/—/g)).toHaveLength(2);
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("renders cluster strings as text, never HTML", async () => {
    api.resourceServiceEndpoints.mockImplementation(async () =>
      listed([{ address: "10.0.0.1", ready: true, pod: "<b>pod</b>", node: "<i>node</i>" }]),
    );
    const { container } = await ready();
    const [row] = await rows();
    expect(row.textContent).toContain("<b>pod</b>");
    expect(row.textContent).toContain("<i>node</i>");
    expect(container.querySelector('[data-testid="service-endpoint-row"] b')).toBeNull();
    expect(container.querySelector('[data-testid="service-endpoint-row"] i')).toBeNull();
  });

  it("shows a loading state while the list is pending", async () => {
    api.resourceServiceEndpoints.mockImplementation(() => new Promise(() => undefined));
    await ready();
    expect((await screen.findByTestId("service-endpoints-loading")).getAttribute("aria-busy")).toBe("true");
  });
});

describe("Service Endpoints — empty, forbidden, error", () => {
  it("empty list: the exact empty copy", async () => {
    api.resourceServiceEndpoints.mockImplementation(async () => listed([]));
    await ready();
    expect((await screen.findByTestId("service-endpoints-empty")).textContent).toBe(
      "No endpoints. Check that the selector matches running pods.",
    );
    expect(screen.queryAllByTestId("service-endpoint-row")).toHaveLength(0);
  });

  it("a refused list says No permission and is never shown as No endpoints", async () => {
    api.resourceServiceEndpoints.mockImplementation(async () => ({ type: "forbidden" }));
    await ready();
    expect((await screen.findByTestId("service-endpoints-forbidden")).textContent).toMatch(/No permission/);
    expect(screen.queryByTestId("service-endpoints-empty")).toBeNull();
    expect(screen.queryByText(/No endpoints/)).toBeNull();
  });

  it("a failed request is an alert inside the section with Retry; other sections stay", async () => {
    api.resourceServiceEndpoints
      .mockRejectedValueOnce({ kind: "k8s", code: 500, reason: "InternalError", hint: "try later" })
      .mockImplementation(async () => listed(ROWS));
    await ready();
    const alert = await within(screen.getByTestId("section-endpoints")).findByRole("alert");
    expect(alert).toBeTruthy();
    expect(screen.queryByTestId("service-endpoints-empty")).toBeNull();
    expect(screen.getByTestId("object-body-overview")).toBeTruthy();
    fireEvent.click(screen.getByTestId("service-endpoints-retry"));
    expect(await rows()).toHaveLength(3);
    expect(api.resourceServiceEndpoints).toHaveBeenCalledTimes(2);
  });
});

describe("Service Endpoints — placement, fetch only when open", () => {
  // CS-46 integrity-ack: Events / Raw JSON are tabs now; Endpoints stays an Overview section after Ports.
  it("sits right after Ports in the Overview sections; the tablist replaces the jump bar", async () => {
    await ready();
    await waitFor(() => expect(sectionIds()).toEqual(["ports", "endpoints", "metadata"]));
    expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
    const tabTitles = within(screen.getByRole("tablist", { name: "Inspector views" }))
      .getAllByRole("tab")
      .map((t) => (t.textContent ?? "").trim());
    expect(tabTitles).toEqual(["Overview", "YAML", "Events", "Related"]);
  });

  it("a collapsed Endpoints section makes no request until it is opened, and closing removes the rows", async () => {
    sectionMemory.set("services", "endpoints", false);
    await ready();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(api.resourceServiceEndpoints).not.toHaveBeenCalled();
    fireEvent.click(toggle());
    expect(await rows()).toHaveLength(3);
    expect(api.resourceServiceEndpoints).toHaveBeenCalledTimes(1);
    fireEvent.click(toggle());
    expect(screen.queryAllByTestId("service-endpoint-row")).toHaveLength(0);
  });

  it("header Refresh reloads the endpoints while the section is open", async () => {
    await ready();
    await rows();
    fireEvent.click(screen.getByTestId("object-inspector-refresh"));
    await waitFor(() => expect(api.resourceServiceEndpoints).toHaveBeenCalledTimes(2));
  });

  it("header Refresh does not fetch while the section is collapsed", async () => {
    sectionMemory.set("services", "endpoints", false);
    await ready();
    fireEvent.click(screen.getByTestId("object-inspector-refresh"));
    await waitFor(() => expect(screen.getByTestId("object-inspector-refresh")).toBeTruthy());
    expect(api.resourceServiceEndpoints).not.toHaveBeenCalled();
  });
});

describe("Service Endpoints — setting off and other kinds", () => {
  it("serviceEndpoints=false: no section, no chip, no request even after Refresh", async () => {
    await ready("service", { serviceEndpoints: false });
    expect(screen.queryByTestId("section-endpoints")).toBeNull();
    const tabs = within(screen.getByRole("tablist", { name: "Inspector views" })).getAllByRole("tab");
    expect(tabs.some((b) => /^Endpoints/.test(b.textContent ?? ""))).toBe(false);
    fireEvent.click(screen.getByTestId("object-inspector-refresh"));
    await waitFor(() => expect(screen.getByTestId("object-inspector-refresh")).toBeTruthy());
    expect(api.resourceServiceEndpoints).not.toHaveBeenCalled();
  });

  it.each(["configmap", "secret", "deployment"] as const)("%s: no Endpoints section and no request", async (kind) => {
    await ready(kind);
    expect(screen.queryByTestId("section-endpoints")).toBeNull();
    expect(api.resourceServiceEndpoints).not.toHaveBeenCalled();
  });
});
