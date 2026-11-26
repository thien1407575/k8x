/**
 * CS-54 D3 — the ONE demo pod model. List rows, the pods table, the raw pod
 * document, describe, containers, spec, events, environment and usage are all
 * derived from `DemoPod`, so they can never disagree (the 0/1 vs 1/2, `app`
 * vs `api`, `migrate`/`web` bugs of the plain fixtures).
 *
 * Base data = `MOCK_PODS` + `MOCK_POD_CONTAINERS` + `MOCK_POD_DESCRIBE` (kept
 * verbatim, never edited); the demo corrects the LIST side only. Timestamps
 * are anchored at `DEMO_ANCHOR`; `api.ts` rebases them (demoClock). Fake data
 * only: Secret refs are masked, no secret value exists in this file (D9).
 */
import type {
  ContainerDescribe_Serialize,
  ContainerEnv,
  ContainerSpecInfo_Serialize,
  ContainerStateInfo_Serialize,
  ConfigMount_Serialize,
  EnvVarInfo,
  EnvVarRow,
  KubeEvent_Serialize,
  PodContainers_Serialize,
  PodDescribe_Serialize,
  PodEnvironment_Serialize,
  PodRow_Serialize,
  PodSpecDescribe_Serialize,
  PodUsage_Serialize,
  ResourceEvents_Serialize,
  TableRow_Serialize,
  UsageFigures_Serialize,
} from "../bindings";
import { EMPTY_FIGURES, MOCK_METRICS_HINT, MOCK_POD_USAGE } from "../metrics/fixtures";
import { EMPTY_POD_SPEC, MOCK_POD_SPEC } from "../inspect/podSpec.fixtures";
import { MOCK_POD_EVENTS } from "../inspect/events.fixtures";
import { MOCK_POD_CONTAINERS, MOCK_POD_DESCRIBE, MOCK_PODS } from "../mock-data";
import { ageText, isoAgo, nameHash, row, type DemoDoc } from "./demoShared";

const D = 86400;
const MI = 1024 * 1024;

/** One demo pod: identity + owner + the full describe everything derives from. */
export type DemoPod = {
  readonly uid: string;
  readonly name: string;
  readonly namespace: string;
  readonly node: string | null;
  /** Seconds since creation at the anchor (the table's Age cell is `ageText` of it). */
  readonly ageSecs: number;
  /** Controller of the pod (ReplicaSet / StatefulSet / DaemonSet / Job). */
  readonly owner: { readonly kind: string; readonly name: string };
  /** `app` label. */
  readonly app: string;
  readonly describe: PodDescribe_Serialize;
};

type Seed = {
  uid: string;
  name: string;
  namespace: string;
  status: string;
  /** "ready/total" main containers as the plain fixture lists it. */
  ready: string;
  restarts: number;
  ageSecs: number;
  ip: string | null;
  node: string | null;
  owner?: { kind: string; name: string };
  container?: string;
  image?: string;
  second?: { name: string; image: string };
};

const PHASE: Readonly<Record<string, string>> = {
  Running: "Running",
  CrashLoopBackOff: "Running",
  BackOff: "Running",
  Terminating: "Running",
  ContainerCreating: "Pending",
  Pending: "Pending",
  Completed: "Succeeded",
  Evicted: "Failed",
};

const NODE_IP: Readonly<Record<string, string>> = {
  "node-eu-1a-1": "10.0.0.11",
  "node-eu-1a-2": "10.0.0.12",
  "node-c": "10.0.0.13",
};

