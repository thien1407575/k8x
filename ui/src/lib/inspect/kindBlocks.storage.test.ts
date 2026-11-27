/**
 * CS-48 [red] — slices 48-2 (Storage, ServiceAccount links) and 48-3 (Node badge, Event object link).
 * Document-derived only: used-by / bound-by lists need backend data (design.md §9 Q1) and are NOT tested here.
 * Fails today because the stub `kindBlocks.ts` throws "not implemented".
 */
import { describe, expect, it } from "vitest";
import { kindBlocksOf, nodeBadgeOf, type BlockCtx, type KindBlock } from "./kindBlocks";

const NOW = Date.parse("2026-11-26T10:00:00Z");
const ctx = (namespace: string | null = "checkout"): BlockCtx => ({ namespace, now: NOW });
const block = (blocks: readonly KindBlock[], id: string): KindBlock => {
  const b = blocks.find((x) => x.id === id);
  if (b === undefined) throw new Error(`no block ${id}; have ${blocks.map((x) => x.id).join(",")}`);
  return b;
};
const kv = (b: KindBlock, label: string) => b.kv?.find((r) => r.label === label)?.cell;

describe("PersistentVolumeClaim — binding links", () => {
  const pvc = {
    spec: { volumeName: "pvc-1a2b", storageClassName: "fast-ssd", accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "10Gi" } } },
    status: { phase: "Bound", capacity: { storage: "10Gi" } },
  };

  it("Volume links to the PV (cluster-scoped), StorageClass links to storage.k8s.io", () => {
    const b = block(kindBlocksOf("PersistentVolumeClaim", "v1", pvc, ctx()), "pvc-binding");
    expect(kv(b, "Volume")?.link).toEqual({ gvr: "v1/persistentvolumes", namespace: null, name: "pvc-1a2b" });
    expect(kv(b, "StorageClass")?.link).toEqual({ gvr: "storage.k8s.io/v1/storageclasses", namespace: null, name: "fast-ssd" });
    expect(kv(b, "Access modes")?.chips?.map((c) => c.text)).toEqual(["ReadWriteOnce"]);
    expect(kv(b, "Capacity")?.text).toBe("10Gi");
  });

  it("unbound PVC: Volume reads `—` without a link; no storage class → no link", () => {
    const b = block(kindBlocksOf("PersistentVolumeClaim", "v1", { spec: {}, status: { phase: "Pending" } }, ctx()), "pvc-binding");
    expect(kv(b, "Volume")?.link).toBeUndefined();
    expect(kv(b, "Volume")?.text).toBe("—");
    expect(kv(b, "StorageClass")?.link).toBeUndefined();
  });
});

describe("PersistentVolume — claim link", () => {
  const pv = {
    spec: {
      claimRef: { kind: "PersistentVolumeClaim", name: "data-db-0", namespace: "payments" },
      storageClassName: "standard",
      persistentVolumeReclaimPolicy: "Retain",
      capacity: { storage: "20Gi" },
      accessModes: ["ReadWriteOnce"],
    },
    status: { phase: "Bound" },
  };

  it("Claim links to the PVC in ITS namespace; reclaim policy label is `Reclaim policy`", () => {
    const b = block(kindBlocksOf("PersistentVolume", "v1", pv, ctx(null)), "pv-binding");
    expect(kv(b, "Claim")?.link).toEqual({ gvr: "v1/persistentvolumeclaims", namespace: "payments", name: "data-db-0" });
    expect(kv(b, "StorageClass")?.link?.name).toBe("standard");
    expect(kv(b, "Reclaim policy")?.text).toBe("Retain");
    expect(kv(b, "Reclaim Policy")).toBeUndefined();
  });

  it("no claimRef (Available) → `—`, no link", () => {
    const b = block(kindBlocksOf("PersistentVolume", "v1", { spec: {}, status: { phase: "Available" } }, ctx(null)), "pv-binding");
    expect(kv(b, "Claim")?.link).toBeUndefined();
    expect(kv(b, "Claim")?.text).toBe("—");
  });
});

