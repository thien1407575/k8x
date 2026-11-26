/**
 * CS-54 D7 — demo success paths for the write adapters (Zone C, UI only).
 *
 * Everything here is simulated and in memory: nothing reaches a cluster, the
 * disk or the environment, and nothing is logged. Callers gate every entry on
 * `isDemoMode()` (api.ts) BEFORE the existing mock branch, so plain mock mode
 * and Tauri builds never get here. A "success" changes no table or manifest
 * (stateless by design, OQ-3); labelling lives in the terminal banner, the
 * `demo-pf-` forward ids and the 54-3 strip.
 *
 * Tickets (mutation, multi-doc apply, drain) share ONE map: single-use, 300 s
 * TTL, measured on an injectable monotonic clock (never `Date.now()`).
 */
import type {
  BatchApply_Serialize,
  BatchDryRun_Serialize,
  DocDryRunItem_Serialize,
  DrainEvent,
  DrainOptions_Serialize,
  DrainPlan_Serialize,
  DrainPodPlan,
  DrainSummary,
  IpcError,
  MutationAction,
  MutationDone,
  MutationPlan_Serialize,
  PodResult,
  PortForwardInfo_Serialize,
  RolloutHistory_Serialize,
  RolloutStatus,
  TerminalEvent_Serialize,
} from "../bindings";
import { gvrKey } from "../discovery/kinds";
import type { ResourceRef } from "../manifest/manifest";
import { demoShiftMs, rebaseIso } from "./demoClock";
import { demoServedTable } from "./demoMatrix";
import { demoDiscovery } from "./demo";
import { demoPods, findDemoPod } from "./demoPods";
import { isoAgo } from "./demoShared";

/** Seconds a ticket lives (`expiresInSecs`). */
export const DEMO_TICKET_TTL_SECS = 300;

// ---- clock + ticket map ------------------------------------------------------

let clock: () => number = () => performance.now();

/** Tests inject a fake monotonic clock (ms); `null` restores the real one. */
export function setDemoWritesClock(fn: (() => number) | null): void {
  clock = fn ?? (() => performance.now());
}

type Ticket =
  | { kind: "mutation"; expiresAt: number; plan: MutationPlan_Serialize }
  | { kind: "apply"; expiresAt: number; docs: DocDryRunItem_Serialize[] }
  | { kind: "drain"; expiresAt: number; plan: DrainPlan_Serialize };

const tickets = new Map<string, Ticket>();
let ticketSeq = 0;
let forwardSeq = 0;
let terminalSeq = 0;
const forwards = new Map<string, PortForwardInfo_Serialize>();

/** Drop every ticket and forward (tests). */
export function resetDemoWrites(): void {
  tickets.clear();
  forwards.clear();
  ticketSeq = 0;
  forwardSeq = 0;
  terminalSeq = 0;
}

function issue(make: (expiresAt: number) => Ticket): string {
  ticketSeq += 1;
  const id = `demo-ticket-${ticketSeq}`;
  tickets.set(id, make(clock() + DEMO_TICKET_TTL_SECS * 1000));
  return id;
}

const TICKET_GONE: IpcError = { kind: "invalid", message: "confirm ticket not found or already used" };

/** Remove and return a live ticket of `kind`; unknown, spent, expired or wrong-kind ⇒ rejects. */
function take<K extends Ticket["kind"]>(id: string, kind: K): Extract<Ticket, { kind: K }> {
  const t = tickets.get(id);
  if (t === undefined) throw TICKET_GONE;
  tickets.delete(id); // single use, even when it turns out to be expired
  if (t.kind !== kind || clock() > t.expiresAt) throw TICKET_GONE;
  return t as Extract<Ticket, { kind: K }>;
}

// ---- demo objects ------------------------------------------------------------

function notFound(what: string): IpcError {
  return { kind: "k8s", code: 404, reason: "NotFound", hint: `${what} was not found in the demo data.` };
}

function invalid(message: string): IpcError {
  return { kind: "invalid", message };
}

type Found = { kind: string; namespaced: boolean; cells: readonly (string | null)[] };