/** Pods the demo adds on top of `MOCK_PODS` (all in `payments`). */
const EXTRA_SEEDS: Seed[] = [
  { uid: "demo-pod-x3", name: "payments-gateway-7d9f6-2xkq8", namespace: "payments", status: "Running", ready: "1/1", restarts: 0, ageSecs: 3 * 3600, ip: "10.42.1.21", node: "node-eu-1a-2", container: "gateway", image: "acme/payments-gateway:1.4.0" },
  { uid: "demo-pod-x4", name: "payments-gateway-7d9f6-h4m2c", namespace: "payments", status: "CrashLoopBackOff", ready: "0/1", restarts: 14, ageSecs: 3 * 3600, ip: "10.42.1.22", node: "node-c", container: "gateway", image: "acme/payments-gateway:1.4.0" },
  { uid: "demo-pod-x5", name: "payments-gateway-7d9f6-r9vtn", namespace: "payments", status: "CrashLoopBackOff", ready: "0/1", restarts: 13, ageSecs: 3 * 3600, ip: "10.42.1.23", node: "node-eu-1a-1", container: "gateway", image: "acme/payments-gateway:1.4.0" },
  { uid: "demo-pod-x2", name: "payments-db-0", namespace: "payments", status: "Running", ready: "2/2", restarts: 0, ageSecs: 40 * D, ip: "10.42.0.9", node: "node-eu-1a-1", owner: { kind: "StatefulSet", name: "payments-db" }, container: "db", image: "acme/payments-db:13.2", second: { name: "metrics", image: "acme/payments-db-exporter:1.1.0" } },
  { uid: "demo-pod-x6", name: "log-collector-x7q2d", namespace: "payments", status: "Running", ready: "0/1", restarts: 0, ageSecs: 2 * D, ip: "10.42.2.5", node: "node-c", owner: { kind: "DaemonSet", name: "log-collector" }, container: "collector", image: "acme/log-collector:2.0.3" },
  { uid: "demo-pod-x7", name: "log-collector-p9m4k", namespace: "payments", status: "Running", ready: "1/1", restarts: 0, ageSecs: 2 * D, ip: "10.42.0.12", node: "node-eu-1a-1", owner: { kind: "DaemonSet", name: "log-collector" }, container: "collector", image: "acme/log-collector:2.0.3" },
];

/** List-side corrections of the plain fixtures (pod name → override). */
const AGE_OVERRIDE: Readonly<Record<string, number>> = {
  // The describe fixture of the CrashLoopBackOff pod was created at anchor-2h.
  "checkout-api-7d9f8b6c4-x2k9p": 2 * 3600,
};
const IP_OVERRIDE: Readonly<Record<string, string>> = {
  "checkout-api-7d9f8b6c4-x2k9p": "10.42.3.17",
};
const OWNER_OVERRIDE: Readonly<Record<string, { kind: string; name: string }>> = {
  "db-migrate-28841120-s4d7f": { kind: "Job", name: "db-migrate-28841120" },
};

function dropLast(name: string, n: number): string {
  return name.split("-").slice(0, -n).join("-") || name;
}

function hostIpOf(node: string | null): string | null {
  if (node === null) return null;
  return NODE_IP[node] ?? `10.0.1.${10 + (nameHash(node) % 200)}`;
}

function stateOf(status: string, ready: boolean, ageSecs: number): ContainerStateInfo_Serialize {
  const startedAt = isoAgo(Math.max(0, ageSecs - 10));
  const base = { reason: null, message: null, exitCode: null, startedAt: null, finishedAt: null };
  if (ready || status === "Running" || status === "Terminating") return { ...base, state: "running", startedAt };
  if (status === "CrashLoopBackOff" || status === "BackOff") {
    return { ...base, state: "waiting", reason: "CrashLoopBackOff", message: "back-off 5m0s restarting failed container" };
  }
  if (status === "Completed") return { ...base, state: "terminated", reason: "Completed", exitCode: 0, startedAt, finishedAt: isoAgo(Math.max(0, ageSecs - 50)) };
  if (status === "Evicted") return { ...base, state: "terminated", reason: "Evicted", exitCode: 137, startedAt, finishedAt: isoAgo(Math.max(0, ageSecs - 50)) };
  if (status === "ContainerCreating") return { ...base, state: "waiting", reason: "ContainerCreating" };
  return { ...base, state: "waiting", reason: "PodInitializing" };
}

function envFor(namespace: string, first: boolean): EnvVarInfo[] {
  const env: EnvVarInfo[] = [
    { name: "LOG_LEVEL", from: { source: "value", value: "info", redacted: false } },
    { name: "POD_IP", from: { source: "fieldRef", path: "status.podIP" } },
  ];
  if (!first) return [env[0]];
  if (namespace === "checkout") env.push({ name: "DB_USER", from: { source: "secretKeyRef", name: "db-creds", key: "username" } });
  if (namespace === "payments") env.push({ name: "CONFIG_MODE", from: { source: "configMapKeyRef", name: "payments-config", key: "mode" } });
  return env;
}

