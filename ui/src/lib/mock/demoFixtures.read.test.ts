/**
 * CS-54 acceptance (planner-owned, READ-ONLY) — read-side demo fixtures.
 *
 * Everything goes through the PUBLIC `lib/api.ts` adapters with the demo flag
 * on (`VITE_K8X_DEMO=1`, jsdom = mock mode). The clock is moved 14 days past
 * `DEMO_ANCHOR` on purpose: a test that runs "at the anchor" would pass while
 * the real demo (opened days later) shows Created != Age.
 *
 * Guards that already pass today are marked `guard`; they must stay green.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  describePod,
  helmReleasesList,
  listContexts,
  listResourceTable,
  podContainers,
  resourceObjectView,
  resourcePodEnvironment,
  safeClusterList,
  topologyGet,
} from "../api";
import { DEMO_ANCHOR, ageText } from "./demoShared";
import { DEMO_GVRS, demoDiscovery } from "./demo";
import { parseGvrKey } from "../discovery/kinds";

const CLUSTER = "kind-k8x-test";
const NOW = Date.parse(DEMO_ANCHOR) + 14 * 86400 * 1000;

beforeEach(() => {
  vi.stubEnv("VITE_K8X_DEMO", "1");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

type Row = { name: string; namespace: string | null; createdAt: string | null; cells: Array<string | null> };

async function listAll(gvr: string): Promise<{ columns: Array<{ name: string }>; rows: Row[] }> {
  const g = parseGvrKey(gvr);
  if (g === null) throw new Error(`bad gvr ${gvr}`);
  const page = await listResourceTable({
    clusterId: CLUSTER, group: g.group, version: g.version, resource: g.resource,
    namespace: null, allNamespaces: true, limit: 500, continueToken: null,
    labelSelector: null, fieldSelector: null,
  } as Parameters<typeof listResourceTable>[0]);
  return { columns: page.columns, rows: page.rows as Row[] };
}

/** Untyped JSON view of a k8s object for deep property reads (planner lint fix, Opus ack). */
type Json = ReturnType<typeof JSON.parse>;
async function objectJson(gvr: string, namespace: string | null, name: string): Promise<Json> {
  const g = parseGvrKey(gvr);
  if (g === null) throw new Error(`bad gvr ${gvr}`);
  const v = await resourceObjectView(CLUSTER, { group: g.group, version: g.version, resource: g.resource, namespace, name });
  return JSON.parse(v.json) as Json;
}

