/**
 * IPC adapter (CS-05) — the ONLY module allowed to talk to the Tauri backend
 * (DECISIONS #14, feature B13; it consumes the generated `bindings.ts`; the
 * single raw `@tauri-apps/api` import is `Channel` for CS-15 log sessions).
 * Exception (CS-10a design §8 Q9): `lib/terminal/ipc.ts` — also adapter
 * layer — owns the `terminal_*` commands and their `Channel`.
 * Components and `App.tsx` import from here only.
 *
 * Fixture/mock mode (B14): when not running inside Tauri (`pnpm dev` in a
 * plain browser, vitest) or when `VITE_K8X_MOCK` is set, every call resolves
 * from `mock-data.ts` immediately — no network, no backend, no real secrets
 * (design.md threat model; ipc-contract §8.7).
 *
 * Errors crossing IPC are tagged `IpcError` objects (camelCase) — rethrown
 * as-is so App can render message/hint verbatim (PRINCIPLES D7, feature §6).
 *
 * Note: `cluster_list` (B10) is deliberately NOT wrapped here — the CS-05 UI
 * does not consume it; it is proven via the devtools console (feature §4.4).
 */
import { Channel } from "@tauri-apps/api/core";
import {
  commands,
  events,
  type AppInfo,
  type ClusterConnectProgress_Serialize,
  type ClusterDto,
  type ConnectPhase,
  type ContainerInfo,
  type ContextInfo,
  type IpcError,
  type LogEvent_Deserialize,
  type LogEvent_Serialize,
  type LogLine_Serialize,
  type LogStatus,
  type LogsHandle,
  type MetricsListState,
  type MetricsSample_Serialize,
  type PodContainers_Serialize,
  type ContainerDescribe_Serialize,
  type ContainerStateInfo_Serialize,
  type EnvSource,
  type EnvVarInfo,
  type KeyValue,
  type PodDescribe_Serialize,
  type QosClass,
  type ResourceQuantity,
  type PodRow,
  type PodUsageList_Serialize,
  type PodUsageSummary_Serialize,
  type PodUsage_Serialize,
  type PortForwardEndReason,
  type PortForwardEvent,
  type PortForwardInfo,
  type ServerVersion,
  type PodDelta_Serialize,
  type UnavailableReason,
  type UsageFigures_Serialize,
  type WatchBatch_Serialize,
  type WatchHandle,
  type WatchPodsRequest_Deserialize,
  type WatchStatus,
} from "./bindings";
import {
  MOCK_APP_INFO,
  MOCK_CONTEXTS,
  MOCK_LOG_LINES,
  MOCK_POD_CONTAINERS,
  MOCK_POD_DESCRIBE,
  MOCK_PODS,
  MOCK_SERVER_VERSIONS,
} from "./mock-data";
import {
  EMPTY_FIGURES,
  MOCK_METRICS_HINT,
  MOCK_METRICS_UNAVAILABLE_CLUSTERS,
  MOCK_POD_USAGE,
} from "./metrics/fixtures";
// CS-08b-1 (separate statements on purpose: keeps the CS-17 import hunk apart).
import type { KubeEventType, KubeEvent_Serialize, ResourceEvents_Serialize } from "./bindings";
import { MOCK_POD_EVENTS } from "./inspect/events.fixtures";
import type { NodeUsageList_Serialize, NodeUsageSummary_Serialize } from "./bindings";
import type {
  HistoryRequest,
  PromDiscovery as PromDiscovery_,
  PromHistory_Serialize,
} from "./bindings";
import type {
  ApiResourceInfo,
  ClusterDiscovery,
  ResourceTablePage_Serialize,
  TableColumn,
  TableRow_Serialize,
} from "./bindings";
import {
  MOCK_DEFAULT_COLUMNS,
  MOCK_DISCOVERY,
  MOCK_DISCOVERY_CLUSTERS,
  MOCK_EXPIRED_HINT,
  MOCK_RESOURCE_NOT_FOUND_HINT,
} from "./discovery/fixtures";
import { gvrKey } from "./discovery/kinds";
// CS-21-0: demo fixtures are a SUPERSET of the CS-13a fixtures (same rows,
// order and columns for the pinned kinds; extra kinds/rows/namespaces added).
import { demoDiscovery, demoTable } from "./mock/demo";
import type {
  AffinitySummary,
  ContainerSpecInfo_Serialize,
  PodSpecDescribe_Serialize,
  ProbeHandler_Serialize,
  ProbeInfo_Serialize,
  ProjectedSourceInfo_Serialize,
  TolerationInfo_Serialize,
  VolumeInfo_Serialize,
  VolumeMountInfo_Serialize,
  VolumeSourceInfo_Serialize,
} from "./bindings";
import { EMPTY_POD_SPEC, MOCK_POD_SPEC } from "./inspect/podSpec.fixtures";
import type { ObjectView, ResourceRef as ObjectRefArg } from "./bindings";
// `demoDiscovery`/`gvrKey` are already imported by the CS-13a block above.
import { demoEvents } from "./mock/demo";
import { demoObjectView, demoServedObjectView } from "./mock/demoObject";
// CS-54: demo read path (one clock, one pod model, topology, matrix, helm).
import { demoShiftMs, rebaseDeep, rebaseRow } from "./mock/demoClock";
import { demoServedEvents, demoServedTable } from "./mock/demoMatrix";
import {
  demoPodContainers,
  demoPodDescribe,
  demoPodEvents,
  demoPodListRows,
  demoPodSpec,
  demoPodUsage,
} from "./mock/demoPods";
import { demoTopologyFor } from "./mock/demoTopology";
import { demoManifestApply, demoManifestDryRun } from "./mock/demoWrites";
import {
  demoHelmExecute,
  demoHelmHistory,
  demoHelmManifest,
  demoHelmPrepare,
  demoHelmReleases,
  demoHelmValues,
} from "./mock/demoHelm";
import type { SchemaGvr } from "./schema/schemaCache";
import type { KindSchemaWire } from "./schema/schemaEntry";
import type {
  BatchApply_Serialize,
  BatchDryRun_Serialize,
  MultiDocApplyRequest,
  MultiDocDryRunRequest,
  TopoKind,
  TopologyResult,
  TopologyRoot,
} from "./bindings";
import type {
  HelmExecuteResult,
  HelmHistoryResult,
  HelmManifestResult,
  HelmMutationRequest_Deserialize,
  HelmPrepareResult_Serialize,
  HelmReleasesResult,
  HelmUnavailableReason,
  HelmValuesResult,
  ReleaseRef,
  ValuesDetail,
} from "./bindings";

export type {
  AppInfo,
  ClusterDto,
  ConnectPhase,
  ContainerInfo,
  ContextInfo,
  IpcError,
  LogStatus,
  PodRow,
  ServerVersion,
  WatchStatus,
};
/** `cluster-connect-progress` payload as received by the UI (CS-18b). */
export type ConnectProgress = ClusterConnectProgress_Serialize;
/** `watch-batch` payload as received by the UI (Rust serializes it). */
export type WatchBatch = WatchBatch_Serialize;
export type PodDelta = PodDelta_Serialize;
/** One log line as received by the UI (CS-15; Rust serializes it). */
export type LogLine = LogLine_Serialize;
/** One message of a log session Channel (CS-15). */
export type LogEvent = LogEvent_Serialize;
/** Container picker data (CS-15). */
export type PodContainers = PodContainers_Serialize;
/** Inspector payload (CS-08a; Rust serializes it). */
export type PodDescribe = PodDescribe_Serialize;
export type ContainerDescribe = ContainerDescribe_Serialize;
export type ContainerStateInfo = ContainerStateInfo_Serialize;
export type { EnvSource, EnvVarInfo, KeyValue, QosClass, ResourceQuantity };

/** True when running inside the Tauri webview. */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Fixture mode (B14, design.md frozen): `!isTauri() || VITE_K8X_MOCK`.
 * Only the explicit values "1"/"true" enable it, so `VITE_K8X_MOCK=0|false`
 * never silently swaps a real Tauri build onto fixtures (security-reviewer L3).
 */
export function isMockMode(): boolean {
  const flag = String(import.meta.env.VITE_K8X_MOCK ?? "").toLowerCase();
  return !isTauri() || flag === "1" || flag === "true";
}

/**
 * CS-54 D1: `isMockMode()` AND `VITE_K8X_DEMO` exactly `"1"`/`"true"`
 * (case-sensitive, no trim). False in a Tauri build without `VITE_K8X_MOCK`,
 * so a real build can never reach a demo branch. Every demo branch sits BEFORE
 * the existing mock branch of its adapter.
 */
export function isDemoMode(): boolean {
  const flag = import.meta.env.VITE_K8X_DEMO;
  return isMockMode() && (flag === "1" || flag === "true");
}

/** CS-54 D8: demo contexts — non-prod `kiri-dev` (current) + `kind-k8x-test`; no `prod-eu-west`. */
const DEMO_CONTEXTS: ContextInfo[] = [
  {
    name: "kiri-dev",
    current: true,
    cluster: "kiri-dev",
    server: "https://api.kiri-dev.example.com",
    namespace: null,
    user: "kiri-dev-admin",
  },
  ...MOCK_CONTEXTS.filter((c) => c.name === "kind-k8x-test").map((c) => ({ ...c, current: false })),
];

/** API versions of the demo contexts (overlay: `MOCK_SERVER_VERSIONS` stays pinned). */
const DEMO_SERVER_VERSIONS: Readonly<Record<string, string>> = {
  "kiri-dev": "v1.33.12",
  "kind-k8x-test": "v1.33.12",
};

/** Demo cluster ids resolve like `kind-k8x-test` does today (D8). */
function isDemoCluster(clusterId: string): boolean {
  return DEMO_CONTEXTS.some((c) => c.name === clusterId);
}

/** Unwrap the tauri-specta `typedError` result; rethrow `IpcError` as-is. */
async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: IpcError }>,
): Promise<T> {
  const settled = await result;
  if (settled.status === "error") {
    // The IpcError object IS the wire contract the UI renders (kind, code,
    // reason, hint, message) — wrapping it in an `Error` would lose the typed
    // shape App's wording catalog (feature §6) switches on. Rethrow as-is.
    throw settled.error;
  }
  return settled.data;
}

/** Static app metadata — statusbar version (ui-ux §1.1). */
export async function appInfo(): Promise<AppInfo> {
  if (isMockMode()) return { ...MOCK_APP_INFO };
  return commands.appInfo();
}

/** List kubeconfig contexts (merged KUBECONFIG, kubectl parity — B7). */
export async function listContexts(): Promise<ContextInfo[]> {
  if (isDemoMode()) return DEMO_CONTEXTS.map((c) => ({ ...c }));
  if (isMockMode()) return MOCK_CONTEXTS.map((c) => ({ ...c }));
  return unwrap(commands.clusterListContexts());
}