function synthContainers(seed: Seed): ContainerDescribe_Serialize[] {
  const fixture = Object.hasOwn(MOCK_POD_CONTAINERS, seed.name) ? MOCK_POD_CONTAINERS[seed.name] : null;
  const [num, den] = seed.ready.split("/").map((n) => Number.parseInt(n, 10));
  const mainNames: string[] = fixture
    ? fixture.containers.filter((c) => c.kind === "main").map((c) => c.name)
    : seed.second
      ? [seed.container ?? "app", seed.second.name]
      : den === 2
        ? [seed.container ?? "app", "istio-proxy"]
        : [seed.container ?? "app"];
  const readyMains = fixture ? (seed.status === "Running" ? mainNames.length : num) : num;
  // The not-ready container (if any) carries the restarts; else the first one.
  const restartIdx = readyMains < mainNames.length ? readyMains : 0;
  return mainNames.map((name, i) => {
    const ready = i < readyMains;
    const state = stateOf(seed.status, ready, seed.ageSecs);
    const sidecar = name === "istio-proxy";
    const restarts = i === restartIdx ? seed.restarts : 0;
    const image = sidecar
      ? "docker.io/istio/proxyv2:1.22.0"
      : i > 0 && seed.second
        ? seed.second.image
        : (seed.image ?? "acme/checkout:2.14.1");
    return {
      name,
      kind: "main",
      image,
      ready,
      restartCount: restarts,
      state,
      lastState:
        restarts > 0 && state.state === "waiting"
          ? { state: "terminated", reason: "Error", message: null, exitCode: 1, startedAt: isoAgo(300), finishedAt: isoAgo(120) }
          : null,
      oomKilled: false,
      resources: sidecar
        ? { requests: [{ resource: "cpu", value: "10m" }], limits: [] }
        : { requests: [{ resource: "cpu", value: "100m" }, { resource: "memory", value: "128Mi" }], limits: [{ resource: "memory", value: "256Mi" }] },
      ports: sidecar || i > 0 ? [] : [{ name: "http", containerPort: 8080, protocol: "TCP" }],
      env: sidecar ? [] : envFor(seed.namespace, i === 0),
      envFrom: [],
    };
  });
}

function synthDescribe(seed: Seed, owner: { kind: string; name: string }, app: string): PodDescribe_Serialize {
  const containers = synthContainers(seed);
  const allReady = containers.every((c) => c.ready);
  const unready = containers.filter((c) => !c.ready).map((c) => c.name);
  const labels =
    owner.kind === "ReplicaSet"
      ? [{ key: "app", value: app }, { key: "pod-template-hash", value: owner.name.split("-").slice(-1)[0] }]
      : [{ key: "app", value: app }];
  return {
    name: seed.name,
    namespace: seed.namespace,
    status: seed.status,
    phase: PHASE[seed.status] ?? "Running",
    node: seed.node,
    podIp: seed.ip,
    hostIp: hostIpOf(seed.node),
    qosClass: "Burstable",
    serviceAccount: app,
    priorityClass: null,
    controlledBy: { kind: owner.kind, name: owner.name },
    createdAt: isoAgo(seed.ageSecs),
    labels,
    annotations: [],
    lastAppliedBytes: null,
    conditions: [
      {
        type: "Ready",
        status: allReady ? "True" : "False",
        reason: allReady ? null : "ContainersNotReady",
        message: allReady ? null : `containers with unready status: [${unready.join(", ")}]`,
        lastTransition: isoAgo(Math.min(seed.ageSecs, 600)),
      },
      {
        type: "PodScheduled",
        status: seed.node === null ? "False" : "True",
        reason: seed.node === null ? "Unschedulable" : null,
        message: null,
        lastTransition: isoAgo(seed.ageSecs),
      },
    ],
    containers,
    truncated: false,
  };
}

