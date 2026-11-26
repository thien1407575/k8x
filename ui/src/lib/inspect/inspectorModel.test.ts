/**
 * CS-46 [red] — per-kind Inspector model (design.md §2, spec "Per-kind model").
 * Fails today because the stub `inspectorModel.ts` throws "not implemented".
 */
import { describe, expect, it } from "vitest";
import { inspectorModelOf, type InspectorCaps, type InspectorModelInput } from "./inspectorModel";

const NONE: InspectorCaps = { topology: false, logs: false, shell: false, portForward: false, scale: false, restart: false };
const ALL: InspectorCaps = { topology: true, logs: true, shell: true, portForward: true, scale: true, restart: true };

const input = (gvr: string, name: string, namespace: string | null, caps: InspectorCaps = NONE): InspectorModelInput => ({
  gvr,
  name,
  namespace,
  caps,
});

describe("inspectorModelOf — eyebrow and kind", () => {
  it.each([
    ["apps/v1/deployments", "Deployment"],
    ["v1/pods", "Pod"],
    ["v1/events", "Event"],
    ["v1/nodes", "Node"],
    ["v1/namespaces", "Namespace"],
    ["rbac.authorization.k8s.io/v1/roles", "Role"],
    ["networking.k8s.io/v1/ingresses", "Ingress"],
  ])("%s -> kind %s (from the gvr, no snapshot needed)", (gvr, kind) => {
    expect(inspectorModelOf(input(gvr, "x", null)).kind).toBe(kind);
  });

  it("eyebrow = `<kind> · <namespace>` for namespaced, `<kind>` for cluster-scoped", () => {
    expect(inspectorModelOf(input("apps/v1/deployments", "web", "checkout")).eyebrow).toBe("Deployment · checkout");
    expect(inspectorModelOf(input("v1/nodes", "node-a", null)).eyebrow).toBe("Node");
  });

  it("name is the target name verbatim (never repeated into the eyebrow)", () => {
    const m = inspectorModelOf(input("apps/v1/deployments", "payments-gateway", "payments"));
    expect(m.name).toBe("payments-gateway");
    expect(m.eyebrow).not.toContain("payments-gateway");
  });
});

describe("inspectorModelOf — tabs (one level, capability-driven)", () => {
  it("Deployment with the topology capability: Overview, Topology, YAML, Events, Related", () => {
    expect(inspectorModelOf(input("apps/v1/deployments", "web", "ns", ALL)).tabs).toEqual([
      "overview",
      "topology",
      "yaml",
      "events",
      "related",
    ]);
  });

  it("no topology capability -> no Topology tab, order otherwise unchanged", () => {
    expect(inspectorModelOf(input("apps/v1/deployments", "web", "ns", NONE)).tabs).toEqual([
      "overview",
      "yaml",
      "events",
      "related",
    ]);
  });

  it("Event has Overview + YAML only", () => {
    expect(inspectorModelOf(input("v1/events", "e1", "ns", ALL)).tabs).toEqual(["overview", "yaml"]);
  });

  it("every model starts with Overview and has no duplicate tab", () => {
    for (const gvr of ["v1/pods", "v1/nodes", "v1/namespaces", "v1/services", "v1/secrets", "batch/v1/jobs"]) {
      const tabs = inspectorModelOf(input(gvr, "x", "ns", ALL)).tabs;
      expect(tabs[0]).toBe("overview");
      expect(new Set(tabs).size).toBe(tabs.length);
    }
  });
});

describe("inspectorModelOf — actions (icon row) and menu", () => {
  const all = (gvr: string) => inspectorModelOf(input(gvr, "x", "ns", ALL));

  it("refresh and copy-name appear exactly once in the icon row", () => {
    for (const gvr of ["v1/pods", "apps/v1/deployments", "v1/events", "v1/nodes"]) {
      const ids = all(gvr).actions.map((a) => a.id);
      expect(ids.filter((i) => i === "refresh")).toHaveLength(1);
      expect(ids.filter((i) => i === "copy-name")).toHaveLength(1);
    }
  });

  it("no duplicate action ids and every action has an icon and a non-empty label (#57)", () => {
    for (const gvr of ["v1/pods", "apps/v1/deployments", "v1/events", "v1/nodes", "v1/namespaces"]) {
      const m = all(gvr);
      expect(new Set(m.actions.map((a) => a.id)).size).toBe(m.actions.length);
      for (const a of m.actions) {
        expect(a.icon.length).toBeGreaterThan(0);
        expect(a.label.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("delete is never in the icon row; where offered it is a destructive menu item", () => {
    for (const gvr of ["v1/pods", "apps/v1/deployments", "v1/services", "v1/nodes"]) {
      const m = all(gvr);
      expect(m.actions.some((a) => a.id.startsWith("delete"))).toBe(false);
      const del = m.menu.filter((i) => i.id.startsWith("delete"));
      expect(del).toHaveLength(1);
      expect(del[0]?.destructive).toBe(true);
    }
  });

  it("an Event offers no delete and no write action", () => {
    const m = all("v1/events");
    expect(m.menu.some((i) => i.id.startsWith("delete"))).toBe(false);
    expect(m.actions.map((a) => a.id)).not.toContain("scale");
    expect(m.actions.map((a) => a.id)).not.toContain("restart");
  });

  it("capabilities gate the actions: none -> no logs/shell/port-forward/scale/restart", () => {
    const ids = inspectorModelOf(input("apps/v1/deployments", "web", "ns", NONE)).actions.map((a) => a.id);
    for (const gone of ["logs", "shell", "port-forward", "scale", "restart"]) expect(ids).not.toContain(gone);
  });

  it("Deployment with caps offers scale and restart as icon actions", () => {
    const ids = all("apps/v1/deployments").actions.map((a) => a.id);
    expect(ids).toContain("scale");
    expect(ids).toContain("restart");
  });
});

describe("inspectorModelOf — badge and purity", () => {
  it("badge is null unless the caller supplies one", () => {
    expect(inspectorModelOf(input("apps/v1/deployments", "web", "ns")).badge).toBeNull();
    const badge = { tone: "warn", text: "Degraded" } as const;
    expect(inspectorModelOf({ ...input("apps/v1/deployments", "web", "ns"), badge }).badge).toEqual(badge);
  });

  it("is pure: equal inputs give deeply equal models", () => {
    const a = inspectorModelOf(input("apps/v1/deployments", "web", "ns", ALL));
    const b = inspectorModelOf(input("apps/v1/deployments", "web", "ns", ALL));
    expect(a).toEqual(b);
  });
});