describe("StorageClass — consistent labels and default mark", () => {
  const sc = (annotations: Record<string, string> = {}) => ({
    metadata: { annotations },
    provisioner: "csi.example.com",
    reclaimPolicy: "Delete",
    volumeBindingMode: "WaitForFirstConsumer",
    allowVolumeExpansion: true,
  });

  it("labels match the PV wording: Reclaim policy, Binding mode, Provisioner, Expansion", () => {
    const b = block(kindBlocksOf("StorageClass", "storage.k8s.io/v1", sc(), ctx(null)), "sc-overview");
    expect(kv(b, "Provisioner")?.text).toBe("csi.example.com");
    expect(kv(b, "Reclaim policy")?.text).toBe("Delete");
    expect(kv(b, "Binding mode")?.text).toBe("WaitForFirstConsumer");
    expect(kv(b, "Expansion")?.text).toBe("Allowed");
  });

  it("default class annotation adds a `default` chip; absent or `false` does not", () => {
    const has = (a: Record<string, string>) =>
      kv(block(kindBlocksOf("StorageClass", "storage.k8s.io/v1", sc(a), ctx(null)), "sc-overview"), "Default")?.chips?.map((c) => c.text);
    expect(has({ "storageclass.kubernetes.io/is-default-class": "true" })).toEqual(["default"]);
    expect(has({ "storageclass.kubernetes.io/is-default-class": "false" })).toBeUndefined();
    expect(has({})).toBeUndefined();
  });
});

describe("ServiceAccount — secret links (document-derived only)", () => {
  it("secrets and imagePullSecrets link to v1/secrets in the SA namespace", () => {
    const doc = { secrets: [{ name: "sa-token-x" }], imagePullSecrets: [{ name: "regcred" }] };
    const b = block(kindBlocksOf("ServiceAccount", "v1", doc, ctx("checkout")), "sa-secrets");
    expect(b.table?.columns).toEqual(["Kind", "Name"]);
    expect(b.table?.rows.map((r) => [r[0]?.text, r[1]?.link])).toEqual([
      ["Secret", { gvr: "v1/secrets", namespace: "checkout", name: "sa-token-x" }],
      ["Image pull secret", { gvr: "v1/secrets", namespace: "checkout", name: "regcred" }],
    ]);
  });

  it("no secrets → empty copy, no throw", () => {
    const b = block(kindBlocksOf("ServiceAccount", "v1", {}, ctx()), "sa-secrets");
    expect(b.table?.rows).toEqual([]);
  });
});

describe("Node — badge", () => {
  const node = (ready: string, unschedulable?: boolean) => ({
    spec: unschedulable === undefined ? {} : { unschedulable },
    status: { conditions: [{ type: "Ready", status: ready }] },
  });

  it("Ready ok; cordoned warn; NotReady err (err wins over cordoned)", () => {
    expect(nodeBadgeOf(node("True"))).toEqual({ tone: "ok", text: "Ready" });
    expect(nodeBadgeOf(node("True", true))).toEqual({ tone: "warn", text: "Cordoned" });
    expect(nodeBadgeOf(node("False"))).toEqual({ tone: "err", text: "NotReady" });
    expect(nodeBadgeOf(node("Unknown", true))).toEqual({ tone: "err", text: "NotReady" });
    expect(nodeBadgeOf({})).toBeNull();
  });
});

describe("Event — Object link", () => {
  const ev = (involvedObject: Record<string, unknown>) => ({ involvedObject, reason: "BackOff", type: "Warning" });

  it("Pod → v1/pods in the object namespace; Node → cluster-scoped", () => {
    const pod = block(
      kindBlocksOf("Event", "v1", ev({ kind: "Pod", name: "web-1", namespace: "checkout" }), ctx("checkout")),
      "event-object",
    );
    expect(kv(pod, "Object")?.link).toEqual({ gvr: "v1/pods", namespace: "checkout", name: "web-1" });
    const node = block(kindBlocksOf("Event", "v1", ev({ kind: "Node", name: "node-a" }), ctx(null)), "event-object");
    expect(kv(node, "Object")?.link).toEqual({ gvr: "v1/nodes", namespace: null, name: "node-a" });
  });

  it("apps kinds resolve with their group; unknown kinds stay plain text", () => {
    const dep = block(
      kindBlocksOf("Event", "v1", ev({ kind: "Deployment", apiVersion: "apps/v1", name: "web", namespace: "checkout" }), ctx("checkout")),
      "event-object",
    );
    expect(kv(dep, "Object")?.link?.gvr).toBe("apps/v1/deployments");
    const odd = block(kindBlocksOf("Event", "v1", ev({ kind: "Widget", name: "w", namespace: "x" }), ctx("x")), "event-object");
    expect(kv(odd, "Object")?.link).toBeUndefined();
    expect(kv(odd, "Object")?.text).toBe("Widget w");
  });

  it("missing involvedObject never throws", () => {
    expect(() => kindBlocksOf("Event", "v1", {}, ctx())).not.toThrow();
  });
});