function build(seed: Seed): DemoPod {
  const ageSecs = AGE_OVERRIDE[seed.name] ?? seed.ageSecs;
  const ip = IP_OVERRIDE[seed.name] ?? seed.ip;
  const owner = seed.owner ?? OWNER_OVERRIDE[seed.name] ?? { kind: "ReplicaSet", name: dropLast(seed.name, 1) };
  const app = owner.kind === "ReplicaSet" ? dropLast(seed.name, 2) : owner.kind === "Job" ? dropLast(owner.name, 1) : owner.name;
  const fixture = Object.hasOwn(MOCK_POD_DESCRIBE, seed.name) ? structuredClone(MOCK_POD_DESCRIBE[seed.name]) : null;
  const describe = fixture ?? synthDescribe({ ...seed, ageSecs, ip }, owner, app);
  if (fixture !== null) {
    fixture.podIp = ip;
    fixture.createdAt = isoAgo(ageSecs);
  }
  return { uid: seed.uid, name: seed.name, namespace: seed.namespace, node: seed.node, ageSecs, owner, app, describe };
}

const MOCK_SEEDS: Seed[] = MOCK_PODS.map((p, i) => ({
  uid: `demo-pod-${i + 1}`,
  name: p.name,
  namespace: p.namespace,
  status: p.status,
  ready: p.ready,
  restarts: p.restarts,
  ageSecs: p.ageSecs ?? 0,
  ip: p.ip,
  node: p.node,
}));

/** The model (static; callers treat it as read-only and clone what they return). */
const PODS: readonly DemoPod[] = [...MOCK_SEEDS, ...EXTRA_SEEDS].map(build);

/** Every demo pod (`MOCK_PODS` order first, then the demo additions). */
export function demoPods(): readonly DemoPod[] {
  return PODS;
}

export function findDemoPod(namespace: string, name: string): DemoPod | undefined {
  return PODS.find((p) => p.namespace === namespace && p.name === name);
}

/** "ready/total" over the MAIN containers of the describe. */
export function demoPodReady(p: DemoPod): string {
  const main = p.describe.containers.filter((c) => c.kind === "main");
  return `${main.filter((c) => c.ready).length}/${main.length}`;
}

function restartsOf(p: DemoPod): number {
  return p.describe.containers.filter((c) => c.kind === "main").reduce((n, c) => n + c.restartCount, 0);
}

/** `listPods` rows (Ready and IP derive from the model). */
export function demoPodListRows(): PodRow_Serialize[] {
  return PODS.map((p) => ({
    name: p.name,
    namespace: p.namespace,
    ready: demoPodReady(p),
    status: p.describe.status,
    restarts: restartsOf(p),
    ageSecs: p.ageSecs,
    ip: p.describe.podIp,
    node: p.node,
  }));
}

/** Rows of the generic `v1/pods` table (columns: Name, Ready, Status, Restarts, Age). */
export function demoPodTableRows(): TableRow_Serialize[] {
  return PODS.map((p) =>
    row(p.name, p.namespace, p.uid, [p.name, demoPodReady(p), p.describe.status, String(restartsOf(p)), ageText(p.ageSecs)], p.ageSecs),
  );
}

export function demoPodDescribe(namespace: string, name: string): PodDescribe_Serialize | null {
  const p = findDemoPod(namespace, name);
  return p === undefined ? null : structuredClone(p.describe);
}

export function demoPodContainers(namespace: string, name: string): PodContainers_Serialize | null {
  const p = findDemoPod(namespace, name);
  if (p === undefined) return null;
  const containers = p.describe.containers.map((c) => ({ name: c.name, kind: c.kind, restartCount: c.restartCount }));
  const fixture = Object.hasOwn(MOCK_POD_CONTAINERS, name) ? MOCK_POD_CONTAINERS[name].defaultContainer : null;
  const first = containers.find((c) => c.kind === "main");
  return { containers, defaultContainer: fixture ?? first?.name ?? null };
}

/** Pod spec (volumes/probes/scheduling) with containers taken from the model. */
export function demoPodSpec(namespace: string, name: string): PodSpecDescribe_Serialize | null {
  const p = findDemoPod(namespace, name);
  if (p === undefined) return null;
  const base: PodSpecDescribe_Serialize = structuredClone(Object.hasOwn(MOCK_POD_SPEC, name) ? MOCK_POD_SPEC[name] : EMPTY_POD_SPEC);
  const byName = new Map(base.containers.map((c) => [c.name, c]));
  base.containers = p.describe.containers.map(
    (c): ContainerSpecInfo_Serialize =>
      byName.get(c.name) ?? { name: c.name, kind: c.kind, mounts: [], liveness: null, readiness: null, startup: null },
  );
  return base;
}