/**
 * Connect to a context (`undefined` = kubeconfig current-context — B8).
 *
 * CS-18b (design.md §UI adapter — frozen): Tauri: when `onProgress` is given,
 * listen to `events.clusterConnectProgress` FIRST, then invoke
 * `commands.clusterConnect`; only payloads whose `context` equals
 * `context ?? null` reach `onProgress`; unlisten when the call settles
 * (resolve or reject). Errors are rethrown as the typed `IpcError`
 * (`cancelled` included). Mock mode: unchanged, `onProgress` never called.
 */
export async function connect(
  context?: string,
  onProgress?: (progress: ConnectProgress) => void,
): Promise<ClusterDto> {
  if (isDemoMode()) {
    const ctx = context ? DEMO_CONTEXTS.find((c) => c.name === context) : DEMO_CONTEXTS.find((c) => c.current);
    if (!ctx) {
      throw {
        kind: "auth",
        message: `context \`${context ?? ""}\` not found in kubeconfig`,
      } satisfies IpcError;
    }
    return { id: ctx.name, contextName: ctx.name, defaultNamespace: ctx.namespace ?? "default" };
  }
  if (isMockMode()) {
    const ctx = context
      ? MOCK_CONTEXTS.find((c) => c.name === context)
      : MOCK_CONTEXTS.find((c) => c.current);
    if (!ctx) {
      // Mirrors the real `cluster_connect` failure for an unknown context.
      throw {
        kind: "auth",
        message: `context \`${context ?? ""}\` not found in kubeconfig`,
      } satisfies IpcError;
    }
    return {
      id: ctx.name,
      contextName: ctx.name,
      defaultNamespace: ctx.namespace ?? "default",
    };
  }
  const wanted = context ?? null;
  if (!onProgress) return unwrap(commands.clusterConnect(wanted));
  // Listen FIRST so an early event cannot be missed; unlisten on settle.
  const unlisten = await events.clusterConnectProgress.listen((event) => {
    if (event.payload.context === wanted) onProgress(event.payload);
  });
  try {
    return await unwrap(commands.clusterConnect(wanted));
  } finally {
    unlisten();
  }
}

/**
 * Stop waiting for a pending `connect(context)` of this window (CS-18b,
 * design.md §UI adapter — frozen). Tauri: `commands.clusterConnectCancel(
 * context ?? null)`. NEVER rejects (fire-and-forget from the Cancel button;
 * teardown-safe). Mock mode: resolves immediately, no backend.
 */
export async function cancelConnect(context?: string): Promise<void> {
  if (isMockMode()) return;
  try {
    await commands.clusterConnectCancel(context ?? null);
  } catch {
    // Fire-and-forget: a failed/closing window must never surface an error.
  }
}

/** Drop a connection (B9; adapter-level only — no UI button in CS-05). */
export async function disconnect(clusterId: string): Promise<void> {
  if (isMockMode()) {
    void clusterId;
    return;
  }
  await unwrap(commands.clusterDisconnect(clusterId));
}

/** List pods (`namespace` omitted → the connection's default namespace, B11). */
export async function listPods(
  clusterId: string,
  namespace?: string,
  labelSelector?: string,
): Promise<PodRow[]> {
  // CS-54 D3: rows (Ready, IP) derive from the demo pod model; args ignored like the mock.
  if (isDemoMode()) return demoPodListRows();
  if (isMockMode()) {
    // Fixtures only: mock mode has no clusters to scope — ignore the args.
    void clusterId;
    void namespace;
    void labelSelector;
    return MOCK_PODS.map((p) => ({ ...p }));
  }
  return unwrap(commands.resourceListPods(clusterId, namespace ?? null, labelSelector ?? null));
}

/** Arguments of {@link watchPods} (maps 1-1 to `WatchPodsRequest`). */
export type WatchPodsArgs = {
  clusterId: string;
  /** Omitted with `allNamespaces: false` → the connection's default namespace. */
  namespace?: string;
  allNamespaces: boolean;
  /** Omit when empty — the adapter never sends "" (Rust rejects blanks). */
  labelSelector?: string;
  fieldSelector?: string;
  /** UXR-10 "Load anyway". */
  allowLarge: boolean;
  /**
   * CS-06b-2a: ask Rust to attach sanitized labels to every upsert (`-L` /
   * `--show-labels`). Callers OMIT it unless `true` (CS-06 args keep their
   * exact shape); the adapter sends `includeLabels: args.includeLabels === true`.
   * Mock mode: when `true`, every fixture upsert carries
   * `labels: { items: [{ key: "app", value: <pod name without its last two
   * "-" segments> }], truncated: false }`; otherwise no `labels` key.
   */
  includeLabels?: boolean;
};

export type WatchSubscription = {
  subscriptionId: string;
  /** Idempotent; stops delivery to `onBatch` immediately (even before Rust confirms). */
  unwatch: () => Promise<void>;
};

/**
 * Subscribe to live pod rows (CS-06, design.md §UI adapter — frozen).
 *
 * Tauri: listen to `events.watchBatch` on the CURRENT window FIRST, then
 * invoke `resourceWatchPods`; batches that arrive before the id is known are
 * buffered and replayed once it is; only batches whose `subscriptionId`
 * matches reach `onBatch`. `unwatch` unlistens + calls `resourceUnwatch`.
 * Rejects with the `IpcError` of a synchronous command failure.
 *
 * Mock mode: resolves `{ subscriptionId: "mock-<n>" }` and asynchronously
 * (after the promise resolves) delivers ONE batch with `seq: 1`,
 * `status: { state: "live" }` and deltas `resyncStart`, one `upsert` per
 * `MOCK_PODS` row (`uid: "mock-<name>"`, `createdAt: null`), `resyncDone`.
 * Selectors/scope are ignored in mock mode. No network, ever.
 */
/** Monotonic mock-subscription counter (fixture mode only; never a real id). */
let mockSubSeq = 0;

/**
 * Fixture-mode subscription: resolves a `mock-<n>` id and, on a later
 * macrotask, delivers ONE resync batch of every `MOCK_PODS` row. `unwatch`
 * flips a flag that cancels the pending delivery (idempotent). A macrotask
 * (`setTimeout`, not a microtask) is required so a caller that `await`s
 * `watchPods` then immediately `await`s `unwatch` cancels before delivery.
 */
function watchPodsMock(
  args: WatchPodsArgs,
  onBatch: (batch: WatchBatch) => void,
): Promise<WatchSubscription> {
  mockSubSeq += 1;
  const subscriptionId = `mock-${mockSubSeq}`;
  const includeLabels = args.includeLabels === true;
  let cancelled = false;
  const timer = setTimeout(() => {
    if (cancelled) return;
    const deltas: PodDelta_Serialize[] = [
      { op: "resyncStart" },
      ...MOCK_PODS.map((p): PodDelta_Serialize => ({
        op: "upsert",
        uid: `mock-${p.name}`,
        resourceVersion: "1",
        createdAt: null,
        row: { ...p },
        // CS-06b-2a: fixture labels only when asked — `app` = the pod name
        // without its last two "-" segments (design.md §UI adapter).
        ...(includeLabels
          ? {
              labels: {
                items: [{ key: "app", value: p.name.split("-").slice(0, -2).join("-") }],
                truncated: false,
              },
            }
          : {}),
      })),
      { op: "resyncDone" },
    ];
    // Selectors/scope are ignored in fixture mode; the batch echoes the
    // caller's clusterId so the liveStore accepts it.
    onBatch({
      clusterId: args.clusterId,
      subscriptionId,
      gvr: "v1/pods",
      seq: 1,
      deltas,
      status: { state: "live" },
    });
  }, 0);
  return Promise.resolve({
    subscriptionId,
    unwatch: async () => {
      cancelled = true;
      clearTimeout(timer);
    },
  });
}

export async function watchPods(
  args: WatchPodsArgs,
  onBatch: (batch: WatchBatch) => void,
): Promise<WatchSubscription> {
  if (isMockMode()) return watchPodsMock(args, onBatch);

  const request: WatchPodsRequest_Deserialize = {
    clusterId: args.clusterId,
    namespace: args.namespace ?? null,
    allNamespaces: args.allNamespaces,
    labelSelector: args.labelSelector ?? null,
    fieldSelector: args.fieldSelector ?? null,
    allowLarge: args.allowLarge,
    includeLabels: args.includeLabels === true,
  };

  let subscriptionId: string | null = null;
  let stopped = false;
  // Batches emitted between `listen` and the command resolving the id are
  // buffered here, then replayed once the id is known (design.md §UI adapter).
  const buffered: WatchBatch[] = [];

  // (1) Listen FIRST so no early batch is missed. The base `.listen` registers
  // with target `Any`, which receives the backend's `emit_to(window_label)`;
  // the reducer still drops any batch whose cluster/subscription id differs.
  const unlisten = await events.watchBatch.listen((event) => {
    if (stopped) return;
    const batch = event.payload;
    if (subscriptionId === null) {
      buffered.push(batch);
    } else if (batch.subscriptionId === subscriptionId) {
      onBatch(batch);
    }
  });

  // (2) Invoke the watch command; a synchronous failure unlistens + rethrows
  // the typed `IpcError` (never a wrapped Error — App renders it verbatim).
  let handle: WatchHandle;
  try {
    handle = await unwrap(commands.resourceWatchPods(request));
  } catch (err) {
    unlisten();
    throw err;
  }
  subscriptionId = handle.subscriptionId;

  // (3) Replay any batch that arrived before the id was known.
  for (const batch of buffered) {
    if (stopped) break;
    if (batch.subscriptionId === subscriptionId) onBatch(batch);
  }
  buffered.length = 0;

  const id = subscriptionId;
  return {
    subscriptionId: id,
    unwatch: async () => {
      if (stopped) return; // idempotent
      stopped = true;
      unlisten();
      try {
        await unwrap(commands.resourceUnwatch(id));
      } catch {
        // Already gone (registry remove is idempotent) or window closing —
        // unwatch must never reject during teardown.
      }
    },
  };
}

/**
 * API server version of a connected cluster — banner segment (CS-18a,
 * design.md §UI adapter — frozen). Tauri: `commands.clusterServerVersion`
 * (bounded + sanitized in Rust); errors rethrown as the typed `IpcError`.
 * Mock mode: `{ gitVersion: MOCK_SERVER_VERSIONS[clusterId] }`, unknown id →
 * rejects `{ kind: "notFound", message }`. No network in mock mode.
 */
export async function serverVersion(clusterId: string): Promise<ServerVersion> {
  if (isDemoMode() && Object.hasOwn(DEMO_SERVER_VERSIONS, clusterId)) {
    return { gitVersion: DEMO_SERVER_VERSIONS[clusterId] };
  }
  if (isMockMode()) {
    // Fixture mode: no network and no auto-connect — an unknown id is the same
    // `notFound` the real command returns for a disconnected cluster.
    // `Object.hasOwn` so a prototype key ("constructor", …) never resolves.
    if (!Object.hasOwn(MOCK_SERVER_VERSIONS, clusterId)) {
      throw {
        kind: "notFound",
        message: `cluster \`${clusterId}\` is not connected`,
      } satisfies IpcError;
    }
    return { gitVersion: MOCK_SERVER_VERSIONS[clusterId] };
  }
  return unwrap(commands.clusterServerVersion(clusterId));
}

