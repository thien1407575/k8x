/**
 * CS-21-2d acceptance - ObjectBody additions (ui-ux.md 5.2): Annotations,
 * Finalizers, Controlled By link, UID fold, kind sections, CRD trees.
 *
 * DOM contract (frozen here):
 *   - `object-body-annotations` holds `object-body-annotation` chips (first 2,
 *     `kubectl.kubernetes.io/last-applied-configuration` excluded) +
 *     `object-body-annotations-more` "+N more"; em dash when none;
 *   - `object-body-finalizers` holds `object-body-finalizer` chips, em dash when none;
 *   - `object-body-controlledby`: the CONTROLLER owner ("Kind name"); a button
 *     when `resolveOwner` returns a gvr (click => `onShowResource({gvr,
 *     namespace, select})`, namespace = child's, or "*" when not namespaced);
 *     else `object-body-controlledby-text` plain text (no button, no click);
 *     row absent when there is no controller owner;
 *   - `object-body-ids` is a closed details element holding `object-body-uid`;
 *   - `object-body-section-<id>` (deployment|service|configmap|secret|node)
 *     between Overview and JSON, chips as `object-body-chip`,
 *     `object-body-section-notice` when a notice exists;
 *   - generic kinds: `object-body-conditions` chips, `object-body-tree-spec` /
 *     `object-body-tree-status` with `object-body-tree-node` elements and
 *     `object-body-tree-more` "… N more".
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import ObjectBody from "./ObjectBody";
import ObjectInspector from "../ObjectInspector";
import type { ObjectView, ResourceEvents_Serialize, ResourceRef } from "../../../lib/bindings";
import type { Activity } from "../../../lib/shell/activity";

const target: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "checkout", name: "web" };
const noEvents: ResourceEvents_Serialize = { events: [], truncated: false };
const LAST = "kubectl.kubernetes.io/last-applied-configuration";

const view = (d: Record<string, unknown>, over: Partial<ObjectView> = {}): ObjectView => ({
  json: JSON.stringify(d),
  kind: String(d.kind ?? "Deployment"),
  apiVersion: String(d.apiVersion ?? "apps/v1"),
  masked: false,
  truncated: false,
  ...over,
});
const doc = (meta: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) => ({
  apiVersion: "apps/v1",
  kind: "Deployment",
  metadata: { name: "web", namespace: "checkout", ...meta },
  spec: { replicas: 2 },
  ...rest,
});

type Props = Partial<React.ComponentProps<typeof ObjectBody>>;
function renderBody(v: ObjectView, props: Props = {}) {
  return render(
    <ObjectBody clusterId="prod" target={target} loadView={async () => v} loadEvents={async () => noEvents} {...props} />,
  );
}

describe("Annotations / Finalizers / UID rows", () => {
  it("annotations: first 2 chips + +N more, last-applied excluded", async () => {
    renderBody(view(doc({ annotations: { [LAST]: "{}", a: "1", b: "2", c: "3", d: "4" } })));
    const box = await screen.findByTestId("object-body-annotations");
    const chips = within(box).getAllByTestId("object-body-annotation");
    expect(chips.map((c) => c.textContent)).toEqual(["a=1", "b=2"]);
    expect(within(box).getByTestId("object-body-annotations-more").textContent).toContain("+2 more");
    expect(box.textContent).not.toContain("last-applied");
  });

  it("only last-applied => em dash, no chips", async () => {
    renderBody(view(doc({ annotations: { [LAST]: "{}" } })));
    const box = await screen.findByTestId("object-body-annotations");
    expect(within(box).queryAllByTestId("object-body-annotation")).toHaveLength(0);
    expect(box.textContent).toContain("—");
  });

  it("annotation text is literal (no HTML)", async () => {
    const { container } = renderBody(view(doc({ annotations: { x: "<img src=x onerror=alert(1)>" } })));
    await screen.findByTestId("object-body-annotations");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByTestId("object-body-annotation").textContent).toContain("<img src=x");
  });

  it("finalizers chips, or em dash", async () => {
    const { unmount } = renderBody(view(doc({ finalizers: ["example.com/protect", "foo/bar"] })));
    const box = await screen.findByTestId("object-body-finalizers");
    expect(within(box).getAllByTestId("object-body-finalizer").map((c) => c.textContent)).toEqual([
      "example.com/protect",
      "foo/bar",
    ]);
    unmount();
    renderBody(view(doc()));
    const none = await screen.findByTestId("object-body-finalizers");
    expect(within(none).queryAllByTestId("object-body-finalizer")).toHaveLength(0);
    expect(none.textContent).toContain("—");
  });

  it("UID sits in a closed details element", async () => {
    renderBody(view(doc({ uid: "uid-1234" })));
    const ids = await screen.findByTestId("object-body-ids");
    expect(ids.tagName).toBe("DETAILS");
    expect((ids as HTMLDetailsElement).open).toBe(false);
    expect(within(ids).getByTestId("object-body-uid").textContent).toContain("uid-1234");
  });
});

describe("Controlled By", () => {
  const owners = [
    { apiVersion: "v1", kind: "ConfigMap", name: "not-controller", uid: "u0", controller: false },
    { apiVersion: "apps/v1", kind: "ReplicaSet", name: "web-abc", uid: "u1", controller: true },
  ];
  const resolve = (apiVersion: string, kind: string) =>
    apiVersion === "apps/v1" && kind === "ReplicaSet" ? { gvr: "apps/v1/replicasets", namespaced: true } : null;

  it("served owner => button; click => onShowResource with child's namespace", async () => {
    const onShowResource = vi.fn();
    renderBody(view(doc({ ownerReferences: owners })), { resolveOwner: resolve, onShowResource });
    const btn = await screen.findByTestId("object-body-controlledby");
    expect(btn.tagName).toBe("BUTTON");
    expect(btn.textContent).toContain("ReplicaSet web-abc");
    expect(screen.queryByTestId("object-body-controlledby-text")).toBeNull();
    fireEvent.click(btn);
    expect(onShowResource).toHaveBeenCalledTimes(1);
    expect(onShowResource).toHaveBeenCalledWith({ gvr: "apps/v1/replicasets", namespace: "checkout", select: "web-abc" });
  });

  it("cluster-scoped owner => namespace *", async () => {
    const onShowResource = vi.fn();
    renderBody(view(doc({ ownerReferences: [{ apiVersion: "v1", kind: "Node", name: "n1", controller: true }] })), {
      resolveOwner: () => ({ gvr: "v1/nodes", namespaced: false }),
      onShowResource,
    });
    fireEvent.click(await screen.findByTestId("object-body-controlledby"));
    expect(onShowResource).toHaveBeenCalledWith({ gvr: "v1/nodes", namespace: "*", select: "n1" });
  });

  it("owner kind not served (or no resolver) => plain text, no button", async () => {
    const onShowResource = vi.fn();
    const { unmount } = renderBody(view(doc({ ownerReferences: owners })), { resolveOwner: () => null, onShowResource });
    const txt = await screen.findByTestId("object-body-controlledby-text");
    expect(txt.textContent).toContain("ReplicaSet web-abc");
    expect(screen.queryByTestId("object-body-controlledby")).toBeNull();
    fireEvent.click(txt);
    expect(onShowResource).not.toHaveBeenCalled();
    unmount();
    renderBody(view(doc({ ownerReferences: owners })));
    expect(await screen.findByTestId("object-body-controlledby-text")).toBeTruthy();
  });

  it("no controller owner => row absent", async () => {
    renderBody(view(doc({ ownerReferences: [owners[0]] })), { resolveOwner: resolve });
    await screen.findByTestId("object-body-overview");
    expect(screen.queryByTestId("object-body-controlledby")).toBeNull();
    expect(screen.queryByTestId("object-body-controlledby-text")).toBeNull();
  });

  it("hostile owner text is literal", async () => {
    const evil = "<img src=x onerror=alert(1)>";
    const { container } = renderBody(
      view(doc({ ownerReferences: [{ apiVersion: "v1", kind: "Thing", name: evil, controller: true }] })),
    );
    const el = await screen.findByTestId("object-body-controlledby-text");
    expect(container.querySelector("img")).toBeNull();
    expect(el.textContent).toContain(evil);
  });

  it("ObjectInspector passes resolveOwner + onShowResource through", async () => {
    const onShowResource = vi.fn();
    const activity: Activity = {
      id: "a-1",
      kind: "inspector",
      clusterId: "prod",
      namespace: "checkout",
      target: "obj/apps/v1/deployments@web",
      zone: "right",
      pinned: false,
      sessionId: null,
    };
    render(
      <ObjectInspector
        activity={activity}
        loadManifest={vi.fn()}
        loadObject={async () => view(doc({ ownerReferences: owners }))}
        loadEvents={async () => noEvents}
        resolveOwner={resolve}
        onShowResource={onShowResource}
        onClose={() => {}}
      />,
    );
    fireEvent.click(await screen.findByTestId("object-body-controlledby"));
    expect(onShowResource).toHaveBeenCalledWith({ gvr: "apps/v1/replicasets", namespace: "checkout", select: "web-abc" });
  });
});

describe("kind sections", () => {
  it("Deployment section sits between overview and JSON", async () => {
    renderBody(
      view(doc({}, { spec: { replicas: 2, strategy: { type: "RollingUpdate" } }, status: { updatedReplicas: 2, readyReplicas: 2 } })),
    );
    const sec = await screen.findByTestId("object-body-section-deployment");
    expect(sec.textContent).toContain("2 desired, 2 updated, 2 ready, 0 unavailable");
    expect(sec.textContent).toContain("RollingUpdate");
    const overview = screen.getByTestId("object-body-overview");
    const json = screen.getByTestId("object-body-json");
    expect(overview.compareDocumentPosition(sec) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(sec.compareDocumentPosition(json) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId("object-body-tree-spec")).toBeNull();
  });

  it("Secret: key chips + notice, values never in the section", async () => {
    const secret = {
      apiVersion: "v1",
      kind: "Secret",
      metadata: { name: "creds", namespace: "checkout" },
      type: "Opaque",
      data: { token: "c3VwZXItc2VjcmV0" },
    };
    renderBody(view(secret, { masked: true }), {
      target: { group: "", version: "v1", resource: "secrets", namespace: "checkout", name: "creds" },
    });
    const sec = await screen.findByTestId("object-body-section-secret");
    expect(within(sec).getAllByTestId("object-body-chip").map((c) => c.textContent)).toEqual(["token"]);
    expect(within(sec).getByTestId("object-body-section-notice").textContent).toBe(
      "Secret values are hidden. Only key names are shown.",
    );
    expect(sec.textContent).not.toContain("c3VwZXItc2VjcmV0");
  });

  it("ConfigMap: keys only + hint", async () => {
    const cm = { apiVersion: "v1", kind: "ConfigMap", metadata: { name: "cfg", namespace: "checkout" }, data: { a: "VALUE-A" } };
    renderBody(view(cm), { target: { group: "", version: "v1", resource: "configmaps", namespace: "checkout", name: "cfg" } });
    const sec = await screen.findByTestId("object-body-section-configmap");
    expect(sec.textContent).toContain("Read-only. Open YAML to see values.");
    expect(sec.textContent).not.toContain("VALUE-A");
  });

  it("no section when the view is too large", async () => {
    renderBody(view(doc(), { truncated: true, json: "" }));
    await screen.findByTestId("object-body-toolarge");
    expect(screen.queryByTestId("object-body-section-deployment")).toBeNull();
  });
});

describe("generic / CRD trees", () => {
  const crd = (spec: unknown, status: unknown) => ({
    apiVersion: "cert-manager.io/v1",
    kind: "Certificate",
    metadata: { name: "tls", namespace: "checkout" },
    spec,
    status,
  });
  const crdTarget: ResourceRef = { group: "cert-manager.io", version: "v1", resource: "certificates", namespace: "checkout", name: "tls" };

  it("conditions chips + spec/status trees, no kind section", async () => {
    renderBody(
      view(crd({ secretName: "tls", issuerRef: { name: "ca" } }, { conditions: [{ type: "Ready", status: "True" }] })),
      { target: crdTarget },
    );
    const spec = await screen.findByTestId("object-body-tree-spec");
    expect(within(spec).getAllByTestId("object-body-tree-node").length).toBeGreaterThanOrEqual(3);
    expect(spec.textContent).toContain("secretName");
    expect(spec.textContent).toContain("tls");
    expect(screen.getByTestId("object-body-tree-status")).toBeTruthy();
    expect(screen.getByTestId("object-body-conditions").textContent).toContain("Ready=True");
    expect(screen.queryByTestId("object-body-section-deployment")).toBeNull();
  });

  it("200-node cap shows the more line", async () => {
    const big = Object.fromEntries(Array.from({ length: 230 }, (_, i) => [`k${i}`, i]));
    renderBody(view(crd(big, undefined)), { target: crdTarget });
    const spec = await screen.findByTestId("object-body-tree-spec");
    expect(within(spec).getAllByTestId("object-body-tree-node")).toHaveLength(200);
    expect(within(spec).getByTestId("object-body-tree-more").textContent).toBe("… 30 more");
    expect(screen.queryByTestId("object-body-tree-status")).toBeNull();
  });

  it("tree values are text nodes (no HTML, no links)", async () => {
    const evil = "<img src=x onerror=alert(1)>";
    const { container } = renderBody(view(crd({ url: evil, href: "https://example.com" }, undefined)), { target: crdTarget });
    const spec = await screen.findByTestId("object-body-tree-spec");
    expect(spec.textContent).toContain(evil);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
  });
});

describe("copy (21-2c review NIT)", () => {
  it("too-large / invalid notices point to the toolbar Open YAML, not a YAML tab", async () => {
    const { unmount } = renderBody(view(doc(), { truncated: true, json: "" }));
    const big = await screen.findByTestId("object-body-toolarge");
    expect(big.textContent).toMatch(/Open YAML/);
    expect(big.textContent).not.toMatch(/YAML tab/);
    unmount();
    renderBody(view(doc(), { json: "not json" }));
    const bad = await screen.findByTestId("object-body-invalid");
    expect(bad.textContent).toMatch(/Open YAML/);
    expect(bad.textContent).not.toMatch(/YAML tab/);
  });
});