/** The demo row a target names (pods from the pod model), or `null`. */
function findObject(target: ResourceRef): Found | null {
  const info = demoDiscovery().resources.find(
    (r) => r.group === target.group && r.version === target.version && r.resource === target.resource,
  );
  if (info === undefined) return null;
  const table = demoServedTable(gvrKey(target));
  const found = table?.rows.find(
    (r) => r.name === target.name && (info.namespaced ? r.namespace === target.namespace : true),
  );
  if (found === undefined) return null;
  return { kind: info.kind, namespaced: info.namespaced, cells: found.cells };
}

/** Desired replicas from a `ready/desired` or plain count cell (column 1), else `null`. */
function desiredReplicas(cells: readonly (string | null)[]): number | null {
  const cell = cells[1] ?? "";
  const m = /^(?:\d+\/)?(\d+)$/.exec(cell);
  return m?.[1] === undefined ? null : Number(m[1]);
}

const SCALABLE: ReadonlySet<string> = new Set(["deployments", "statefulsets", "replicasets"]);
const RESTARTABLE: ReadonlySet<string> = new Set(["deployments", "statefulsets", "daemonsets"]);

function isNodeTarget(t: ResourceRef): boolean {
  return t.group === "" && t.version === "v1" && t.resource === "nodes" && (t.namespace === null || t.namespace === "");
}

function checkAction(target: ResourceRef, action: MutationAction): void {
  const appsV1 = target.group === "apps" && target.version === "v1";
  switch (action.type) {
    case "cordon":
    case "uncordon":
      if (!isNodeTarget(target)) throw invalid("cordon and uncordon apply to nodes only");
      return;
    case "scale":
      if (!appsV1 || !SCALABLE.has(target.resource)) throw invalid("this kind cannot be scaled");
      if (!Number.isInteger(action.replicas) || action.replicas < 0 || action.replicas > 1000) {
        throw invalid("replicas must be between 0 and 1000");
      }
      return;
    case "restart":
    case "undo":
      if (!appsV1 || !RESTARTABLE.has(target.resource)) throw invalid("this kind has no rollout");
      return;
    case "forceDelete":
      if (!(target.group === "" && target.resource === "pods")) throw invalid("force delete applies to pods only");
      return;
    case "delete":
      return;
  }
}

// ---- mutation ----------------------------------------------------------------

/** Plan for a demo object; a non-demo target is a not-found error, never needs-desktop. */
export function demoPrepareMutation(args: {
  clusterId: string;
  target: ResourceRef;
  action: MutationAction;
}): MutationPlan_Serialize {
  const { target, action } = args;
  const obj = findObject(target);
  if (obj === null) throw notFound(`${target.resource}/${target.name}`);
  checkAction(target, action);
  const pod = target.resource === "pods" ? findDemoPod(target.namespace ?? "", target.name) : undefined;
  const plan: Omit<MutationPlan_Serialize, "confirmId"> = {
    action,
    kind: obj.kind,
    namespace: target.namespace ?? "",
    name: target.name,
    controller: pod === undefined ? null : { kind: pod.owner.kind, name: pod.owner.name },
    currentReplicas: SCALABLE.has(target.resource) ? desiredReplicas(obj.cells) : null,
    terminating: false,
    expiresInSecs: DEMO_TICKET_TTL_SECS,
  };
  const confirmId = issue((expiresAt) => ({ kind: "mutation", expiresAt, plan: { ...plan, confirmId: "" } }));
  return { ...plan, confirmId };
}

/** Execute exactly what the ticket holds; the ticket is spent. */
export function demoExecuteMutation(args: { clusterId: string; confirmId: string }): MutationDone {
  const { plan } = take(args.confirmId, "mutation");
  return { action: plan.action, namespace: plan.namespace, name: plan.name };
}

// ---- multi-document dry-run / apply -------------------------------------------

type ParsedDoc = { apiVersion: string | null; kind: string | null; name: string | null; namespace: string | null };

function unquote(v: string): string {
  const t = v.trim();
  return t.length >= 2 && (t.startsWith('"') || t.startsWith("'")) && t.endsWith(t[0] ?? "") ? t.slice(1, -1) : t;
}