// ---------------------------------------------------------------------------
// CS-15 — logs viewer (openspec/changes/cs-15-logs-viewer/design.md §UI adapter)
// ---------------------------------------------------------------------------

/** Arguments of {@link startLogs} (maps 1-1 to `LogsStartRequest`). */
export type StartLogsArgs = {
  clusterId: string;
  namespace: string;
  pod: string;
  /** Required — resolve it with {@link podContainers} first. */
  container: string;
  previous: boolean;
  /** The viewer always sends `true` (pause is a view concern). */
  follow: boolean;
  /** `null` = all lines (Rust caps at 50,000). */
  tailLines: number | null;
  sinceSeconds: number | null;
};

export type LogsSession = {
  /** Rust session id (`l-<n>`; `mock-l-<n>` in fixture mode). */
  sessionId: string;
  /** Idempotent; stops delivery to `onEvent` immediately, then `logs_stop`. Never rejects. */
  stop: () => Promise<void>;
};

/**
 * Containers of a pod for the viewer's picker (CS-15, design.md §UI adapter —
 * frozen). Tauri: `commands.resourcePodContainers`; errors rethrown as the
 * typed `IpcError`.
 *
 * Mock mode: `MOCK_POD_CONTAINERS[pod]` (copy) when present; else, for a pod
 * of `MOCK_PODS`, one main container `"app"` with that pod's `restarts`
 * (`defaultContainer: "app"`); else rejects `{ kind: "k8s", code: 404,
 * reason: "NotFound", hint }`. No network.
 */
export async function podContainers(
  clusterId: string,
  namespace: string,
  pod: string,
): Promise<PodContainers> {
  if (isDemoMode()) {
    const modeled = demoPodContainers(namespace, pod);
    if (modeled !== null) return modeled;
  }
  if (isMockMode()) {
    // `Object.hasOwn` so a prototype key ("constructor", …) never resolves.
    if (Object.hasOwn(MOCK_POD_CONTAINERS, pod)) {
      const fixture = MOCK_POD_CONTAINERS[pod];
      return {
        containers: fixture.containers.map((c) => ({ ...c })),
        defaultContainer: fixture.defaultContainer,
      };
    }
    const row = MOCK_PODS.find((p) => p.name === pod);
    if (row) {
      return {
        containers: [{ name: "app", kind: "main", restartCount: row.restarts }],
        defaultContainer: "app",
      };
    }
    // Mirrors the real command's 404 for an unknown pod (no network).
    throw {
      kind: "k8s",
      code: 404,
      reason: "NotFound",
      hint: `pod \`${pod}\` not found in namespace \`${namespace}\``,
    } satisfies IpcError;
  }
  return unwrap(commands.resourcePodContainers(clusterId, namespace, pod));
}

/**
 * Describe one pod for the Inspector (CS-08a, design.md §UI adapter — frozen).
 *
 * Tauri: `commands.resourceDescribePod(clusterId, namespace, pod)`; an
 * `IpcError` rejects as-is (no wrapping).
 * Fixture mode (no network): `MOCK_POD_DESCRIBE[pod]` (looked up with
 * `Object.hasOwn`, returned as a deep copy) → else, for a pod of
 * `MOCK_PODS` with that name, a minimal describe built from the row:
 * `{ name, namespace, status, phase: null, node, podIp: ip, hostIp: null,
 * qosClass: null, serviceAccount: null, priorityClass: null, controlledBy:
 * null, createdAt: null, labels: [], annotations: [], lastAppliedBytes: null,
 * conditions: [], containers: [], truncated: false }` → else reject
 * `{ kind: "k8s", code: 404, reason: "NotFound", hint }`.
 */
export async function describePod(clusterId: string, namespace: string, pod: string): Promise<PodDescribe> {
  if (isDemoMode()) {
    const modeled = demoPodDescribe(namespace, pod);
    if (modeled !== null) return rebaseDeep(modeled, demoShiftMs()) as PodDescribe;
  }
  if (isMockMode()) {
    // `Object.hasOwn` so a prototype key ("constructor", "__proto__", …) never
    // resolves. Deep copy so a caller mutating the result cannot touch the
    // shared fixture.
    if (Object.hasOwn(MOCK_POD_DESCRIBE, pod)) {
      return structuredClone(MOCK_POD_DESCRIBE[pod]);
    }
    const row = MOCK_PODS.find((p) => p.name === pod);
    if (row) {
      return {
        name: row.name,
        namespace: row.namespace,
        status: row.status,
        phase: null,
        node: row.node,
        podIp: row.ip,
        hostIp: null,
        qosClass: null,
        serviceAccount: null,
        priorityClass: null,
        controlledBy: null,
        createdAt: null,
        labels: [],
        annotations: [],
        lastAppliedBytes: null,
        conditions: [],
        containers: [],
        truncated: false,
      };
    }
    // Mirrors the real command's 404 for an unknown pod (no network).
    throw {
      kind: "k8s",
      code: 404,
      reason: "NotFound",
      hint: `pod \`${pod}\` not found in namespace \`${namespace}\``,
    } satisfies IpcError;
  }
  return unwrap(commands.resourceDescribePod(clusterId, namespace, pod));
}

/**
 * Start a log session (CS-15, design.md §UI adapter — frozen).
 *
 * Tauri: creates ONE `Channel` (imported from `@tauri-apps/api/core` — the
 * only raw Tauri import besides `bindings.ts`, DECISIONS #14), invokes
 * `commands.logsStart(request, channel)` and forwards every message to
 * `onEvent` synchronously, in order — also messages that arrive before the
 * command resolves. After `onEvent` returns for a `lines` event the adapter
 * acknowledges `event.bytes` with `commands.logsAck(sessionId, bytes)`;
 * bytes received before the id is known are summed and acked once right
 * after it resolves. Ack failures are swallowed. A synchronous command
 * failure rejects with the typed `IpcError` and nothing is delivered after.
 * `stop()` is idempotent: delivery stops at once, then `commands.logsStop`
 * (errors swallowed).
 *
 * Mock mode: resolves `{ sessionId: "mock-l-<n>" }` and, on a later
 * macrotask, delivers `status live` (seq 1), then ONE `lines` event (seq 2)
 * with the last `tailLines` of `MOCK_LOG_LINES` (all when `null`) and
 * `bytes` = Σ (ts length + text length), then — only when `follow` is
 * false — `status ended {reason: "eof"}` (seq 3). `stop()` cancels pending
 * delivery. No network, no acks.
 */
/** Monotonic mock-session counter (fixture mode only; never a real id). */
let mockLogSeq = 0;

/**
 * Fixture-mode log session: resolves a `mock-l-<n>` id and, on a later
 * macrotask, delivers `live` → ONE `lines` batch (the tail of
 * `MOCK_LOG_LINES`) → `ended eof` when not following. `stop` flips a flag
 * that cancels the pending delivery (idempotent). No network, no acks.
 */
function startLogsMock(
  args: StartLogsArgs,
  onEvent: (event: LogEvent) => void,
): Promise<LogsSession> {
  mockLogSeq += 1;
  const sessionId = `mock-l-${mockLogSeq}`;
  let cancelled = false;
  const timer = setTimeout(() => {
    if (cancelled) return;
    onEvent({ kind: "status", seq: 1, status: { state: "live" } });
    const tail = args.tailLines === null ? MOCK_LOG_LINES : MOCK_LOG_LINES.slice(-args.tailLines);
    const lines = tail.map((l) => ({ ...l }));
    const bytes = lines.reduce((n, l) => n + (l.ts?.length ?? 0) + l.text.length, 0);
    onEvent({ kind: "lines", seq: 2, lines, bytes });
    if (!args.follow && !cancelled) {
      onEvent({ kind: "status", seq: 3, status: { state: "ended", reason: "eof" } });
    }
  }, 0);
  return Promise.resolve({
    sessionId,
    stop: async () => {
      cancelled = true;
      clearTimeout(timer);
    },
  });
}

export async function startLogs(
  args: StartLogsArgs,
  onEvent: (event: LogEvent) => void,
): Promise<LogsSession> {
  if (isMockMode()) return startLogsMock(args, onEvent);

  // ONE Channel per session; the handler is set BEFORE the invoke so early
  // messages are delivered too (they are acked once the id is known).
  const channel = new Channel<LogEvent_Deserialize>();
  let sessionId: string | null = null;
  let stopped = false;
  let pendingBytes = 0;

  const ack = (bytes: number): void => {
    if (sessionId === null || bytes <= 0) return;
    // Ack failures are swallowed (window closing, session already gone).
    void commands.logsAck(sessionId, bytes).catch(() => undefined);
  };

  channel.onmessage = (message: LogEvent_Deserialize): void => {
    if (stopped) return;
    // Normalize the wire type (`ts` optional) to the consumer contract.
    const event: LogEvent =
      message.kind === "lines"
        ? {
            kind: "lines",
            seq: message.seq,
            bytes: message.bytes,
            lines: message.lines.map((l) => ({ ts: l.ts ?? null, text: l.text })),
          }
        : message;
    onEvent(event); // synchronous, in order — ack only AFTER it returns
    if (event.kind === "lines") {
      if (sessionId === null) pendingBytes += event.bytes;
      else ack(event.bytes);
    }
  };

  let handle: LogsHandle;
  try {
    handle = await unwrap(commands.logsStart(args, channel));
  } catch (err) {
    stopped = true; // nothing is delivered after a synchronous failure
    throw err; // the typed IpcError, verbatim
  }
  sessionId = handle.sessionId;
  if (stopped) {
    // stop() ran before the id was known — release the Rust session.
    void commands.logsStop(sessionId).catch(() => undefined);
  } else if (pendingBytes > 0) {
    // Bytes received before the id: summed, acked once.
    ack(pendingBytes);
    pendingBytes = 0;
  }

  const id = sessionId;
  return {
    sessionId: id,
    stop: async () => {
      if (stopped) return; // idempotent
      stopped = true; // cuts delivery at once, even before Rust confirms
      try {
        await unwrap(commands.logsStop(id));
      } catch {
        // Already gone (registry remove is idempotent) or window closing —
        // stop must never reject during teardown.
      }
    },
  };
}

// ---------------------------------------------------------------------------
// CS-17 — pod resource usage (openspec/changes/cs-17-pod-metrics/design.md §UI adapter)
// ---------------------------------------------------------------------------

