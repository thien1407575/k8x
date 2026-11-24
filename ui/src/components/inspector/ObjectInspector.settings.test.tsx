/**
 * CS-34-3 [red] — `ObjectInspector` wiring of the Inspector settings + the
 * ui-ux section order deferred from 34-1c (tasks.md "Opus rulings 34-1c" R-1c-2;
 * ui-ux §2 "Section order rule", §3.3-3.5, §5). Planner-owned: READ-ONLY for implementers.
 *
 * Additive props (type-only stubs exist on `ObjectInspectorProps`): `rememberSections`
 * (default true), `sectionShortcuts` (default false), `keepDeletedSnapshot` (default true;
 * a Secret snapshot is NEVER kept), `serviceEndpoints` (default true — set to `false`
 * on every Service here so this file does not depend on 34-5b; the flag itself is pinned
 * in `ObjectInspector.endpoints.test.tsx`).
 *
 * Pinned order (jump chips AND DOM order of `section-<id>`): Service ports, events,
 * metadata, json; ConfigMap/Secret data, events, metadata, json; other kinds events,
 * metadata, json. (Raw JSON default is NOT pinned here — see
 * `ObjectInspector.rawJsonDefault.test.tsx`.) Remembered state is keyed by the resource
 * segment (`services|configmaps|secrets|deployments`) + section id.
 * Section shortcuts: jump chip n has `aria-keyshortcuts="Alt+n"` when on; Alt+Digit(n)
 * (`e.code`) inside the panel opens/scrolls/focuses the nth section; off: nothing.
 * keepDeletedSnapshot=false (and any Secret): banner + the text "Last snapshot not kept";
 * no snapshot content; a Secret leaves no key name or value anywhere in the panel
 * (spec "Secret deleted while revealed").
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ObjectInspector, { type ObjectInspectorProps } from "./ObjectInspector";
import type { Activity } from "../../lib/shell/activity";
import type { IpcError } from "../../lib/api";
import type { ManifestView, ObjectView, ResourceEvents_Serialize, ResourceRef } from "../../lib/bindings";
import { sectionMemory } from "../../lib/inspect/sectionState";
import { MARKER, configMapData, secretKeys, textReveal } from "../../lib/configData/configData.fixtures";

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
afterEach(() => {
  sectionMemory.clear();
  vi.restoreAllMocks();
});

const CASES = {
  service: {
    target: "obj/v1/services@web",
    namespace: "shop",
    resource: "services",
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
    resource: "configmaps",
    masked: false,
    doc: { apiVersion: "v1", kind: "ConfigMap", metadata: { name: "app-config", namespace: "demo" }, data: { LOG_LEVEL: "info" } },
  },
  secret: {
    target: "obj/v1/secrets@db-creds",
    namespace: "demo",
    resource: "secrets",
    masked: true,
    doc: {
      apiVersion: "v1",
      kind: "Secret",
      type: "Opaque",
      metadata: { name: "db-creds", namespace: "demo" },
      data: { "api-token": "<masked>", "blob.bin": "<masked>", password: "<masked>" },
    },
  },
  deployment: {
    target: "obj/apps/v1/deployments@web",
    namespace: "checkout",
    resource: "deployments",
    masked: false,
    doc: { apiVersion: "apps/v1", kind: "Deployment", metadata: { name: "web", namespace: "checkout" }, spec: { replicas: 2 } },
  },
} as const;
type Kind = keyof typeof CASES;

type LoadObject = (clusterId: string, target: ResourceRef) => Promise<ObjectView>;
const viewOf = (kind: Kind): ObjectView => ({
  json: JSON.stringify(CASES[kind].doc),
  kind: CASES[kind].doc.kind,
  apiVersion: CASES[kind].doc.apiVersion,
  masked: CASES[kind].masked,
  truncated: false,
});

function setup(kind: Kind, over: Partial<ObjectInspectorProps> = {}) {
  const c = CASES[kind];
  const activity: Activity = {
    id: `a-34-3-${kind}`,
    kind: "inspector",
    clusterId: "prod-eu-west",
    namespace: c.namespace,
    target: c.target,
    zone: "right",
    pinned: false,
    sessionId: null,
  };
  const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };
  return render(
    <ObjectInspector
      activity={activity}
      loadManifest={vi.fn<(cl: string, t: ResourceRef) => Promise<ManifestView>>()}
      loadObject={vi.fn<LoadObject>(async () => viewOf(kind))}
      loadEvents={vi.fn<(cl: string, t: ResourceRef) => Promise<ResourceEvents_Serialize>>(async () => noEvents)}
      serviceEndpoints={false}
      onClose={vi.fn()}
      {...over}
    />,
  );
}

async function ready(kind: Kind, over: Partial<ObjectInspectorProps> = {}) {
  const utils = setup(kind, over);
  await screen.findByTestId("object-body-overview");
  return utils;
}

const toggle = (id: string) => screen.getByTestId(`section-${id}-toggle`);
const expanded = (id: string) => toggle(id).getAttribute("aria-expanded");
const sectionIds = () =>
  [...document.querySelectorAll<HTMLElement>('[data-testid^="section-"]')]
    .map((e) => e.getAttribute("data-testid") ?? "")
    .filter((t) => /^section-[a-z]+$/.test(t))
    .map((t) => t.slice("section-".length));
const chipTitles = () =>
  within(screen.getByRole("navigation", { name: "Sections" }))
    .getAllByRole("button")
    .map((b) => (b.textContent ?? "").replace(/\d+$/, "").trim());

describe("ObjectInspector — ui-ux section order (deferred from 34-1c)", () => {
  const ORDER: Record<Kind, { ids: string[]; chips: string[] }> = {
    service: { ids: ["ports", "events", "metadata", "json"], chips: ["Ports", "Events", "Metadata", "Raw JSON"] },
    configmap: { ids: ["data", "events", "metadata", "json"], chips: ["Data", "Events", "Metadata", "Raw JSON"] },
    secret: { ids: ["data", "events", "metadata", "json"], chips: ["Data", "Events", "Metadata", "Raw JSON"] },
    deployment: { ids: ["events", "metadata", "json"], chips: ["Events", "Metadata", "Raw JSON"] },
  };
  it.each(["service", "configmap", "secret", "deployment"] as const)("%s: sections and jump chips follow the order", async (kind) => {
    await ready(kind);
    await waitFor(() => expect(sectionIds()).toEqual(ORDER[kind].ids));
    expect(chipTitles()).toEqual(ORDER[kind].chips);
  });
});

describe("ObjectInspector — remember collapsed sections", () => {
  it("default: a remembered collapse is applied (kind = resource segment)", async () => {
    sectionMemory.set("deployments", "events", false);
    await ready("deployment");
    expect(expanded("events")).toBe("false");
  });

  it("rememberSections=false: the memory is ignored and not written", async () => {
    sectionMemory.set("deployments", "events", false);
    await ready("deployment", { rememberSections: false });
    expect(expanded("events")).toBe("true");
    fireEvent.click(toggle("metadata"));
    expect(expanded("metadata")).toBe("false");
    expect(sectionMemory.get("deployments", "metadata")).toBeUndefined();
    expect(sectionMemory.get("deployments", "events")).toBe(false);
  });

  it("rememberSections=true: a toggle is written under kind + section id only", async () => {
    await ready("configmap", { rememberSections: true });
    fireEvent.click(toggle("events"));
    expect(sectionMemory.get("configmaps", "events")).toBe(false);
  });
});

describe("ObjectInspector — section shortcuts (Alt+1..9)", () => {
  const altDigit = (n: number) =>
    fireEvent.keyDown(screen.getByTestId("object-inspector-header"), { altKey: true, code: `Digit${n}`, key: String(n) });
  const chips = () => within(screen.getByRole("navigation", { name: "Sections" })).getAllByRole("button");

  it("off by default: no aria-keyshortcuts and Alt+2 does nothing", async () => {
    sectionMemory.set("deployments", "metadata", false);
    setup("deployment");
    await screen.findByTestId("section-metadata-toggle"); // overview lives inside collapsed Metadata (R-3-2)
    expect(chips().every((c) => !c.hasAttribute("aria-keyshortcuts"))).toBe(true);
    altDigit(2);
    expect(expanded("metadata")).toBe("false");
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("on: chips carry Alt+n and Alt+2 opens, scrolls to and focuses the 2nd section (Metadata)", async () => {
    sectionMemory.set("deployments", "metadata", false);
    setup("deployment", { sectionShortcuts: true });
    await screen.findByTestId("section-metadata-toggle"); // overview lives inside collapsed Metadata (R-3-2)
    chips().forEach((c, i) => expect(c.getAttribute("aria-keyshortcuts")).toBe(`Alt+${i + 1}`));
    altDigit(2);
    expect(expanded("metadata")).toBe("true");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    await waitFor(() => expect(document.activeElement).toBe(toggle("metadata")));
  });

  it("on: Alt+9 beyond the last section does nothing", async () => {
    await ready("deployment", { sectionShortcuts: true });
    const states = () => [...document.querySelectorAll("[aria-expanded]")].map((e) => e.getAttribute("aria-expanded"));
    const before = states();
    altDigit(9);
    expect(states()).toEqual(before);
  });
});

describe("ObjectInspector — keep deleted snapshot (inspector.keepDeletedSnapshot)", () => {
  const NOT_FOUND: IpcError = { kind: "k8s", code: 404, reason: "NotFound", hint: "the object no longer exists" };
  const goneAfterFirst = (kind: Kind) =>
    vi.fn<LoadObject>().mockResolvedValueOnce(viewOf(kind)).mockRejectedValue(NOT_FOUND);

  async function deleteWhileOpen(kind: Kind, over: Partial<ObjectInspectorProps> = {}) {
    const utils = await ready(kind, { loadObject: goneAfterFirst(kind), ...over });
    fireEvent.click(screen.getByTestId("object-inspector-refresh"));
    await screen.findByTestId("object-inspector-deleted");
    return utils;
  }

  it("default (true): the Service snapshot stays", async () => {
    await deleteWhileOpen("service");
    expect(within(screen.getByTestId("object-inspector-body")).getByTestId("object-body-overview")).toBeTruthy();
    expect(screen.queryByText("Last snapshot not kept")).toBeNull();
  });

  it("false: banner and 'Last snapshot not kept', no snapshot content", async () => {
    await deleteWhileOpen("service", { keepDeletedSnapshot: false });
    expect(screen.getByTestId("object-inspector-deleted").getAttribute("role")).toBe("status");
    expect(screen.getByText("Last snapshot not kept")).toBeTruthy();
    expect(screen.queryByTestId("object-body-overview")).toBeNull();
    expect(screen.queryByTestId("object-body-json")).toBeNull();
    expect(screen.queryByTestId("object-body-section-service")).toBeNull();
    expect((screen.getByTestId("object-inspector-refresh") as HTMLButtonElement).disabled).toBe(true);
  });

  it("a Secret snapshot is never kept, even with the setting on: no key name or value remains", async () => {
    const { container } = setup("secret", { loadObject: goneAfterFirst("secret"), keepDeletedSnapshot: true });
    await screen.findByTestId("object-body-overview");
    const row = await screen.findByTestId("secret-row-password");
    fireEvent.click(within(row).getByTestId("secret-reveal"));
    await within(row).findByTestId("secret-value");
    expect(container.innerHTML).toContain(MARKER);

    fireEvent.click(screen.getByTestId("object-inspector-refresh"));
    await screen.findByTestId("object-inspector-deleted");
    expect(screen.getByText("Last snapshot not kept")).toBeTruthy();
    expect(container.innerHTML).not.toContain(MARKER);
    expect(screen.queryByTestId("object-body-json")).toBeNull();
    expect(screen.queryByTestId("object-body-overview")).toBeNull();
    for (const key of ["password", "api-token", "blob.bin"]) expect(container.textContent ?? "").not.toContain(key);
  });
});