/** Minimal top-level reader: apiVersion, kind, metadata.name / metadata.namespace. No YAML parser. */
function parseDoc(lines: readonly string[]): ParsedDoc {
  const out: ParsedDoc = { apiVersion: null, kind: null, name: null, namespace: null };
  let inMeta = false;
  for (const line of lines) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      inMeta = /^metadata:\s*$/.test(line);
      const m = /^(apiVersion|kind):\s*(.*)$/.exec(line);
      if (m?.[1] === "apiVersion") out.apiVersion = unquote(m[2] ?? "") || null;
      if (m?.[1] === "kind") out.kind = unquote(m[2] ?? "") || null;
      continue;
    }
    if (!inMeta) continue;
    const m = /^(?: {2}|\t)(name|namespace):\s*(.*)$/.exec(line);
    if (m?.[1] === "name") out.name = unquote(m[2] ?? "") || null;
    if (m?.[1] === "namespace") out.namespace = unquote(m[2] ?? "") || null;
  }
  return out;
}

function docItem(index: number, startLine: number, doc: ParsedDoc, defaultNamespace: string): DocDryRunItem_Serialize {
  const base = { index, startLine, kind: doc.kind, name: doc.name, namespace: doc.namespace };
  if (doc.apiVersion === null) return { ...base, outcome: { state: "invalid", reason: "missingApiVersion" } };
  if (doc.kind === null) return { ...base, outcome: { state: "invalid", reason: "missingKind" } };
  if (doc.name === null) return { ...base, outcome: { state: "invalid", reason: "missingName" } };
  if (doc.kind === "Secret" && doc.apiVersion === "v1") {
    return { ...base, outcome: { state: "refused", reason: "secret" } };
  }
  const info = demoDiscovery().resources.find((r) => {
    const av = r.group === "" ? r.version : `${r.group}/${r.version}`;
    return r.kind === doc.kind && av === doc.apiVersion;
  });
  if (info === undefined) return { ...base, outcome: { state: "invalid", reason: "unknownKind" } };
  if (!info.namespaced && doc.namespace !== null) {
    return { ...base, outcome: { state: "invalid", reason: "clusterScopedHasNamespace" } };
  }
  const namespace = info.namespaced ? (doc.namespace ?? defaultNamespace) : null;
  const exists = findObject({
    group: info.group,
    version: info.version,
    resource: info.resource,
    namespace,
    name: doc.name,
  });
  return { ...base, namespace, outcome: { state: "ready", changed: true, created: exists === null } };
}

/** Split on `---` lines; a document with only blanks/comments is skipped. */
export function demoManifestDryRun(request: {
  clusterId: string;
  text: string;
  defaultNamespace: string;
  force: boolean;
}): BatchDryRun_Serialize {
  const lines = request.text.split(/\r?\n/);
  const chunks: { start: number; lines: string[] }[] = [{ start: 1, lines: [] }];
  lines.forEach((line, i) => {
    if (/^---\s*$/.test(line)) chunks.push({ start: i + 2, lines: [] });
    else chunks[chunks.length - 1]?.lines.push(line);
  });
  const documents: DocDryRunItem_Serialize[] = [];
  for (const chunk of chunks) {
    const meaningful = chunk.lines.some((l) => l.trim() !== "" && !l.trimStart().startsWith("#"));
    if (!meaningful) continue;
    documents.push(docItem(documents.length, chunk.start, parseDoc(chunk.lines), request.defaultNamespace));
  }
  const canApply = documents.length > 0 && documents.every((d) => d.outcome.state === "ready");
  const confirmId = canApply ? issue((expiresAt) => ({ kind: "apply", expiresAt, docs: documents })) : null;
  return { documents, canApply, confirmId, force: request.force };
}

/** Apply exactly the reviewed documents; one-shot. */
export function demoManifestApply(request: { clusterId: string; confirmId: string }): BatchApply_Serialize {
  const { docs } = take(request.confirmId, "apply");
  return {
    documents: docs.map((d) => ({
      index: d.index,
      kind: d.kind ?? null,
      name: d.name ?? null,
      namespace: d.namespace ?? null,
      outcome: { state: "applied" },
    })),
    applied: docs.length,
    failed: 0,
  };
}

// ---- port-forward --------------------------------------------------------------