/** Inspector usage payload (CS-17; Rust serializes it). */
export type PodUsage = PodUsage_Serialize;
/** Table usage payload (CS-17; Rust serializes it). */
export type PodUsageList = PodUsageList_Serialize;
export type PodUsageSummary = PodUsageSummary_Serialize;
export type MetricsSample = MetricsSample_Serialize;
export type UsageFigures = UsageFigures_Serialize;
export type { MetricsListState, UnavailableReason };

/** Arguments of {@link podUsageList} (maps 1-1 to `PodUsageListRequest`). */
export type PodUsageListArgs = {
  clusterId: string;
  /** `null` + `allNamespaces: false` = the connection's default namespace. */
  namespace: string | null;
  allNamespaces: boolean;
  labelSelector: string | null;
};

/**
 * Usage of one pod for the inspector (CS-17, design.md §UI adapter — frozen).
 * Tauri: `commands.resourcePodUsage`; errors rethrown as the typed `IpcError`
 * (metrics-server problems are NOT errors — they arrive as
 * `sample.state === "unavailable"`).
 *
 * Mock mode (no network): `MOCK_POD_USAGE[pod]` (deep copy, `Object.hasOwn`)
 * when present; else, for a pod of `MOCK_PODS`, `{ namespace: row.namespace,
 * name: pod, source: "metricsServer", sample: { state: "unavailable", reason:
 * "metricsApiUnavailable", hint: MOCK_METRICS_HINT }, containers: [{ name:
 * "app", role: "main", figures: EMPTY_FIGURES }], total: EMPTY_FIGURES,
 * truncated: false }`; else rejects `{ kind: "k8s", code: 404, reason:
 * "NotFound", hint }`.
 */
export async function podUsage(clusterId: string, namespace: string, pod: string): Promise<PodUsage> {
  if (isDemoMode()) {
    const modeled = demoPodUsage(namespace, pod);
    if (modeled !== null) return rebaseDeep(modeled, demoShiftMs(), ["timestamp"]) as PodUsage;
  }
  if (isMockMode()) {
    // `Object.hasOwn` so a prototype key ("constructor", …) never resolves.
    // Deep copy so a caller mutating the result cannot touch the shared fixture.
    if (Object.hasOwn(MOCK_POD_USAGE, pod)) {
      return structuredClone(MOCK_POD_USAGE[pod]);
    }
    const row = MOCK_PODS.find((p) => p.name === pod);
    if (row) {
      // Known pod, no sample: metrics unavailable — never zeros (UXR-30 #6).
      return {
        namespace: row.namespace,
        name: pod,
        source: "metricsServer",
        sample: { state: "unavailable", reason: "metricsApiUnavailable", hint: MOCK_METRICS_HINT },
        containers: [{ name: "app", role: "main", figures: structuredClone(EMPTY_FIGURES) }],
        total: structuredClone(EMPTY_FIGURES),
        truncated: false,
      };
    }
    // Mirrors the real command's 404 for an unknown pod (no network).
    throw {
      kind: "k8s",
      code: 404,
      reason: "NotFound",
      hint: `pod \`${pod}\` not found in namespace \`${namespace}\``,
    } satisfies IpcError;
  }
  return unwrap(commands.resourcePodUsage(clusterId, namespace, pod));
}

/**
 * Usage totals for the pods table (CS-17, design.md §UI adapter — frozen).
 * Tauri: `commands.resourcePodUsageList(request)`; errors rethrown as the
 * typed `IpcError`.
 *
 * Mock mode (no network): `clusterId` in `MOCK_METRICS_UNAVAILABLE_CLUSTERS`
 * → `{ source: "metricsServer", state: { state: "unavailable", reason:
 * "metricsApiUnavailable", hint: MOCK_METRICS_HINT }, items: [], truncated:
 * false }`; else `state: available` and one item per `MOCK_POD_USAGE` entry
 * (fixture order) whose namespace matches (`allNamespaces` or `namespace ===
 * null` → no filter): `{ namespace, name, usage: total.usage, sample }`.
 * `labelSelector` is ignored in mock mode.
 */
export async function podUsageList(args: PodUsageListArgs): Promise<PodUsageList> {
  if (isMockMode()) {
    // A cluster without metrics-server is an unavailable STATE, not an error.
    if (MOCK_METRICS_UNAVAILABLE_CLUSTERS.includes(args.clusterId)) {
      return {
        source: "metricsServer",
        state: { state: "unavailable", reason: "metricsApiUnavailable", hint: MOCK_METRICS_HINT },
        items: [],
        truncated: false,
      };
    }
    // One summary per fixture pod, in fixture order; `labelSelector` is
    // ignored in mock mode. Deep copy so callers cannot touch the fixture.
    const noFilter = args.allNamespaces || args.namespace === null;
    const items = Object.values(MOCK_POD_USAGE)
      .filter((u) => noFilter || u.namespace === args.namespace)
      .map((u) =>
        structuredClone({ namespace: u.namespace, name: u.name, usage: u.total.usage, sample: u.sample }),
      );
    return { source: "metricsServer", state: { state: "available" }, items, truncated: false };
  }
  return unwrap(commands.resourcePodUsageList(args));
}

// ---------------------------------------------------------------------------
// CS-29a — node resource usage (openspec/changes/cs-29-metrics/design.md).
// Separate import block on purpose: keeps this append-only section free of
// merge conflicts with parallel changes editing the header imports.
// ---------------------------------------------------------------------------

/** Table usage payload (CS-29a; Rust serializes it). */
export type NodeUsageList = NodeUsageList_Serialize;
export type NodeUsageSummary = NodeUsageSummary_Serialize;

/**
 * Mock-mode node usage fixtures (CS-29-2): the two pinned `v1/nodes` rows of
 * `discovery/fixtures.ts` (`node-eu-1a-1`, `node-eu-1a-2`). Fake numbers only,
 * no real cluster data. Kept here because `metrics/fixtures.ts` belongs to
 * slice 29-3; `node-eu-1a-2` has no memory sample on purpose — missing is
 * `null`, never `0` (UXR-30 #6).
 */
const MOCK_NODE_USAGE: Record<string, NodeUsageSummary> = {
  "node-eu-1a-1": {
    name: "node-eu-1a-1",
    usage: { cpuMillis: 1500, memoryBytes: 2147483648 },
    allocatable: { cpuMillis: 2000, memoryBytes: 8589934592 },
    pctOfAllocatable: { cpu: 75, memory: 25 },
    sample: { state: "available", timestamp: "2026-11-12T09:59:48Z", windowSecs: 20, ageSecs: 10 },
  },
  "node-eu-1a-2": {
    name: "node-eu-1a-2",
    usage: { cpuMillis: 300, memoryBytes: null },
    allocatable: { cpuMillis: 2000, memoryBytes: 8589934592 },
    pctOfAllocatable: { cpu: 15, memory: null },
    sample: { state: "available", timestamp: "2026-11-12T09:59:46Z", windowSecs: 20, ageSecs: 12 },
  },
};

/**
 * Node usage totals for the Nodes table (CS-29a, mirrors `podUsageList`).
 * Tauri: `commands.resourceNodeUsageList(clusterId)`; errors rethrown as the
 * typed `IpcError` (metrics-server problems are NOT errors — they arrive as
 * `state.state === "unavailable"` with the node rows still listed).
 *
 * Mock mode (no network): `clusterId` in `MOCK_METRICS_UNAVAILABLE_CLUSTERS`
 * → `{ source: "metricsServer", state: { state: "unavailable", reason:
 * "metricsApiUnavailable", hint: MOCK_METRICS_HINT }, items: [], truncated:
 * false }`; else `state: available` and one item per `MOCK_NODE_USAGE` entry
 * (fixture order), deep-copied so callers cannot touch the fixture.
 */
export async function nodeUsageList(clusterId: string): Promise<NodeUsageList> {
  if (isMockMode()) {
    // A cluster without metrics-server is an unavailable STATE, not an error.
    if (MOCK_METRICS_UNAVAILABLE_CLUSTERS.includes(clusterId)) {
      return {
        source: "metricsServer",
        state: { state: "unavailable", reason: "metricsApiUnavailable", hint: MOCK_METRICS_HINT },
        items: [],
        truncated: false,
      };
    }
    return {
      source: "metricsServer",
      state: { state: "available" },
      items: Object.values(MOCK_NODE_USAGE).map((u) => structuredClone(u)),
      truncated: false,
    };
  }
  return unwrap(commands.resourceNodeUsageList(clusterId));
}

// ---------------------------------------------------------------------------
// CS-32 32-2 — Prometheus discovery + pod/workload history
// (openspec/changes/cs-32-metrics/design.md §2). Request/response only; the
// target is a session-only `namespace/service:port` string validated again in
// Rust. A Prometheus/proxy failure is NOT an error: it arrives as
// `state.state === "unavailable"` with a static hint.
// ---------------------------------------------------------------------------

export type PromDiscovery = PromDiscovery_;
export type PromHistory = PromHistory_Serialize;
export type { HistoryRequest };

/** Mock-mode candidate (fake name; no network). */
const MOCK_PROM_TARGET = { namespace: "monitoring", service: "prometheus-operated", port: "9090" } as const;
/** Mock mode has no Prometheus: history is an honest "no data" state, never fake numbers. */
const MOCK_PROM_NO_DATA_HINT =
  "no series for these pods in the window — the pod may be too new, metrics not scraped, or cAdvisor not collected; retry later";

/**
 * Prometheus Services of the cluster (CS-32). Tauri:
 * `commands.prometheusDiscover(clusterId)`; errors rethrown as the typed
 * `IpcError`. Mock mode: one fixed candidate (`monitoring/prometheus-operated:9090`).
 */
export async function prometheusDiscover(clusterId: string): Promise<PromDiscovery> {
  if (isMockMode()) {
    return {
      state: { state: "available" },
      candidates: [{ target: { ...MOCK_PROM_TARGET } }],
      truncated: false,
    };
  }
  return unwrap(commands.prometheusDiscover(clusterId));
}

/**
 * History of one pod or a workload's pods (CS-32, mirrors `podUsageList`).
 * Tauri: `commands.resourcePodHistory({ clusterId, target, request })`; errors
 * rethrown as the typed `IpcError`. `target` is `namespace/service:port`.
 * Mock mode: `state: unavailable / noData` with the static hint and no series.
 */
export async function podHistory(
  clusterId: string,
  target: string,
  request: HistoryRequest,
): Promise<PromHistory> {
  if (isMockMode()) {
    return {
      source: "prometheus",
      state: { state: "unavailable", reason: "noData", hint: MOCK_PROM_NO_DATA_HINT },
      metric: request.metric,
      window: request.window,
      start: 0,
      end: 0,
      stepSecs: 15,
      rateWindow: request.metric === "memoryWorkingSet" ? null : "5m",
      promql: "",
      series: [],
      truncated: false,
    };
  }
  return unwrap(commands.resourcePodHistory({ clusterId, target, request }));
}

