/**
 * CS-21-2c acceptance - pure model of `ObjectView` (`./objectView.ts`).
 */
import { describe, expect, it } from "vitest";
import type { KubeEvent_Serialize, ObjectView, ResourceEvents_Serialize } from "../bindings";
import { CHIP_MAX, OBJECT_EVENTS_MAX, capObjectEvents, parseObjectView } from "./objectView";

const EVIL = "<img src=x onerror=alert(1)>";

const view = (doc: unknown, over: Partial<ObjectView> = {}): ObjectView => ({
  json: JSON.stringify(doc),
  kind: "Deployment",
  apiVersion: "apps/v1",
  masked: false,
  truncated: false,
  ...over,
});

const deployment = {
  apiVersion: "apps/v1",
  kind: "Deployment",
  metadata: {
    name: "web",
    namespace: "checkout",
    creationTimestamp: "2026-11-13T09:14:00Z",
    labels: { app: "web", tier: EVIL },
    annotations: { note: "hello" },
    finalizers: ["example.com/protect"],
  },
  spec: { replicas: 2 },
};

describe("parseObjectView", () => {
  it("ok: metadata fields come from the parsed document", () => {
    const p = parseObjectView(view(deployment));
    if (p.state !== "ok") throw new Error(`state ${p.state}`);
    expect(p.kind).toBe("Deployment");
    expect(p.apiVersion).toBe("apps/v1");
    expect(p.masked).toBe(false);
    expect(p.meta.name).toBe("web");
    expect(p.meta.namespace).toBe("checkout");
    expect(p.meta.createdAt).toBe("2026-11-13T09:14:00Z");
    expect(p.meta.deletedAt).toBeNull();
    expect(p.meta.labels).toContainEqual({ key: "app", value: "web" });
    expect(p.meta.labels).toContainEqual({ key: "tier", value: EVIL }); // text, not interpreted
    expect(p.meta.annotations).toEqual([{ key: "note", value: "hello" }]);
    expect(p.meta.finalizers).toEqual(["example.com/protect"]);
  });

  it("ok: jsonText is the document as text (round-trips)", () => {
    const p = parseObjectView(view(deployment));
    if (p.state !== "ok") throw new Error(`state ${p.state}`);
    expect(JSON.parse(p.jsonText)).toEqual(deployment);
  });

  it("cluster-scoped: no metadata.namespace -> namespace null; terminating -> deletedAt", () => {
    const p = parseObjectView(
      view(
        { apiVersion: "v1", kind: "Node", metadata: { name: "n1", deletionTimestamp: "2026-11-16T00:00:00Z" } },
        { kind: "Node", apiVersion: "v1" },
      ),
    );
    if (p.state !== "ok") throw new Error(`state ${p.state}`);
    expect(p.meta.namespace).toBeNull();
    expect(p.meta.deletedAt).toBe("2026-11-16T00:00:00Z");
    expect(p.meta.labels).toEqual([]);
    expect(p.meta.finalizers).toEqual([]);
  });

  it("a 300-char label value is capped to CHIP_MAX and keeps its prefix", () => {
    const long = "v".repeat(300);
    const p = parseObjectView(view({ ...deployment, metadata: { name: "web", labels: { k: long } } }));
    if (p.state !== "ok") throw new Error(`state ${p.state}`);
    const l = p.meta.labels.find((x) => x.key === "k");
    expect(l).toBeDefined();
    expect(l!.value.length).toBeLessThanOrEqual(CHIP_MAX);
    expect(l!.value.startsWith("v".repeat(CHIP_MAX - 8))).toBe(true);
  });

  it("bidi override characters are stripped from cluster strings", () => {
    const p = parseObjectView(view({ ...deployment, metadata: { name: "we‮b", labels: { k: "c‮d" } } }));
    if (p.state !== "ok") throw new Error(`state ${p.state}`);
    expect(p.meta.name).not.toContain("‮");
    expect(p.meta.labels.every((l) => !l.value.includes("‮"))).toBe(true);
  });

  it("masked flag is carried through", () => {
    const p = parseObjectView(
      view(
        { apiVersion: "v1", kind: "Secret", metadata: { name: "s" }, data: { k: "<masked>" } },
        { masked: true, kind: "Secret", apiVersion: "v1" },
      ),
    );
    if (p.state !== "ok") throw new Error(`state ${p.state}`);
    expect(p.masked).toBe(true);
  });

  it("truncated -> tooLarge (json is empty by contract; never parsed)", () => {
    const p = parseObjectView(view(deployment, { truncated: true, json: "" }));
    expect(p.state).toBe("tooLarge");
    if (p.state === "tooLarge") expect(p.kind).toBe("Deployment");
  });

  it("truncated wins even if json is (wrongly) non-empty", () => {
    expect(parseObjectView(view(deployment, { truncated: true })).state).toBe("tooLarge");
  });

  it.each(["", "{not json", "[]", "42", '"str"', "null"])("not truncated + json %j -> invalid, no throw", (json) => {
    expect(parseObjectView(view(null, { json })).state).toBe("invalid");
  });

  it("an object without metadata is invalid (no name to show)", () => {
    expect(parseObjectView(view({ apiVersion: "v1", kind: "X" })).state).toBe("invalid");
  });

  it("a __proto__ key in the JSON does not pollute Object.prototype", () => {
    parseObjectView(
      view(null, { json: '{"metadata":{"name":"x","labels":{"__proto__":"y"}},"__proto__":{"polluted":1}}' }),
    );
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

const ev = (i: number): KubeEvent_Serialize => ({
  type: "Normal",
  reason: `R${i}`,
  message: `m${i}`,
  count: 1,
  source: null,
  fieldPath: null,
  firstSeen: null,
  lastSeen: null,
  ageSecs: i,
  firstAgeSecs: i,
});

describe("capObjectEvents", () => {
  it("under the cap: unchanged, order kept", () => {
    const r: ResourceEvents_Serialize = { events: [ev(1), ev(2)], truncated: false };
    expect(capObjectEvents(r)).toEqual(r);
  });

  it("over the cap: first OBJECT_EVENTS_MAX kept (newest first), truncated true", () => {
    const events = Array.from({ length: OBJECT_EVENTS_MAX + 30 }, (_, i) => ev(i));
    const out = capObjectEvents({ events, truncated: false });
    expect(out.events).toHaveLength(OBJECT_EVENTS_MAX);
    expect(out.events[0].reason).toBe("R0");
    expect(out.truncated).toBe(true);
  });

  it("server-side truncated stays true even under the cap", () => {
    expect(capObjectEvents({ events: [ev(1)], truncated: true }).truncated).toBe(true);
  });
});