/** A simulated forward on `127.0.0.1`; `onEnded` is never called by the demo. */
export function demoStartPortForward(args: {
  clusterId: string;
  namespace: string;
  pod: string;
  remotePort: number;
  localPort: number;
}): { info: PortForwardInfo_Serialize; stop: () => Promise<void> } {
  forwardSeq += 1;
  const localPort = args.localPort > 0 ? args.localPort : 18080 + forwardSeq;
  const info: PortForwardInfo_Serialize = {
    forwardId: `demo-pf-${forwardSeq}`,
    clusterId: args.clusterId,
    namespace: args.namespace,
    pod: args.pod,
    remotePort: args.remotePort,
    localPort,
    localAddress: `127.0.0.1:${localPort}`,
    activeConnections: 0,
    totalConnections: 0,
    rejectedConnections: 0,
    connectionErrors: 0,
    bytesToPod: 0,
    bytesFromPod: 0,
  };
  forwards.set(info.forwardId, info);
  return { info, stop: () => Promise.resolve(demoStopPortForward(info.forwardId)) };
}

/** Idempotent; unknown ids are a no-op. */
export function demoStopPortForward(forwardId: string): void {
  forwards.delete(forwardId);
}

export function demoListPortForwards(): PortForwardInfo_Serialize[] {
  return [...forwards.values()].map((f) => ({ ...f }));
}

// ---- terminal / pod exec ---------------------------------------------------------

export const DEMO_TERMINAL_BANNER = "[k8x demo] simulated terminal — nothing runs here";
const PROMPT = "$ ";

export type DemoShell = {
  sessionId: string;
  write(data: string): Promise<void>;
  close(): Promise<void>;
};

/**
 * Simulated shell: prints the banner and a prompt, echoes what is typed and
 * answers every submitted line with `demo: command not executed`. Reads and
 * runs nothing; `onOutput` gets text, `onExit` fires once on `close()`.
 */
export function demoShell(onOutput: (data: string) => void, onExit: () => void): DemoShell {
  terminalSeq += 1;
  let closed = false;
  const emit = (data: string): void => {
    if (!closed) onOutput(data);
  };
  setTimeout(() => emit(`${DEMO_TERMINAL_BANNER}\r\n${PROMPT}`), 0);
  return {
    sessionId: `demo-term-${terminalSeq}`,
    write: (data: string): Promise<void> => {
      let out = "";
      for (const ch of data) {
        if (ch === "\r" || ch === "\n") out += `\r\ndemo: command not executed\r\n${PROMPT}`;
        else if (ch === "\x7f") out += "\b \b";
        else out += ch;
      }
      emit(out);
      return Promise.resolve();
    },
    close: (): Promise<void> => {
      if (closed) return Promise.resolve();
      onExit(); // before the flag, so the exit is still delivered
      closed = true;
      return Promise.resolve();
    },
  };
}

/** `TerminalEvent` stream of a demo local terminal (`pin` applied, output, exit 0). */
export function demoTerminal(onEvent: (e: TerminalEvent_Serialize) => void): DemoShell {
  let seq = 0;
  onEvent({ type: "pin", seq: seq++, status: { state: "applied" } });
  const encoder = new TextEncoder();
  return demoShell(
    (data) => onEvent({ type: "output", seq: seq++, data, bytes: encoder.encode(data).length }),
    () => onEvent({ type: "exit", seq: seq++, code: 0 }),
  );
}

// ---- workload ops ---------------------------------------------------------------

const GATEWAY = { namespace: "payments", name: "payments-gateway" } as const;

function isGateway(target: ResourceRef): boolean {
  return target.namespace === GATEWAY.namespace && target.name === GATEWAY.name;
}

function requireRollout(target: ResourceRef): Found {
  const obj = findObject(target);
  if (obj === null) throw notFound(`${target.resource}/${target.name}`);
  return obj;
}

/** `payments-gateway` is stuck (ProgressDeadlineExceeded, 1/3 ready); everything else is healthy. */
export function demoRolloutStatus(target: ResourceRef): RolloutStatus {
  const obj = requireRollout(target);
  if (isGateway(target)) {
    return {
      phase: "stalled",
      message: "ProgressDeadlineExceeded: 1 of 3 updated replicas are available",
      generation: 7,
      observedGeneration: 7,
      desired: 3,
      updated: 3,
      ready: 1,
      available: 1,
    };
  }
  const desired = desiredReplicas(obj.cells) ?? 1;
  return {
    phase: "complete",
    message: `${obj.kind} successfully rolled out`,
    generation: 3,
    observedGeneration: 3,
    desired,
    updated: desired,
    ready: desired,
    available: desired,
  };
}