function event(
  type: "Normal" | "Warning",
  reason: string,
  message: string,
  count: number,
  source: string,
  fieldPath: string | null,
  agoSecs: number,
  firstAgoSecs: number,
): KubeEvent_Serialize {
  return { type, reason, message, count, source, fieldPath, firstSeen: isoAgo(firstAgoSecs), lastSeen: isoAgo(agoSecs), ageSecs: agoSecs, firstAgeSecs: firstAgoSecs };
}

/** Pod events, newest first; the CrashLoopBackOff fixture pod keeps its pinned list. */
export function demoPodEvents(namespace: string, name: string): ResourceEvents_Serialize | null {
  const p = findDemoPod(namespace, name);
  if (p === undefined) return null;
  if (Object.hasOwn(MOCK_POD_EVENTS, name)) return structuredClone(MOCK_POD_EVENTS[name]);
  const kubelet = `kubelet, ${p.node ?? "unknown"}`;
  const main = p.describe.containers.find((c) => c.kind === "main");
  const field = main ? `spec.containers{${main.name}}` : null;
  const events: KubeEvent_Serialize[] = [];
  const status = p.describe.status;
  if (status === "CrashLoopBackOff" || status === "BackOff") {
    events.push(event("Warning", "BackOff", `Back-off restarting failed container ${main?.name ?? "app"} in pod ${p.name}_${p.namespace}`, 52, kubelet, field, 60, Math.max(60, p.ageSecs - 30)));
  }
  if (status === "Evicted") {
    events.push(event("Warning", "Evicted", "The node was low on resource: ephemeral-storage.", 1, kubelet, null, Math.max(0, p.ageSecs - 60), Math.max(0, p.ageSecs - 60)));
  }
  if (p.node === null && status === "Pending") {
    events.push(event("Warning", "FailedScheduling", "0/3 nodes are available: 1 node(s) were unschedulable, 2 Insufficient cpu.", 4, "default-scheduler", null, 120, Math.max(120, p.ageSecs)));
  }
  if (p.node !== null && main !== undefined) {
    events.push(event("Normal", "Started", `Started container ${main.name}`, 1, kubelet, field, Math.max(0, p.ageSecs - 10), Math.max(0, p.ageSecs - 10)));
    events.push(event("Normal", "Pulled", `Container image "${main.image}" already present on machine`, 1, kubelet, field, Math.max(0, p.ageSecs - 12), Math.max(0, p.ageSecs - 12)));
    events.push(event("Normal", "Scheduled", `Successfully assigned ${p.namespace}/${p.name} to ${p.node}`, 1, "default-scheduler", null, p.ageSecs, p.ageSecs));
  }
  events.sort((a, b) => (a.ageSecs ?? 0) - (b.ageSecs ?? 0));
  return { events, truncated: false };
}

function envRow(c: ContainerDescribe_Serialize, v: EnvVarInfo, podIp: string | null, podName: string): EnvVarRow {
  const from = v.from;
  switch (from.source) {
    case "value":
      return from.redacted
        ? { name: v.name, source: { type: "literal" }, value: { type: "redacted" } }
        : { name: v.name, source: { type: "literal" }, value: { type: "value", value: from.value, truncated: false } };
    case "secretKeyRef":
      return { name: v.name, source: { type: "secretKey", object: from.name, key: from.key, optional: false }, value: { type: "masked", byteLen: 12, binary: false } };
    case "configMapKeyRef":
      return { name: v.name, source: { type: "configMapKey", object: from.name, key: from.key, optional: false }, value: { type: "value", value: `demo-${from.key}`, truncated: false } };
    case "fieldRef":
      return {
        name: v.name,
        source: { type: "field", path: from.path },
        value: { type: "value", value: from.path === "status.podIP" ? (podIp ?? "") : from.path === "metadata.name" ? podName : "demo", truncated: false },
      };
    case "resourceFieldRef":
      return { name: v.name, source: { type: "resourceField", resource: from.resource, container: c.name }, value: { type: "value", value: "512Mi", truncated: false } };
    default:
      return { name: v.name, source: { type: "literal" }, value: { type: "unresolved" } };
  }
}