// ---------------------------------------------------------------------------
// CS-13a-1 — discovery + generic table
// (openspec/changes/cs-13a-discovery-generic-table/design.md §UI adapter).
// Separate import block on purpose: keeps this append-only section free of
// merge conflicts with parallel changes editing the header imports.
// ---------------------------------------------------------------------------

export type { ApiResourceInfo, ClusterDiscovery, TableColumn };
/** One page of a server-side table as received by the UI (Rust serializes it). */
export type ResourceTablePage = ResourceTablePage_Serialize;
export type TableRow = TableRow_Serialize;

/** `listResourceTable` arguments — every field explicit (wire `TableListRequest`). */
export type ListTableArgs = {
  clusterId: string;
  /** `""` = core group. */
  group: string;
  version: string;
  resource: string;
  namespace: string | null;
  allNamespaces: boolean;
  labelSelector: string | null;
  fieldSelector: string | null;
  /** 1..=500; `null` ⇒ 500. */
  limit: number | null;
  continueToken: string | null;
};

/**
 * Aggregated discovery of a connected cluster (frozen). Tauri:
 * `commands.resourceDiscover(clusterId, refresh)`; `IpcError` rethrown as-is.
 *
 * Mock mode: `clusterId` not in `MOCK_DISCOVERY_CLUSTERS` (own keys only) →
 * rejects `{ kind: "notFound", message: "cluster `<id>` is not connected" }`;
 * else a deep copy of `MOCK_DISCOVERY` (`refresh` ignored). No network.
 *
 * CS-21-1 (spec-owner ruling B): inside this mock branch ONLY,
 * `VITE_K8X_DEMO` exactly `"1"`/`"true"` (case-sensitive, no trim) serves a
 * deep copy of `demoDiscovery()` (the demo superset) instead. Any other
 * value keeps `MOCK_DISCOVERY` verbatim (`api.discovery.test.ts` pin). The
 * flag never changes `isMockMode()`: a real Tauri build stays on real IPC
 * even with the flag set. Web demo: `VITE_K8X_DEMO=1 pnpm -C ui build`.
 */
export async function discoverResources(clusterId: string, refresh = false): Promise<ClusterDiscovery> {
  // CS-54 D1/D8: demo clusters (`kiri-dev` included) serve the demo superset.
  if (isDemoMode() && isDemoCluster(clusterId)) return structuredClone(demoDiscovery());
  if (isMockMode()) {
    // Own keys only (array `.includes` — never prototype lookup); no auto-connect.
    if (!MOCK_DISCOVERY_CLUSTERS.includes(clusterId)) {
      throw { kind: "notFound", message: `cluster \`${clusterId}\` is not connected` } satisfies IpcError;
    }
    if (isDemoMode()) return structuredClone(demoDiscovery());
    return structuredClone(MOCK_DISCOVERY);
  }
  return unwrap(commands.resourceDiscover(clusterId, refresh));
}

/**
 * One page of the server-side table of any listable GVR (frozen). Tauri:
 * `commands.resourceListTable(request)` with exactly the `ListTableArgs`
 * fields; `IpcError` rethrown as-is.
 *
 * Mock mode (no network; selectors ignored):
 * 1. unknown cluster → `notFound` as in `discoverResources`;
 * 2. GVR not a **listable** resource of the demo discovery (CS-21-0 superset
 *    of `MOCK_DISCOVERY`) → rejects
 *    `{ kind: "k8s", code: 404, reason: "resource type not found",
 *    hint: MOCK_RESOURCE_NOT_FOUND_HINT }`;
 * 3. rows = `demoTable(gvrKey)` (superset of `MOCK_TABLES`: pinned rows,
 *    order and columns unchanged; else `MOCK_DEFAULT_COLUMNS` + no rows);
 *    namespaced kind: `allNamespaces` → all rows, page `namespace: null`;
 *    else `namespace ?? "default"` → rows of that namespace, page
 *    `namespace` = it. Cluster-scoped: all rows, `namespace: null`.
 * 4. paging: `limit ?? 500`; `continueToken` must be `"mock-<offset>"`
 *    (decimal) else rejects `{ kind: "k8s", code: 410, reason: "Expired",
 *    hint: MOCK_EXPIRED_HINT }`; page = rows[offset, offset + limit);
 *    `continueToken = "mock-<offset + limit>"` while rows remain, else
 *    `null`; `remainingItemCount` = rows left after the page, `null` when 0.
 * 5. `gvr` = gvr key, `resourceVersion: "1"`, `truncatedRows` /
 *    `truncatedColumns` false; deep copies (fixtures never mutated).
 */
export async function listResourceTable(args: ListTableArgs): Promise<ResourceTablePage> {
  if (isDemoMode() && isDemoCluster(args.clusterId)) return demoListTable(args);
  if (isMockMode()) {
    if (!MOCK_DISCOVERY_CLUSTERS.includes(args.clusterId)) {
      throw { kind: "notFound", message: `cluster \`${args.clusterId}\` is not connected` } satisfies IpcError;
    }
    const info = demoDiscovery().resources.find(
      (r) =>
        r.group === args.group &&
        r.version === args.version &&
        r.resource === args.resource &&
        r.verbs.includes("list"),
    );
    if (!info) {
      throw {
        kind: "k8s",
        code: 404,
        reason: "resource type not found",
        hint: MOCK_RESOURCE_NOT_FOUND_HINT,
      } satisfies IpcError;
    }
    const key = gvrKey({ group: args.group, version: args.version, resource: args.resource });
    const fixture = demoTable(key);
    const allRows = fixture ? fixture.rows : [];
    // Cluster-scoped kinds ignore namespace arguments (kubectl parity).
    const namespace = info.namespaced ? (args.allNamespaces ? null : (args.namespace ?? "default")) : null;
    const rows = info.namespaced && !args.allNamespaces ? allRows.filter((r) => r.namespace === namespace) : allRows;
    const limit = args.limit ?? 500;
    let offset = 0;
    if (args.continueToken !== null) {
      const match = /^mock-(\d+)$/.exec(args.continueToken);
      if (!match) {
        throw { kind: "k8s", code: 410, reason: "Expired", hint: MOCK_EXPIRED_HINT } satisfies IpcError;
      }
      offset = Number(match[1]);
    }
    const pageRows = rows.slice(offset, offset + limit);
    const remaining = rows.length - offset - pageRows.length;
    return structuredClone({
      clusterId: args.clusterId,
      gvr: key,
      namespaced: info.namespaced,
      namespace,
      columns: fixture ? fixture.columns : MOCK_DEFAULT_COLUMNS,
      rows: pageRows,
      continueToken: remaining > 0 ? `mock-${offset + limit}` : null,
      resourceVersion: "1",
      remainingItemCount: remaining > 0 ? remaining : null,
      truncatedRows: false,
      truncatedColumns: false,
    });
  }
  return unwrap(
    commands.resourceListTable({
      clusterId: args.clusterId,
      group: args.group,
      version: args.version,
      resource: args.resource,
      namespace: args.namespace,
      allNamespaces: args.allNamespaces,
      labelSelector: args.labelSelector,
      fieldSelector: args.fieldSelector,
      limit: args.limit,
      continueToken: args.continueToken,
    }),
  );
}

/**
 * CS-54 demo page of `listResourceTable`: same contract as the mock branch
 * (discovery check, namespace filter, `mock-<offset>` paging) over the rows the
 * demo SERVES (`demoServedTable`: matrix + pod model + Age-corrected), with
 * every `createdAt` rebased once to the current clock (D2).
 */
function demoListTable(args: ListTableArgs): ResourceTablePage {
  const info = demoDiscovery().resources.find(
    (r) =>
      r.group === args.group && r.version === args.version && r.resource === args.resource && r.verbs.includes("list"),
  );
  if (!info) {
    throw {
      kind: "k8s",
      code: 404,
      reason: "resource type not found",
      hint: MOCK_RESOURCE_NOT_FOUND_HINT,
    } satisfies IpcError;
  }
  const key = gvrKey({ group: args.group, version: args.version, resource: args.resource });
  const fixture = demoServedTable(key);
  const allRows = fixture ? fixture.rows : [];
  const namespace = info.namespaced ? (args.allNamespaces ? null : (args.namespace ?? "default")) : null;
  const rows = info.namespaced && !args.allNamespaces ? allRows.filter((r) => r.namespace === namespace) : allRows;
  const limit = args.limit ?? 500;
  let offset = 0;
  if (args.continueToken !== null) {
    const match = /^mock-(\d+)$/.exec(args.continueToken);
    if (!match) {
      throw { kind: "k8s", code: 410, reason: "Expired", hint: MOCK_EXPIRED_HINT } satisfies IpcError;
    }
    offset = Number(match[1]);
  }
  const pageRows = rows.slice(offset, offset + limit);
  const remaining = rows.length - offset - pageRows.length;
  const shift = demoShiftMs();
  return structuredClone({
    clusterId: args.clusterId,
    gvr: key,
    namespaced: info.namespaced,
    namespace,
    columns: fixture ? fixture.columns : MOCK_DEFAULT_COLUMNS,
    rows: pageRows.map((r) => rebaseRow(r, shift)),
    continueToken: remaining > 0 ? `mock-${offset + limit}` : null,
    resourceVersion: "1",
    remainingItemCount: remaining > 0 ? remaining : null,
    truncatedRows: false,
    truncatedColumns: false,
  });
}

// ---------------------------------------------------------------------------
// CS-08b-1 — pod Events (openspec/changes/cs-08b-inspector-events/design.md §UI adapter)
// ---------------------------------------------------------------------------

/** Events payload (CS-08b-1; Rust serializes it). Newest first. */
export type ResourceEvents = ResourceEvents_Serialize;
export type KubeEvent = KubeEvent_Serialize;
export type { KubeEventType };

/**
 * Events of one pod for the Inspector (CS-08b-1, design.md §UI adapter — frozen).
 *
 * Tauri: `commands.resourceEvents(clusterId, namespace, "Pod", pod)`; an
 * `IpcError` rejects as-is (no wrapping).
 * Fixture mode (no network): `MOCK_POD_EVENTS[pod]` (looked up with
 * `Object.hasOwn`, returned as a deep copy) → else, for a pod of
 * `MOCK_PODS` with that name, `{ events: [], truncated: false }` → else
 * reject `{ kind: "k8s", code: 404, reason: "NotFound", hint }` (same shape
 * as `describePod`).
 */