describe("CS-54 clock: Created and Age agree on any day", () => {
  it("every row's Age cell equals the age of its createdAt against the current clock", async () => {
    const bad: string[] = [];
    for (const gvr of DEMO_GVRS) {
      const { columns, rows } = await listAll(gvr);
      const ageCol = columns.findIndex((c) => c.name === "Age");
      if (ageCol < 0) continue;
      for (const r of rows) {
        if (r.createdAt === null) continue;
        const secs = Math.max(0, Math.round((NOW - Date.parse(r.createdAt)) / 1000));
        if (ageText(secs) !== r.cells[ageCol]) bad.push(`${gvr}/${r.name}: cell ${r.cells[ageCol]} vs createdAt ${ageText(secs)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("manifest creationTimestamp equals the row createdAt (Overview Age == Metadata Created)", async () => {
    const bad: string[] = [];
    for (const gvr of ["apps/v1/deployments", "v1/nodes", "v1/namespaces", "v1/pods"]) {
      const { rows } = await listAll(gvr);
      for (const r of rows.slice(0, 4)) {
        const doc = await objectJson(gvr, r.namespace, r.name);
        if (doc.metadata?.creationTimestamp !== r.createdAt) bad.push(`${gvr}/${r.name}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("CS-54 pod: list, inspector, raw JSON and env tell one story", () => {
  const NS = "checkout";
  const POD = "checkout-api-7d9f8b6c4-x2k9p";

  it("list Ready == ready/total main containers of the inspector", async () => {
    const { rows, columns } = await listAll("v1/pods");
    const readyCol = columns.findIndex((c) => c.name === "Ready");
    const row = rows.find((r) => r.name === POD);
    const d = await describePod(CLUSTER, NS, POD);
    const main = d.containers.filter((c) => c.kind === "main");
    expect(row?.cells[readyCol]).toBe(`${main.filter((c) => c.ready).length}/${main.length}`);
  });

  it("raw JSON containers + podIP match the inspector", async () => {
    const d = await describePod(CLUSTER, NS, POD);
    const doc = await objectJson("v1/pods", NS, POD);
    const jsonMain = (doc.spec?.containers ?? []).map((c: { name: string }) => c.name);
    expect(jsonMain).toEqual(d.containers.filter((c) => c.kind === "main").map((c) => c.name));
    expect(doc.status?.podIP).toBe(d.podIp);
  });

  it("podContainers and the Environment section name the same containers as the inspector", async () => {
    const d = await describePod(CLUSTER, NS, POD);
    const pc = await podContainers(CLUSTER, NS, POD);
    expect(pc.containers.map((c) => c.name)).toEqual(d.containers.map((c) => c.name));
    const env = await resourcePodEnvironment(CLUSTER, NS, POD);
    const known = new Set(d.containers.map((c) => `${c.kind}:${c.name}`));
    for (const c of env.containers) expect(known.has(`${c.kind}:${c.container}`), `${c.kind}:${c.container}`).toBe(true);
  });

  it("the pod's controller in the inspector is the ownerReference of its raw JSON", async () => {
    const d = await describePod(CLUSTER, NS, POD);
    const doc = await objectJson("v1/pods", NS, POD);
    const owner = (doc.metadata?.ownerReferences ?? [])[0];
    expect(owner?.kind).toBe(d.controlledBy?.kind);
    expect(owner?.name).toBe(d.controlledBy?.name);
  });
});

describe("CS-54 topology: Deployment -> ReplicaSet -> Pod", () => {
  it("payments-gateway has ReplicaSet and Pod nodes joined by owns edges, degraded health", async () => {
    const res = await topologyGet(CLUSTER, "payments", { kind: "Deployment", name: "payments-gateway" });
    const t = res.topology;
    const kinds = new Set(t.nodes.map((n) => n.kind));
    expect(kinds.has("ReplicaSet")).toBe(true);
    expect(kinds.has("Pod")).toBe(true);
    const rs = t.nodes.find((n) => n.kind === "ReplicaSet");
    const owns = t.edges.filter((e) => e.kind === "owns");
    expect(owns.some((e) => e.from === t.root && e.to === rs?.id)).toBe(true);
    expect(owns.some((e) => e.from === rs?.id && e.to.startsWith("Pod/"))).toBe(true);
    expect(t.nodes.find((n) => n.id === t.root)?.health).not.toBe("unknown");
    expect(t.nodes.some((n) => n.health === "bad")).toBe(true);
  });
});

describe("CS-54 kind matrix: degraded / failing / cordoned / helm", () => {
  it("a Deployment is degraded (ready < desired) with a stuck-rollout condition in its manifest", async () => {
    const { rows, columns } = await listAll("apps/v1/deployments");
    const readyCol = columns.findIndex((c) => c.name === "Ready");
    const bad = rows.filter((r) => {
      const [a, b] = (r.cells[readyCol] ?? "0/0").split("/").map(Number);
      return a < b;
    });
    expect(bad.length).toBeGreaterThanOrEqual(1);
    const doc = await objectJson("apps/v1/deployments", bad[0].namespace, bad[0].name);
    const progressing = (doc.status?.conditions ?? []).find((c: { type: string }) => c.type === "Progressing");
    expect(progressing?.status).toBe("False");
    expect(progressing?.reason).toBe("ProgressDeadlineExceeded");
  });

  it("a Certificate is not Ready and carries a failure message", async () => {
    const { rows } = await listAll("cert-manager.io/v1/certificates");
    let found = false;
    for (const r of rows) {
      const doc = await objectJson("cert-manager.io/v1/certificates", r.namespace, r.name);
      const ready = (doc.status?.conditions ?? []).find((c: { type: string }) => c.type === "Ready");
      if (ready?.status === "False" && typeof ready.message === "string" && ready.message.length > 0) found = true;
    }
    expect(found).toBe(true);
  });

  it("a Node is cordoned: row says SchedulingDisabled and the manifest is unschedulable", async () => {
    const { rows } = await listAll("v1/nodes");
    const cordoned = rows.find((r) => (r.cells[1] ?? "").includes("SchedulingDisabled"));
    expect(cordoned).toBeDefined();
    const doc = await objectJson("v1/nodes", null, cordoned?.name ?? "");
    expect(doc.spec?.unschedulable).toBe(true);
  });

  it("there are at least 3 nodes and each manifest carries its own name", async () => {
    const { rows } = await listAll("v1/nodes");
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const r of rows) {
      const doc = await objectJson("v1/nodes", null, r.name);
      expect(doc.metadata?.name).toBe(r.name);
    }
  });

  it("Helm: at least one deployed and one failed release, each with a chart and revision", async () => {
    const res = await helmReleasesList(CLUSTER, null);
    expect(res.state).toBe("available");
    if (res.state !== "available") return;
    const statuses = new Set(res.releases.map((r) => r.status));
    expect(statuses.has("deployed")).toBe(true);
    expect(statuses.has("failed")).toBe(true);
    for (const r of res.releases) {
      expect(r.chart.length).toBeGreaterThan(0);
      expect(r.revision).toBeGreaterThan(0);
    }
  });
});

describe("CS-54 demo context is non-prod (#55)", () => {
  it("under the demo flag the current context is kiri-dev, not safe, and its tables resolve", async () => {
    const ctxs = await listContexts();
    const cur = ctxs.find((c) => c.current);
    expect(cur?.name).toBe("kiri-dev");
    for (const c of ctxs) expect(/prod|prd/i.test(c.name), c.name).toBe(false);
    const safe = await safeClusterList();
    expect(safe.entries.find((e) => e.contextName === "kiri-dev")?.state.safe).toBe(false);
    const page = await listResourceTable({
      clusterId: "kiri-dev", group: "apps", version: "v1", resource: "deployments",
      namespace: "payments", allNamespaces: false, limit: 50, continueToken: null,
      labelSelector: null, fieldSelector: null,
    } as Parameters<typeof listResourceTable>[0]);
    expect(page.rows.length).toBeGreaterThan(0);
  });

  it("guard: without the demo flag the fixture contexts are unchanged", async () => {
    vi.unstubAllEnvs();
    const names = (await listContexts()).map((c) => c.name);
    expect(names).toEqual(["kind-k8x-test", "prod-eu-west"]);
  });
});

describe("CS-54 guard: no real-looking secrets anywhere in the demo", () => {
  const PATTERNS: Array<[string, RegExp]> = [
    ["jwt", /eyJ[A-Za-z0-9_-]{10,}/],
    ["pem", /-----BEGIN [A-Z ]+-----/],
    ["aws", /AKIA[0-9A-Z]{12,}/],
    ["github", /gh[pousr]_[A-Za-z0-9]{20,}/],
    ["long-base64", /[A-Za-z0-9+/]{48,}={0,2}/],
  ];

  it("tables, manifests, env, helm and discovery contain no secret-shaped strings", async () => {
    const chunks: string[] = [];
    for (const gvr of DEMO_GVRS) {
      const { rows } = await listAll(gvr);
      chunks.push(JSON.stringify(rows));
      for (const r of rows) chunks.push(JSON.stringify(await objectJson(gvr, r.namespace, r.name)));
    }
    chunks.push(JSON.stringify(await resourcePodEnvironment(CLUSTER, "checkout", "checkout-api-7d9f8b6c4-x2k9p")));
    chunks.push(JSON.stringify(await helmReleasesList(CLUSTER, null)));
    chunks.push(JSON.stringify(demoDiscovery()));
    const all = chunks.join("\n");
    for (const [label, re] of PATTERNS) expect(re.test(all), label).toBe(false);
  });
});