/** Newest first; the stuck gateway shows the bad 1.4.0 rollout on top of two good ones. */
export function demoRolloutHistory(target: ResourceRef): RolloutHistory_Serialize {
  requireRollout(target);
  const shift = demoShiftMs();
  const at = (secs: number): string => rebaseIso(isoAgo(secs), shift);
  const image = isGateway(target) ? "acme/payments-gateway" : `acme/${target.name}`;
  const revs: [number, string, string | null, number][] = [
    [3, "1.4.0", "Roll out 1.4.0", 3 * 3600],
    [2, "1.3.2", "Roll out 1.3.2", 9 * 86400],
    [1, "1.3.0", null, 30 * 86400],
  ];
  return {
    revisions: revs.map(([revision, tag, changeCause, secs]) => ({
      revision,
      created: at(secs),
      images: [`${image}:${tag}`],
      changeCause,
      current: revision === 3,
    })),
    truncated: false,
  };
}

/**
 * Drain preview. Pods come from the demo pod model on that node: DaemonSet pods
 * are skipped, the rest are evicted. `node-eu-1a-1` is the Blocked variant:
 * `payments-db-0` uses emptyDir, so without "Delete emptyDir data" it blocks
 * the drain and the plan carries no ticket (real contract); with the option it
 * is evicted behind a PodDisruptionBudget that retries.
 */
export function demoPrepareDrain(args: {
  clusterId: string;
  node: string;
  options: DrainOptions_Serialize;
}): DrainPlan_Serialize {
  const node = findObject({ group: "", version: "v1", resource: "nodes", namespace: null, name: args.node });
  if (node === null) throw notFound(`nodes/${args.node}`);
  const pods: DrainPodPlan[] = demoPods()
    .filter((p) => p.node === args.node)
    .map((p): DrainPodPlan => {
      if (p.owner.kind === "DaemonSet") {
        return { namespace: p.namespace, name: p.name, disposition: "skipDaemonSet", pdb: "notChecked" };
      }
      if (p.name === "payments-db-0") {
        return args.options.deleteEmptydirData
          ? { namespace: p.namespace, name: p.name, disposition: "evict", pdb: "blocked" }
          : { namespace: p.namespace, name: p.name, disposition: "blockedEmptyDir", pdb: "notChecked" };
      }
      return { namespace: p.namespace, name: p.name, disposition: "evict", pdb: "allowed" };
    });
  const evictCount = pods.filter((p) => p.disposition === "evict").length;
  const blockedCount = pods.filter((p) => p.disposition.startsWith("blocked")).length;
  const plan: DrainPlan_Serialize = {
    drainId: null,
    node: args.node,
    alreadyCordoned: (node.cells[1] ?? "").includes("SchedulingDisabled"),
    pods,
    evictCount,
    skipCount: pods.length - evictCount - blockedCount,
    blockedCount,
    options: { ...args.options },
    expiresInSecs: DEMO_TICKET_TTL_SECS,
  };
  if (blockedCount > 0) return plan;
  const drainId = issue((expiresAt) => ({ kind: "drain", expiresAt, plan }));
  return { ...plan, drainId };
}

/** Run the reviewed drain: events in order, then the summary (also returned). */
export function demoExecuteDrain(
  args: { clusterId: string; drainId: string },
  onEvent: (event: DrainEvent) => void,
): DrainSummary {
  const { plan } = take(args.drainId, "drain");
  const evicting = plan.pods.filter((p) => p.disposition === "evict");
  onEvent({ kind: "started", total: evicting.length });
  onEvent({ kind: "cordoned" });
  const results: PodResult[] = [];
  for (const p of evicting) {
    const retries = p.pdb === "blocked" ? 2 : 0;
    for (let attempt = 1; attempt <= retries; attempt += 1) {
      onEvent({ kind: "podRetrying", namespace: p.namespace, name: p.name, attempt });
    }
    const result: PodResult = { namespace: p.namespace, name: p.name, outcome: "evicted", attempts: retries + 1 };
    results.push(result);
    onEvent({ kind: "podDone", result });
  }
  const summary: DrainSummary = { state: "completed", cordoned: true, results };
  onEvent({ kind: "finished", summary });
  return summary;
}