export async function podEvents(clusterId: string, namespace: string, pod: string): Promise<ResourceEvents> {
  if (isDemoMode()) {
    const modeled = demoPodEvents(namespace, pod);
    if (modeled !== null) return rebaseDeep(modeled, demoShiftMs(), ["firstSeen", "lastSeen"]) as ResourceEvents;
  }
  if (isMockMode()) {
    // `Object.hasOwn` so a prototype key ("constructor", "__proto__", …) never
    // resolves. Deep copy so a caller mutating the result cannot touch the
    // shared fixture.
    if (Object.hasOwn(MOCK_POD_EVENTS, pod)) {
      return structuredClone(MOCK_POD_EVENTS[pod]);
    }
    const row = MOCK_PODS.find((p) => p.name === pod);
    if (row) {
      return { events: [], truncated: false };
    }
    // Mirrors the real command's 404 for an unknown pod (no network).
    throw {
      kind: "k8s",
      code: 404,
      reason: "NotFound",
      hint: `pod \`${pod}\` not found in namespace \`${namespace}\``,
    } satisfies IpcError;
  }
  return unwrap(commands.resourceEvents(clusterId, namespace, "Pod", pod));
}

// ---------------------------------------------------------------------------
// CS-08b-2 — pod spec details (openspec/changes/cs-08b-2-pod-spec/design.md §UI adapter)
// ---------------------------------------------------------------------------

/** Pod-spec payload (CS-08b-2; Rust serializes it). Names/types only — never secret data. */
export type PodSpecDescribe = PodSpecDescribe_Serialize;
export type VolumeInfo = VolumeInfo_Serialize;
export type VolumeSourceInfo = VolumeSourceInfo_Serialize;
export type ProjectedSourceInfo = ProjectedSourceInfo_Serialize;
export type ContainerSpecInfo = ContainerSpecInfo_Serialize;
export type VolumeMountInfo = VolumeMountInfo_Serialize;
export type ProbeInfo = ProbeInfo_Serialize;
export type ProbeHandler = ProbeHandler_Serialize;
export type TolerationInfo = TolerationInfo_Serialize;
export type { AffinitySummary };

/**
 * Pod spec details for the Inspector (CS-08b-2, design.md §UI adapter — frozen).
 *
 * Tauri: `commands.resourceDescribePodSpec(clusterId, namespace, pod)`; an
 * `IpcError` rejects as-is (no wrapping).
 * Fixture mode (no network): `MOCK_POD_SPEC[pod]` (looked up with
 * `Object.hasOwn`, returned as a deep copy) → else, for a pod of
 * `MOCK_PODS` with that name, a deep copy of `EMPTY_POD_SPEC` → else reject
 * `{ kind: "k8s", code: 404, reason: "NotFound", hint }` (same shape as
 * `describePod`).
 */
export async function describePodSpec(clusterId: string, namespace: string, pod: string): Promise<PodSpecDescribe> {
  if (isDemoMode()) {
    const modeled = demoPodSpec(namespace, pod);
    if (modeled !== null) return modeled;
  }
  if (isMockMode()) {
    // `Object.hasOwn` so a prototype key ("constructor", "__proto__", …) never
    // resolves. Deep copy so a caller mutating the result cannot touch the
    // shared fixture.
    if (Object.hasOwn(MOCK_POD_SPEC, pod)) {
      return structuredClone(MOCK_POD_SPEC[pod]);
    }
    const row = MOCK_PODS.find((p) => p.name === pod);
    if (row) {
      return structuredClone(EMPTY_POD_SPEC);
    }
    // Mirrors the real command's 404 for an unknown pod (no network).
    throw {
      kind: "k8s",
      code: 404,
      reason: "NotFound",
      hint: `pod \`${pod}\` not found in namespace \`${namespace}\``,
    } satisfies IpcError;
  }
  return unwrap(commands.resourceDescribePodSpec(clusterId, namespace, pod));
}

// ---------------------------------------------------------------------------
// CS-21-2c — generic object view + events (openspec/changes/cs-21-nav-inspector,
// tasks.md "21-2c kickoff"). Frozen by `api.objectView.test.ts`.
// ---------------------------------------------------------------------------

export type { ObjectView };

/** OQ-d ruling: mock mode WITHOUT `VITE_K8X_DEMO` rejects like
 *  `MANIFEST_NEEDS_DESKTOP` — no fixtures outside the web demo. */
const OBJECT_VIEW_NEEDS_DESKTOP = "Object details need the k8x desktop app.";

/**
 * `commands.resourceObjectView(clusterId, ref)`; an `IpcError` rejects as-is.
 * Mock mode: only `VITE_K8X_DEMO` exactly "1"/"true" serves a demo object as
 * compact JSON (Secret masked, `demoObjectView`); any other value rejects
 * `{ kind: "invalid" }` (OQ-d), an unknown ref rejects the same
 * `{ kind: "k8s", code: 404 }` as `viewManifest`. The flag never changes
 * `isMockMode()`: a real Tauri build stays on real IPC.
 */
export async function resourceObjectView(clusterId: string, ref: ObjectRefArg): Promise<ObjectView> {
  if (isDemoMode()) {
    // CS-54: the served row's document (pod model, matrix patches), rebased once (D2).
    const view = demoServedObjectView(ref);
    if (view !== null) {
      const doc: unknown = JSON.parse(view.json);
      return { ...view, json: JSON.stringify(rebaseDeep(doc, demoShiftMs())) };
    }
    throw {
      kind: "k8s",
      code: 404,
      reason: "NotFound",
      hint: `${ref.resource} \`${ref.name}\` not found in namespace \`${ref.namespace ?? ""}\``,
    } satisfies IpcError;
  }
  if (isMockMode()) {
    const demoFlag = import.meta.env.VITE_K8X_DEMO;
    if (demoFlag !== "1" && demoFlag !== "true") {
      throw { kind: "invalid", message: OBJECT_VIEW_NEEDS_DESKTOP } satisfies IpcError;
    }
    const view = demoObjectView(ref);
    if (view !== null) return view;
    // Mirrors the real command's 404 for an unknown object (no network).
    throw {
      kind: "k8s",
      code: 404,
      reason: "NotFound",
      hint: `${ref.resource} \`${ref.name}\` not found in namespace \`${ref.namespace ?? ""}\``,
    } satisfies IpcError;
  }
  return unwrap(commands.resourceObjectView(clusterId, ref));
}

/**
 * `commands.resourceObjectEvents(clusterId, ref)`; an `IpcError` rejects as-is.
 * Mock mode with the demo flag: `demoEvents(ns ?? "", kind, name)` with `kind`
 * taken from `demoDiscovery()` by gvr (never from the caller — the 21-2b OQ1
 * rule); an unknown gvr rejects 404. Without the flag: `{ kind: "invalid" }`
 * (OQ-d). Cluster-scoped refs resolve (namespace "").
 */
export async function resourceObjectEvents(clusterId: string, ref: ObjectRefArg): Promise<ResourceEvents> {
  if (isDemoMode()) {
    const key = gvrKey(ref);
    const info = demoDiscovery().resources.find((r) => gvrKey(r) === key);
    if (info === undefined) {
      throw {
        kind: "k8s",
        code: 404,
        reason: "NotFound",
        hint: `${ref.resource} \`${ref.name}\` not found in namespace \`${ref.namespace ?? ""}\``,
      } satisfies IpcError;
    }
    // Event times rebased once (D2); `kind` comes from discovery, never the caller.
    const events = demoServedEvents(ref.namespace ?? "", info.kind, ref.name);
    return rebaseDeep(events, demoShiftMs(), ["firstSeen", "lastSeen"]) as ResourceEvents;
  }
  if (isMockMode()) {
    const demoFlag = import.meta.env.VITE_K8X_DEMO;
    if (demoFlag !== "1" && demoFlag !== "true") {
      throw { kind: "invalid", message: OBJECT_VIEW_NEEDS_DESKTOP } satisfies IpcError;
    }
    const key = gvrKey(ref);
    const info = demoDiscovery().resources.find((r) => gvrKey(r) === key);
    if (info === undefined) {
      throw {
        kind: "k8s",
        code: 404,
        reason: "NotFound",
        hint: `${ref.resource} \`${ref.name}\` not found in namespace \`${ref.namespace ?? ""}\``,
      } satisfies IpcError;
    }
    // Deep copy so a caller mutating the result cannot touch the fixture.
    return structuredClone(demoEvents(ref.namespace ?? "", info.kind, ref.name));
  }
  return unwrap(commands.resourceObjectEvents(clusterId, ref));
}

// ---------------------------------------------------------------------------
// CS-24 24-2 — config/secret data wrappers (OQ-24-24). Frozen by
// `api.configData.test.ts`. Tauri: `commands.*` (IpcError rejected as-is);
// mock mode: only `VITE_K8X_DEMO` exactly "1"/"true" serves demo fixtures —
// Secret VALUES exist only via `secretReveal` (fake `K8X-FAKE-MARKER-*`),
// the key list never carries values. Without the flag: `{ kind: "invalid" }`.
// ---------------------------------------------------------------------------

import type { ConfigMapData, PodConfigRefs, PodEnvironment, SecretKeys, SecretReveal, ServiceEndpoints_Serialize } from "./bindings";
import { demoServiceEndpoints } from "./mock/demoNetwork";
import { demoConfigMapData, demoPodConfigRefs, demoPodEnvironment, demoSecretKeys, demoSecretReveal } from "./mock/demoConfigData";

export type { ConfigMapData, PodConfigRefs, SecretKeys, SecretReveal };

/** OQ-d ruling (21-2c precedent): no fixtures outside the web demo. */
const CONFIG_DATA_NEEDS_DESKTOP = "Config data needs the k8x desktop app.";

function requireDemoFlag(): void {
  const demoFlag = import.meta.env.VITE_K8X_DEMO;
  if (demoFlag !== "1" && demoFlag !== "true") {
    throw { kind: "invalid", message: CONFIG_DATA_NEEDS_DESKTOP } satisfies IpcError;
  }
}

/** `commands.resourceServiceEndpoints` (CS-34-5b); mock serves a demo payload (no demo flag needed). */
export async function resourceServiceEndpoints(clusterId: string, namespace: string, service: string): Promise<ServiceEndpoints_Serialize> {
  if (isMockMode()) return demoServiceEndpoints(namespace, service);
  return unwrap(commands.resourceServiceEndpoints(clusterId, namespace, service));
}

/** `commands.resourceConfigmapData`; mock serves demo row data (no bytes). */
export async function resourceConfigmapData(clusterId: string, namespace: string, name: string): Promise<ConfigMapData> {
  if (isMockMode()) {
    requireDemoFlag();
    return demoConfigMapData(namespace, name);
  }
  return unwrap(commands.resourceConfigmapData(clusterId, namespace, name));
}

/** `commands.resourceSecretKeys`; mock key list has names + fake sizes only. */
export async function resourceSecretKeys(clusterId: string, namespace: string, name: string): Promise<SecretKeys> {
  if (isMockMode()) {
    requireDemoFlag();
    return demoSecretKeys(namespace, name);
  }
  return unwrap(commands.resourceSecretKeys(clusterId, namespace, name));
}