/**
 * Effective environment of one pod: containers and vars come from the model's
 * describe; Secret refs are ALWAYS masked (values only via the existing reveal).
 */
export function demoPodEnv(namespace: string, name: string): PodEnvironment_Serialize | null {
  const p = findDemoPod(namespace, name);
  if (p === undefined) return null;
  const containers: ContainerEnv[] = p.describe.containers.map((c) => {
    const vars = c.env.map((v) => envRow(c, v, p.describe.podIp, p.name));
    for (const f of c.envFrom) {
      if (f.kind === "secret") {
        vars.push({ name: "API_KEY", source: { type: "envFrom", kind: "secret", object: f.name, key: "API_KEY", prefix: f.prefix ?? "", optional: false }, value: { type: "masked", byteLen: 16, binary: false } });
      }
    }
    return { container: c.name, kind: c.kind === "main" ? "main" : "init", vars, envFromIssues: [] };
  });
  const spec = demoPodSpec(namespace, name);
  const volumes = new Map((spec?.volumes ?? []).map((v) => [v.name, v.source]));
  const mounts: ConfigMount_Serialize[] = [];
  for (const sc of spec?.containers ?? []) {
    for (const m of sc.mounts) {
      const src = volumes.get(m.name);
      if (src?.type === "configMap") mounts.push({ container: sc.name, mountPath: m.mountPath, subPath: m.subPath, volume: m.name, kind: "configMap", object: src.name ?? "", readOnly: m.readOnly });
      if (src?.type === "secret") mounts.push({ container: sc.name, mountPath: m.mountPath, subPath: m.subPath, volume: m.name, kind: "secret", object: src.secretName ?? "", readOnly: m.readOnly });
    }
  }
  return { containers, mounts, truncated: false };
}

function milli(q: string | undefined): number | null {
  if (q === undefined) return null;
  if (q.endsWith("m")) return Number.parseInt(q, 10);
  const n = Number.parseFloat(q);
  return Number.isFinite(n) ? Math.round(n * 1000) : null;
}

function bytes(q: string | undefined): number | null {
  if (q === undefined) return null;
  const n = Number.parseInt(q, 10);
  if (!Number.isFinite(n)) return null;
  return q.endsWith("Gi") ? n * 1024 * MI : q.endsWith("Mi") ? n * MI : n;
}

function pct(used: number | null, of: number | null): number | null {
  return used === null || of === null || of === 0 ? null : Math.round((used / of) * 100);
}

/** Pod usage: fixture figures when pinned, else deterministic fakes for running pods. */
export function demoPodUsage(namespace: string, name: string): PodUsage_Serialize | null {
  const p = findDemoPod(namespace, name);
  if (p === undefined) return null;
  const main = p.describe.containers.filter((c) => c.kind === "main");
  const running = main.length > 0 && main.every((c) => c.state.state === "running");
  if (!running) {
    return {
      namespace,
      name,
      source: "metricsServer",
      sample: { state: "unavailable", reason: "podTooNew", hint: MOCK_METRICS_HINT },
      containers: main.map((c) => ({ name: c.name, role: "main", figures: structuredClone(EMPTY_FIGURES) })),
      total: structuredClone(EMPTY_FIGURES),
      truncated: false,
    };
  }
  const pinned = Object.hasOwn(MOCK_POD_USAGE, name) ? MOCK_POD_USAGE[name] : null;
  if (pinned !== null && pinned.containers.map((c) => c.name).join() === main.map((c) => c.name).join()) return structuredClone(pinned);
  const h = nameHash(name);
  const figures = (c: ContainerDescribe_Serialize, i: number): UsageFigures_Serialize => {
    const req = (r: string): string | undefined => c.resources.requests.find((q) => q.resource === r)?.value;
    const lim = (r: string): string | undefined => c.resources.limits.find((q) => q.resource === r)?.value;
    const usage = { cpuMillis: 20 + ((h + i * 17) % 80), memoryBytes: (48 + ((h + i * 13) % 64)) * MI };
    const requests = { cpuMillis: milli(req("cpu")), memoryBytes: bytes(req("memory")) };
    const limits = { cpuMillis: milli(lim("cpu")), memoryBytes: bytes(lim("memory")) };
    return {
      usage,
      requests,
      limits,
      pctOfRequest: { cpu: pct(usage.cpuMillis, requests.cpuMillis), memory: pct(usage.memoryBytes, requests.memoryBytes) },
      pctOfLimit: { cpu: pct(usage.cpuMillis, limits.cpuMillis), memory: pct(usage.memoryBytes, limits.memoryBytes) },
    };
  };
  const per = main.map((c, i) => ({ name: c.name, role: c.name === "istio-proxy" ? ("sidecar" as const) : ("main" as const), figures: figures(c, i) }));
  const sum = (pick: (f: UsageFigures_Serialize) => number | null): number => per.reduce((n, c) => n + (pick(c.figures) ?? 0), 0);
  const usage = { cpuMillis: sum((f) => f.usage.cpuMillis), memoryBytes: sum((f) => f.usage.memoryBytes) };
  const requests = { cpuMillis: sum((f) => f.requests.cpuMillis), memoryBytes: sum((f) => f.requests.memoryBytes) };
  const limits = { cpuMillis: null, memoryBytes: sum((f) => f.limits.memoryBytes) || null };
  return {
    namespace,
    name,
    source: "metricsServer",
    sample: { state: "available", timestamp: isoAgo(20), windowSecs: 30, ageSecs: 12 },
    containers: per,
    total: {
      usage,
      requests,
      limits,
      pctOfRequest: { cpu: pct(usage.cpuMillis, requests.cpuMillis), memory: pct(usage.memoryBytes, requests.memoryBytes) },
      pctOfLimit: { cpu: null, memory: pct(usage.memoryBytes, limits.memoryBytes) },
    },
    truncated: false,
  };
}

