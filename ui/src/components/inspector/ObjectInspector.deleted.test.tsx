/**
 * CS-34-1c [red] — `ObjectInspector` deleted state (design.md §34-1b "Deleted =
 * a reload returns NotFound (IpcError k8s code 404) after a successful load",
 * spec "Deleted state", ui-ux §2 States). A 404 on the FIRST load is the error
 * state; Secret data rows are removed (not dimmed) and every revealed value is
 * re-masked.
 *
 * Frame ids (idPrefix "object-inspector"): `-deleted`, `-body`, `-refresh`, `-close`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ObjectInspector from "./ObjectInspector";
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

beforeEach(() => {
  sectionMemory.clear();
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  api.resourceConfigmapData.mockReset().mockImplementation(async () => configMapData());
  api.resourceSecretKeys.mockReset().mockImplementation(async () => secretKeys());
  api.secretReveal.mockReset().mockImplementation(async () => textReveal());
});
afterEach(() => vi.restoreAllMocks());

const NOT_FOUND: IpcError = { kind: "k8s", code: 404, reason: "NotFound", hint: "the object no longer exists" };
const bannerFor = (name: string) => new RegExp(`^${name} was deleted\\. Last seen \\d{2}:\\d{2}:\\d{2}\\.$`);

const CASES = {
  service: {
    target: "obj/v1/services@web",
    namespace: "shop",
    name: "web",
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
    name: "app-config",
    masked: false,
    doc: {
      apiVersion: "v1",
      kind: "ConfigMap",
      metadata: { name: "app-config", namespace: "demo" },
      data: { LOG_LEVEL: "info" },
    },
  },
  secret: {
    target: "obj/v1/secrets@db-creds",
    namespace: "demo",
    name: "db-creds",
    masked: true,
    doc: {
      apiVersion: "v1",
      kind: "Secret",
      type: "Opaque",
      metadata: { name: "db-creds", namespace: "demo" },
      data: { "api-token": "<masked>", "blob.bin": "<masked>", password: "<masked>" },
    },
  },
} as const;
type Kind = keyof typeof CASES;

type LoadObject = (c: string, t: ResourceRef) => Promise<ObjectView>;
const viewOf = (kind: Kind): ObjectView => ({
  json: JSON.stringify(CASES[kind].doc),
  kind: CASES[kind].doc.kind,
  apiVersion: CASES[kind].doc.apiVersion,
  masked: CASES[kind].masked,
  truncated: false,
});

function setup(kind: Kind, loadObject: LoadObject) {
  const c = CASES[kind];
  const activity: Activity = {
    id: `a-34c-d-${kind}`,
    kind: "inspector",
    clusterId: "prod-eu-west",
    namespace: c.namespace,
    target: c.target,
    zone: "right",
    pinned: false,
    sessionId: null,
  };
  const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };
  const onClose = vi.fn();
  const utils = render(
    <ObjectInspector
      activity={activity}
      loadManifest={vi.fn<(cl: string, t: ResourceRef) => Promise<ManifestView>>()}
      loadObject={loadObject}
      loadEvents={vi.fn<(cl: string, t: ResourceRef) => Promise<ResourceEvents_Serialize>>(async () => noEvents)}
      onClose={onClose}
    />,
  );
  return { ...utils, onClose };
}

/** First load succeeds, every later load answers 404. */
const goneAfterFirst = (kind: Kind) =>
  vi.fn<LoadObject>().mockResolvedValueOnce(viewOf(kind)).mockRejectedValue(NOT_FOUND);

async function deleteWhileOpen(kind: Kind) {
  const s = setup(kind, goneAfterFirst(kind));
  await screen.findByTestId("object-body-overview");
  fireEvent.click(screen.getByTestId("object-inspector-refresh"));
  return s;
}

describe("ObjectInspector — deleted state", () => {
  it.each(["service", "configmap", "secret"] as const)(
    "%s: a 404 after a successful load shows the banner (role=status), not the error frame",
    async (kind) => {
      await deleteWhileOpen(kind);
      const banner = await screen.findByTestId("object-inspector-deleted");
      expect(banner.getAttribute("role")).toBe("status");
      expect(banner.textContent ?? "").toMatch(bannerFor(CASES[kind].name));
      expect(screen.queryByTestId("object-body-error")).toBeNull();
      expect(screen.queryByTestId("object-body-retry")).toBeNull();
    },
  );

  it("Service: keeps the last snapshot, dimmed and inert", async () => {
    await deleteWhileOpen("service");
    await screen.findByTestId("object-inspector-deleted");
    const body = screen.getByTestId("object-inspector-body");
    expect(body.getAttribute("inert")).not.toBeNull();
    expect(within(body).getByTestId("object-body-overview")).toBeTruthy();
    expect(within(body).getByTestId("object-body-section-service")).toBeTruthy();
  });

  it("ConfigMap: keeps the last snapshot, dimmed and inert", async () => {
    await deleteWhileOpen("configmap");
    await screen.findByTestId("object-inspector-deleted");
    const body = screen.getByTestId("object-inspector-body");
    expect(body.getAttribute("inert")).not.toBeNull();
    expect(within(body).getByTestId("object-body-overview")).toBeTruthy();
  });

  it("disables Refresh; Close and Esc stay available", async () => {
    const { onClose } = await deleteWhileOpen("service");
    await screen.findByTestId("object-inspector-deleted");
    expect((screen.getByTestId("object-inspector-refresh") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("object-inspector-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByTestId("object-inspector-deleted"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("a 404 on the FIRST load is the error state, not deleted", async () => {
    setup("service", vi.fn<LoadObject>().mockRejectedValue(NOT_FOUND));
    expect(await screen.findByTestId("object-body-error")).toBeTruthy();
    expect(screen.queryByTestId("object-inspector-deleted")).toBeNull();
    expect(screen.getByTestId("object-inspector-header")).toBeTruthy();
  });

  it("a non-404 failure after a successful load is not the deleted state", async () => {
    const forbidden: IpcError = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: get services" };
    const load = vi.fn<LoadObject>().mockResolvedValueOnce(viewOf("service")).mockRejectedValue(forbidden);
    setup("service", load);
    await screen.findByTestId("object-body-overview");
    fireEvent.click(screen.getByTestId("object-inspector-refresh"));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("object-inspector-deleted")).toBeNull();
  });
});

describe("ObjectInspector — deleted Secret drops its data", () => {
  it("rows are removed (not dimmed) and the Data section is gone", async () => {
    await deleteWhileOpen("secret");
    await screen.findByTestId("object-inspector-deleted");
    expect(screen.queryAllByTestId(/^secret-row-/)).toHaveLength(0);
    expect(screen.queryByTestId("secret-section")).toBeNull();
    expect(screen.queryByTestId("secret-reveal")).toBeNull();
  });

  it("no revealed value remains once the Secret is deleted", async () => {
    const { container } = setup("secret", goneAfterFirst("secret"));
    await screen.findByTestId("object-body-overview");
    const row = await screen.findByTestId("secret-row-password");
    fireEvent.click(within(row).getByTestId("secret-reveal"));
    await within(row).findByTestId("secret-value");
    expect(container.innerHTML).toContain(MARKER);

    fireEvent.click(screen.getByTestId("object-inspector-refresh"));
    await screen.findByTestId("object-inspector-deleted");
    expect(container.innerHTML).not.toContain(MARKER);
    expect(screen.queryByTestId("secret-value")).toBeNull();
    expect(screen.queryAllByTestId(/^secret-row-/)).toHaveLength(0);
  });
});