/** `commands.resourcePodConfigRefs`; mock Secret env values stay masked. */
export async function resourcePodConfigRefs(clusterId: string, namespace: string, pod: string): Promise<PodConfigRefs> {
  if (isMockMode()) {
    requireDemoFlag();
    return demoPodConfigRefs(namespace);
  }
  return unwrap(commands.resourcePodConfigRefs(clusterId, namespace, pod));
}

/** `commands.resourcePodEnvironment` (CS-34-4b); mock Secret values stay masked. */
export async function resourcePodEnvironment(clusterId: string, namespace: string, pod: string): Promise<PodEnvironment> {
  // CS-54 D3: the pod argument is threaded to the model (it used to be dropped).
  if (isDemoMode()) return demoPodEnvironment(namespace, pod);
  if (isMockMode()) {
    requireDemoFlag();
    return demoPodEnvironment(namespace);
  }
  return unwrap(commands.resourcePodEnvironment(clusterId, namespace, pod));
}

/**
 * `commands.secretReveal`; mock mirrors the real command's target validation
 * (design.md: group "", v1 `secrets`, namespaced — anything else `invalid`,
 * zero fixture lookups) and turns a missing key of a known demo Secret into
 * the same static-hint 404 as `key_not_found()` in `secret_reveal.rs`.
 */
export async function secretReveal(clusterId: string, target: ObjectRefArg, key: string): Promise<SecretReveal> {
  if (isMockMode()) {
    requireDemoFlag();
    if (target.group !== "" || target.version !== "v1" || target.resource !== "secrets" || !target.namespace) {
      throw { kind: "invalid", message: "secretReveal needs a namespaced v1 Secret ref." } satisfies IpcError;
    }
    const rv = demoSecretReveal(target, key);
    if (rv === null) {
      throw {
        kind: "k8s",
        code: 404,
        reason: "NotFound",
        hint: "the Secret has no such key — refresh the panel and retry",
      } satisfies IpcError;
    }
    return rv;
  }
  return unwrap(commands.secretReveal(clusterId, target, key));
}

// ---------------------------------------------------------------------------
// CS-37 37-3a — safe cluster adapters (design.md section 3.1). Tauri:
// `commands.safeCluster*` (IpcError rejected as-is) + the payload-free
// `safe-cluster-changed` event (windows re-read the list). Mock mode keeps a
// tiny in-memory override map (manual flags only; no name detection).
// ---------------------------------------------------------------------------

import type { SafeClusterList_Serialize } from "./bindings";

export type { SafeClusterList_Serialize };

const mockSafe = { autoDetect: true, overrides: new Map<string, boolean>() };
const mockSafeListeners = new Set<() => void>();

function mockSafeList(): SafeClusterList_Serialize {
  // CS-54 D8: under the demo flag the entries are the demo contexts.
  const contexts = isDemoMode() ? DEMO_CONTEXTS : MOCK_CONTEXTS;
  return {
    autoDetect: mockSafe.autoDetect,
    configInvalid: false,
    entries: contexts.map((ctx) => {
      const override = mockSafe.overrides.get(ctx.name);
      return {
        contextName: ctx.name,
        kubeCluster: ctx.cluster ?? null,
        state:
          override === true
            ? { safe: true, source: { kind: "manualOn" } }
            : override === false
              ? { safe: false, source: { kind: "manualOff", wouldMatch: null } }
              : { safe: false, source: { kind: "notFlagged" } },
      };
    }),
  };
}

function notifyMockSafe(): void {
  for (const listener of mockSafeListeners) listener();
}

/** `commands.safeClusterList`: one row per kubeconfig context. */
export async function safeClusterList(): Promise<SafeClusterList_Serialize> {
  if (isMockMode()) return mockSafeList();
  return unwrap(commands.safeClusterList());
}

/** `commands.safeClusterSet`: `safe = null` resets the override to auto. */
export async function safeClusterSet(contextName: string, safe: boolean | null): Promise<SafeClusterList_Serialize> {
  if (isMockMode()) {
    if (safe === null) mockSafe.overrides.delete(contextName);
    else mockSafe.overrides.set(contextName, safe);
    notifyMockSafe();
    return mockSafeList();
  }
  return unwrap(commands.safeClusterSet({ contextName, safe }));
}

/** `commands.safeClusterSetAutoDetect`: the global name-detection switch. */
export async function safeClusterSetAutoDetect(enabled: boolean): Promise<SafeClusterList_Serialize> {
  if (isMockMode()) {
    mockSafe.autoDetect = enabled;
    notifyMockSafe();
    return mockSafeList();
  }
  return unwrap(commands.safeClusterSetAutoDetect(enabled));
}

/** Subscribe to the payload-free change event; the listener re-reads the list. */
export async function onSafeClusterChanged(listener: () => void): Promise<() => void> {
  if (isMockMode()) {
    mockSafeListeners.add(listener);
    return () => {
      mockSafeListeners.delete(listener);
    };
  }
  return events.safeClusterChanged.listen(() => listener());
}

/**
 * CS-25-2 (contract pinned by `api.servicePortForward.test.ts`): start a
 * Service port-forward through `commands.servicePortForwardStart`. Same
 * handle shape/rules as `startPortForward` (one Channel, `onmessage` before
 * the invoke, idempotent `stop`, typed `IpcError` rethrown verbatim); the
 * request carries exactly `clusterId, namespace, service, servicePort,
 * localPort` — never a host/bind address, pod, context or kubeconfig.
 * Mock mode (OQ-25-17): no IPC — a synthetic handle for the web demo
 * (`localPort` = requested when >= 1024, else an auto port).
 */
export async function startServicePortForward(
  args: {
    clusterId: string;
    namespace: string;
    service: string;
    servicePort: number;
    localPort: number;
  },
  onEnded: (reason: PortForwardEndReason) => void,
): Promise<{ info: PortForwardInfo; stop(): Promise<void> }> {
  if (isMockMode()) {
    const localPort = args.localPort >= 1024 ? args.localPort : 49152;
    const info: PortForwardInfo = {
      forwardId: `mock-svc-${args.namespace}-${args.service}-${args.servicePort}`,
      clusterId: args.clusterId,
      namespace: args.namespace,
      pod: `${args.service}-mock`,
      remotePort: args.servicePort,
      localPort,
      localAddress: `127.0.0.1:${localPort}`,
      activeConnections: 0,
      totalConnections: 0,
      rejectedConnections: 0,
      connectionErrors: 0,
      bytesToPod: 0,
      bytesFromPod: 0,
      service: args.service,
      servicePort: args.servicePort,
    };
    return { info, stop: async (): Promise<void> => undefined };
  }

  // ONE Channel per forward; the handler is set BEFORE the invoke so an
  // early `ended` is delivered too. The only event is `ended`.
  const channel = new Channel<PortForwardEvent>();
  let stopped = false;

  channel.onmessage = (message: PortForwardEvent): void => {
    if (stopped) return;
    if (message.type === "ended") onEnded(message.reason);
  };

  // ONLY these five keys cross the boundary (design §1 — never a host/bind
  // address, pod, context or kubeconfig, whatever the caller passed).
  const request = {
    clusterId: args.clusterId,
    namespace: args.namespace,
    service: args.service,
    servicePort: args.servicePort,
    localPort: args.localPort,
  };

  let info: PortForwardInfo;
  try {
    info = await unwrap(commands.servicePortForwardStart(request, channel));
  } catch (err) {
    stopped = true; // nothing is delivered after a failed start
    throw err; // the typed IpcError, verbatim
  }
  const id = info.forwardId;

  return {
    info,
    stop: async (): Promise<void> => {
      if (stopped) return; // idempotent — no second IPC
      stopped = true; // cuts delivery at once, even before Rust confirms
      try {
        await unwrap(commands.portForwardStop(id));
      } catch {
        // Already gone (ended removes the forward) or window closing —
        // stop must never reject during teardown.
      }
    },
  };
}

// ---------------------------------------------------------------------------
// CS-13-3 — kind schema for the manifest editor (openspec/changes/
// cs-13-monaco-schema/design.md §4). `commands.resourceSchema` is generated
// by `just gen-types`; the Rust boundary decision is `openapi::schema_gate`.
// ---------------------------------------------------------------------------

/**
 * Self-contained schema of the kind behind `gvr` on `clusterId` (CS-13-3).
 * Tauri: `commands.resourceSchema(clusterId, group, version, resource)` —
 * positional args, core group as `""` (never null); the typed `IpcError` is
 * rethrown as-is. Mock mode: no IPC, resolves
 * `{ status: "unavailable", reason: "noOpenapi", schemaJson: null, ... }`.
 * Same shape as `FetchKindSchema`, so it plugs into `createSchemaCache`.
 */
export async function resourceSchema(clusterId: string, gvr: SchemaGvr): Promise<KindSchemaWire> {
  if (isMockMode()) {
    return {
      status: "unavailable",
      reason: "noOpenapi",
      schemaJson: null,
      crd: false,
      group: gvr.group,
      version: gvr.version,
      kind: "",
    };
  }
  return unwrap(commands.resourceSchema(clusterId, gvr.group, gvr.version, gvr.resource));
}

// ---------------------------------------------------------------------------
// CS-33 33-2a — multi-document apply + topology (openspec/changes/
// cs-33-helm-topology/design.md §3/§4). Thin wrappers over generated
// `commands.*`; the cluster id is a claim, Rust resolves it from the window
// binding. Mock mode never fabricates results: dry-run / apply report no
// documents (and no confirm id), topology is the root alone.
// ---------------------------------------------------------------------------

export type BatchDryRun = BatchDryRun_Serialize;
export type BatchApply = BatchApply_Serialize;
export type { MultiDocApplyRequest, MultiDocDryRunRequest, TopoKind, TopologyResult, TopologyRoot };

/** Layout column per kind (mirrors Rust `TopoKind::layer`; used by mock mode). */
const MOCK_TOPO_LAYER: Record<TopoKind, number> = {
  Ingress: 0,
  Service: 1,
  Deployment: 2,
  StatefulSet: 2,
  DaemonSet: 2,
  CronJob: 2,
  ReplicaSet: 3,
  Job: 3,
  Pod: 4,
};

/**
 * Dry-run a multi-document YAML text (CS-33). Tauri:
 * `commands.manifestDocsDryRun(request)`; errors rethrown as the typed
 * `IpcError`. `confirmId` is set ONLY when every document is ready/deferred.
 * Mock mode: no documents, no confirm id.
 */
export async function manifestDocsDryRun(request: MultiDocDryRunRequest): Promise<BatchDryRun> {
  if (isDemoMode()) return demoManifestDryRun(request);
  if (isMockMode()) {
    return { documents: [], canApply: false, confirmId: null, force: request.force };
  }
  return unwrap(commands.manifestDocsDryRun(request));
}

/**
 * Apply exactly what a batch confirm id holds, document by document
 * (CS-33; consumes the ticket; no rollback). Tauri:
 * `commands.manifestDocsApply(request)`. Mock mode: nothing applied.
 */
