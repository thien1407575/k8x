/**
 * IPC adapter (CS-05) — the ONLY module allowed to talk to the Tauri backend
 * (DECISIONS #14, feature B13; it consumes the generated `bindings.ts`, never
 * raw `@tauri-apps/api`). Components and `App.tsx` import from here only.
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
import {
  commands,
  type AppInfo,
  type ClusterDto,
  type ContextInfo,
  type IpcError,
  type PodRow,
  type PodDelta_Serialize,
  type WatchBatch_Serialize,
  type WatchStatus,
} from "./bindings";
import { MOCK_APP_INFO, MOCK_CONTEXTS, MOCK_PODS } from "./mock-data";

export type { AppInfo, ClusterDto, ContextInfo, IpcError, PodRow, WatchStatus };
/** `watch-batch` payload as received by the UI (Rust serializes it). */
export type WatchBatch = WatchBatch_Serialize;
export type PodDelta = PodDelta_Serialize;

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
  if (isMockMode()) return MOCK_CONTEXTS.map((c) => ({ ...c }));
  return unwrap(commands.clusterListContexts());
}

/** Connect to a context (`undefined` = kubeconfig current-context — B8). */
export async function connect(context?: string): Promise<ClusterDto> {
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
  return unwrap(commands.clusterConnect(context ?? null));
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
export async function watchPods(
  args: WatchPodsArgs,
  onBatch: (batch: WatchBatch) => void,
): Promise<WatchSubscription> {
  void args;
  void onBatch;
  throw { kind: "invalid", message: "watchPods: not implemented (CS-06 stub)" } satisfies IpcError;
}