function quantities(list: ReadonlyArray<{ resource: string; value: string }>): Record<string, string> {
  return Object.fromEntries(list.map((q) => [q.resource, q.value]));
}

const OWNER_API: Readonly<Record<string, string>> = { Job: "batch/v1" };

/**
 * Raw `v1/pods` manifest derived from the model: containers/initContainers,
 * images, `status.podIP`, labels and the controller `ownerReferences`
 * (Pod -> ReplicaSet, not the 21-2d Deployment shortcut). `base` supplies the
 * row metadata (name/namespace/uid/creationTimestamp).
 */
export function demoPodDoc(p: DemoPod, base: DemoDoc): DemoDoc {
  const meta = typeof base.metadata === "object" && base.metadata !== null && !Array.isArray(base.metadata) ? base.metadata : {};
  const container = (c: ContainerDescribe_Serialize): DemoDoc => ({
    name: c.name,
    image: c.image,
    ...(c.ports.length > 0 ? { ports: c.ports.map((q) => ({ name: q.name ?? undefined, containerPort: q.containerPort, protocol: q.protocol })) } : {}),
    resources: { requests: quantities(c.resources.requests), ...(c.resources.limits.length > 0 ? { limits: quantities(c.resources.limits) } : {}) },
  });
  const status = (c: ContainerDescribe_Serialize): DemoDoc => ({ name: c.name, image: c.image, ready: c.ready, restartCount: c.restartCount });
  const main = p.describe.containers.filter((c) => c.kind === "main");
  const init = p.describe.containers.filter((c) => c.kind === "init");
  return {
    metadata: {
      ...meta,
      labels: Object.fromEntries(p.describe.labels.map((l) => [l.key, l.value])),
      ownerReferences: [{ apiVersion: OWNER_API[p.owner.kind] ?? "apps/v1", kind: p.owner.kind, name: p.owner.name, uid: `demo-owner-${p.owner.name}`, controller: true }],
    },
    spec: {
      ...(p.node !== null ? { nodeName: p.node } : {}),
      ...(p.describe.serviceAccount !== null ? { serviceAccountName: p.describe.serviceAccount } : {}),
      containers: main.map(container),
      ...(init.length > 0 ? { initContainers: init.map(container) } : {}),
    },
    status: {
      phase: p.describe.phase,
      ...(p.describe.podIp !== null ? { podIP: p.describe.podIp } : {}),
      ...(p.describe.hostIp !== null ? { hostIP: p.describe.hostIp } : {}),
      containerStatuses: main.map(status),
      ...(init.length > 0 ? { initContainerStatuses: init.map(status) } : {}),
    },
  };
}