export async function manifestDocsApply(request: MultiDocApplyRequest): Promise<BatchApply> {
  if (isDemoMode()) return demoManifestApply(request);
  if (isMockMode()) {
    return { documents: [], applied: 0, failed: 0 };
  }
  return unwrap(commands.manifestDocsApply(request));
}

/**
 * Topology graph around `root` in one namespace (CS-33). Tauri:
 * `commands.topologyGet(clusterId, namespace, root)` — positional args; the
 * typed `IpcError` is rethrown as-is. Mock mode: the root alone, health
 * `unknown`, nothing unavailable.
 */
export async function topologyGet(
  clusterId: string,
  namespace: string,
  root: TopologyRoot,
): Promise<TopologyResult> {
  if (isDemoMode() && isDemoCluster(clusterId)) {
    // CS-54 D4: owner chain + services + ingresses; a non-demo root keeps the single node below.
    const demo = demoTopologyFor(namespace, root);
    if (demo !== null) return demo;
  }
  if (isMockMode()) {
    const id = `${root.kind}/${root.name}`;
    return {
      topology: {
        namespace,
        root: id,
        nodes: [{ id, kind: root.kind, name: root.name, layer: MOCK_TOPO_LAYER[root.kind], health: "unknown" }],
        edges: [],
        truncated: false,
        omitted: 0,
      },
      unavailable: [],
    };
  }
  return unwrap(commands.topologyGet(clusterId, namespace, root));
}

// ---------------------------------------------------------------------------
// CS-33 33-2b — Helm releases (thin wrappers over the six `helm_*` commands;
// design.md §1.4). Every read resolves to `{state:"available",…}` or
// `{state:"unavailable",reason,hint}` — a helm failure is data; only boundary
// validation / not-connected reject with the typed `IpcError`. Values are
// ALWAYS masked (`detail: "structure"`) and arrive as COMPACT JSON text (the UI
// pretty-prints). Reason `"busy"` = the helm read gate is full (≤ 4 app-wide,
// ≤ 2 per window); retry later — never queued. Mock mode never fabricates releases
// or tickets: reads are empty, prepare is unavailable, execute fails.
// ---------------------------------------------------------------------------

export type HelmMutationRequest = HelmMutationRequest_Deserialize;
export type HelmPrepareResult = HelmPrepareResult_Serialize;
export type {
  HelmExecuteResult,
  HelmHistoryResult,
  HelmManifestResult,
  HelmReleasesResult,
  HelmUnavailableReason,
  HelmValuesResult,
  ReleaseRef,
  ValuesDetail,
};

/** Static hint used by the mock-mode helm adapters. */
export const MOCK_HELM_HINT = "Helm is not available in fixture mode.";

/** CS-54 demo: the one `unavailable` answer for a release the demo does not know. */
const DEMO_HELM_NOT_FOUND = {
  state: "unavailable",
  reason: "releaseNotFound",
  hint: "no such release in the demo",
} as const;

/**
 * Helm releases of one namespace (`null` ⇒ all namespaces), every status.
 * Tauri: `commands.helmReleasesList(clusterId, namespace)`. Mock: none.
 */
export async function helmReleasesList(
  clusterId: string,
  namespace: string | null,
): Promise<HelmReleasesResult> {
  if (isDemoMode() && isDemoCluster(clusterId)) {
    return { state: "available", releases: demoHelmReleases(namespace, demoShiftMs()) };
  }
  if (isMockMode()) {
    return { state: "available", releases: [] };
  }
  return unwrap(commands.helmReleasesList(clusterId, namespace));
}

/**
 * Revision history of a release. Tauri:
 * `commands.helmReleaseHistory(clusterId, release)`. Mock: no revisions.
 */
export async function helmReleaseHistory(
  clusterId: string,
  release: ReleaseRef,
): Promise<HelmHistoryResult> {
  if (isDemoMode() && isDemoCluster(clusterId)) {
    const revisions = demoHelmHistory(release, demoShiftMs());
    return revisions === null ? DEMO_HELM_NOT_FOUND : { state: "available", revisions };
  }
  if (isMockMode()) {
    return { state: "available", revisions: [] };
  }
  return unwrap(commands.helmReleaseHistory(clusterId, release));
}

/**
 * Masked values of a release (`revision: null` = latest; `all` = computed
 * values). Tauri: `commands.helmReleaseValues(…)`. Mock: an empty document.
 */
export async function helmReleaseValues(
  clusterId: string,
  release: ReleaseRef,
  revision: number | null,
  all: boolean,
  detail: ValuesDetail = "structure",
): Promise<HelmValuesResult> {
  if (isDemoMode() && isDemoCluster(clusterId)) {
    const values = demoHelmValues(release);
    return values === null ? DEMO_HELM_NOT_FOUND : { state: "available", detail, values };
  }
  if (isMockMode()) {
    return { state: "available", detail, values: "{}" };
  }
  return unwrap(commands.helmReleaseValues(clusterId, release, revision, all, detail));
}

/**
 * Masked manifest of a release (`revision: null` = latest). Tauri:
 * `commands.helmReleaseManifest(…)`. Mock: no documents.
 */
export async function helmReleaseManifest(
  clusterId: string,
  release: ReleaseRef,
  revision: number | null,
): Promise<HelmManifestResult> {
  if (isDemoMode() && isDemoCluster(clusterId)) {
    const manifest = demoHelmManifest(release);
    return manifest === null ? DEMO_HELM_NOT_FOUND : { state: "available", manifest };
  }
  if (isMockMode()) {
    return { state: "available", manifest: { text: "", docs: 0, maskedDocs: 0, unparsedDocs: 0 } };
  }
  return unwrap(commands.helmReleaseManifest(clusterId, release, revision));
}

/**
 * Plan a rollback / uninstall (issues one single-use confirm id). Tauri:
 * `commands.helmMutationPrepare(clusterId, request)`. Mock: unavailable, no
 * ticket.
 */
export async function helmMutationPrepare(
  clusterId: string,
  request: HelmMutationRequest,
): Promise<HelmPrepareResult> {
  if (isDemoMode() && isDemoCluster(clusterId)) return demoHelmPrepare(clusterId, request, demoShiftMs());
  if (isMockMode()) {
    return { state: "unavailable", reason: "notInstalled", hint: MOCK_HELM_HINT };
  }
  return unwrap(commands.helmMutationPrepare(clusterId, request));
}

/**
 * Run what a confirm id holds (consumes it; `typedName` = the exact release
 * name for uninstall). Tauri: `commands.helmMutationExecute(…)`. Mock:
 * failed, nothing runs.
 */
export async function helmMutationExecute(
  clusterId: string,
  confirmId: string,
  typedName: string | null,
): Promise<HelmExecuteResult> {
  if (isDemoMode() && isDemoCluster(clusterId)) return demoHelmExecute(confirmId, typedName);
  if (isMockMode()) {
    return { state: "failed", reason: "notInstalled", hint: MOCK_HELM_HINT };
  }
  return unwrap(commands.helmMutationExecute(clusterId, confirmId, typedName));
}

// ---------------------------------------------------------------------------
// CS-36 36-3 — kubeconfig sources (openspec/changes/cs-36-kubeconfig-import/
// design.md §7). Every command returns the whole view; paths and digests are
// opaque to the adapter (Rust validates). Separate import block on purpose.
// ---------------------------------------------------------------------------

import type {
  KubeconfigSourcesView_Serialize,
  ProgramDetails as ProgramDetails_,
  SourceKindArg,
} from "./bindings";

export type KubeconfigSourcesView = KubeconfigSourcesView_Serialize;
export type ProgramDetails = ProgramDetails_;
export type { SourceKindArg };

/** Mock mode keeps the added sources in memory so the UI can be exercised without a backend. */
const mockKubeconfigSources: { kind: SourceKindArg; path: string }[] = [];

function mockKubeconfigView(): KubeconfigSourcesView {
  return {
    sources: mockKubeconfigSources.map((s) => ({ ...s })),
    reports: mockKubeconfigSources.map((s) => ({
      origin: "extra",
      kind: s.kind,
      path: s.path,
      status: "ok",
      files:
        s.kind === "file"
          ? []
          : [
              {
                path: `${s.path}/mock.yaml`,
                status: "ok",
                contexts: 1,
                digest: null,
                runsPrograms: [],
                flags: [],
                needsTrust: false,
                trusted: false,
                inTerminal: true,
                programs: [],
                trustKey: null,
              },
            ],
      truncated: false,
    })),
    contextMeta: [],
    shadowed: [],
    writable: true,
    terminalDropped: 0,
  };
}

/** Sources, per-file reports, trust and shadowing facts (reads the files again). */
export async function getKubeconfigSources(): Promise<KubeconfigSourcesView> {
  if (isMockMode()) return mockKubeconfigView();
  return unwrap(commands.kubeconfigSourcesGet());
}

/** Add a file or folder source; rejects with the typed `IpcError` of a refusal. */
export async function addKubeconfigSource(kind: SourceKindArg, path: string): Promise<KubeconfigSourcesView> {
  if (isMockMode()) {
    if (mockKubeconfigSources.some((s) => s.kind === kind && s.path === path)) {
      throw { kind: "invalid", message: "Already added." } satisfies IpcError;
    }
    mockKubeconfigSources.push({ kind, path });
    return mockKubeconfigView();
  }
  return unwrap(commands.kubeconfigSourceAdd(kind, path));
}

/** Forget a source (the file is never touched). */
export async function removeKubeconfigSource(kind: SourceKindArg, path: string): Promise<KubeconfigSourcesView> {
  if (isMockMode()) {
    const at = mockKubeconfigSources.findIndex((s) => s.kind === kind && s.path === path);
    if (at >= 0) mockKubeconfigSources.splice(at, 1);
    return mockKubeconfigView();
  }
  return unwrap(commands.kubeconfigSourceRemove(kind, path));
}

/** Trust one file, bound to the digest the owner was shown. */
export async function trustKubeconfigSource(path: string, digest: string): Promise<KubeconfigSourcesView> {
  if (isMockMode()) {
    void path;
    void digest;
    return mockKubeconfigView();
  }
  return unwrap(commands.kubeconfigSourceTrust(path, digest));
}

/** Revoke trust by the report's `trustKey` (never a display path). */
export async function untrustKubeconfigSource(
  trustKey: string,
): Promise<{ view: KubeconfigSourcesView; removed: boolean }> {
  if (isMockMode()) {
    void trustKey;
    return { view: mockKubeconfigView(), removed: false };
  }
  return unwrap(commands.kubeconfigSourceUntrust(trustKey));
}

/** OQ-13: full program paths and arguments of one file, bound to the shown digest. */
export async function kubeconfigSourceProgramDetail(path: string, digest: string): Promise<ProgramDetails> {
  if (isMockMode()) {
    void path;
    return { digest, programs: [], truncated: false };
  }
  return unwrap(commands.kubeconfigSourceProgramDetail(path, digest));
}
