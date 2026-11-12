/**
 * Mock-mode fixtures (CS-05) — data for the fixture mode of `api.ts` and for
 * component tests. Shapes are imported from the generated bindings (single
 * source of truth: Rust wire types, `just gen-types`); no hand-written types.
 *
 * Content mirrors docs/vi/design/k8x-ui-demo.html (prod-eu-west / checkout,
 * 10 pods covering every status kind). Dev-only, never touches the network,
 * contains no real cluster data or secrets (design.md threat model).
 */
import type {
  AppInfo as AppInfoFixture,
  ContextInfo_Serialize as ContextInfoFixture,
  LogLine_Serialize as LogLineFixture,
  PodContainers_Serialize as PodContainersFixture,
  PodRow_Serialize as PodRowFixture,
} from "./bindings";

/** Static app metadata for fixture mode (statusbar version — ui-ux §1.1). */
export const MOCK_APP_INFO: AppInfoFixture = {
  name: "k8x",
  version: "0.1.0",
  scaffold: false,
};

/** Exactly the two fixture contexts (ui-ux §3): kind current + prod-eu-west. */
export const MOCK_CONTEXTS: ContextInfoFixture[] = [
  {
    name: "kind-k8x-test",
    current: true,
    cluster: "kind-k8x-test",
    server: "https://127.0.0.1:6443",
    namespace: null,
    user: "kind-k8x-test",
  },
  {
    name: "prod-eu-west",
    current: false,
    cluster: "prod-eu-1",
    server: "https://api.prod-eu-west.example.com",
    namespace: "checkout",
    user: "sso-admin",
  },
];

export const MOCK_PODS: PodRowFixture[] = [
  {
    name: "checkout-api-7d9f8b6c4-x2k9p",
    namespace: "checkout",
    ready: "0/1",
    status: "CrashLoopBackOff",
    restarts: 7,
    ageSecs: 840,
    ip: "10.244.3.21",
    node: "node-eu-1b-3",
  },
  {
    name: "checkout-api-6b8d7f5c9-q8f2j",
    namespace: "checkout",
    ready: "1/1",
    status: "Running",
    restarts: 0,
    ageSecs: 259_200,
    ip: "10.244.3.18",
    node: "node-eu-1a-1",
  },
  {
    name: "checkout-worker-5f7c9d-ml3x8",
    namespace: "checkout",
    ready: "1/1",
    status: "Running",
    restarts: 0,
    ageSecs: 259_200,
    ip: "10.244.2.9",
    node: "node-eu-1a-2",
  },
  {
    name: "checkout-canary-88f9d-2p4k7",
    namespace: "checkout",
    ready: "0/1",
    status: "Pending",
    restarts: 0,
    ageSecs: 360,
    ip: null,
    node: null,
  },
  {
    name: "payments-6c7d8f9b-xk2l4",
    namespace: "checkout",
    ready: "0/2",
    status: "ContainerCreating",
    restarts: 0,
    ageSecs: 41,
    ip: "10.244.1.7",
    node: "node-eu-1c-1",
  },
  {
    name: "payments-6c7d8f9b-r9t2w",
    namespace: "checkout",
    ready: "1/2",
    status: "BackOff",
    restarts: 5,
    ageSecs: 1_680,
    ip: "10.244.1.12",
    node: "node-eu-1b-2",
  },
  {
    name: "cart-svc-5d4f6c88-j7n3m",
    namespace: "checkout",
    ready: "1/1",
    status: "Terminating",
    restarts: 0,
    ageSecs: 172_800,
    ip: "10.244.3.5",
    node: "node-eu-1a-1",
  },
  {
    name: "cart-svc-77aa91c-z5w8e",
    namespace: "checkout",
    ready: "1/1",
    status: "Running",
    restarts: 0,
    ageSecs: 14_400,
    ip: "10.244.3.9",
    node: "node-eu-1a-3",
  },
  {
    name: "db-migrate-28841120-s4d7f",
    namespace: "checkout",
    ready: "0/1",
    status: "Completed",
    restarts: 0,
    ageSecs: 3_120,
    ip: null,
    node: "node-eu-1b-1",
  },
  {
    name: "search-indexer-9912-p2k9x",
    namespace: "checkout",
    ready: "0/1",
    status: "Evicted",
    restarts: 0,
    ageSecs: 3_600,
    ip: null,
    node: "node-eu-1c-2",
  },
];

/**
 * Fixture API server versions per context (CS-18a banner segment). Fixture
 * mode resolves `serverVersion(clusterId)` from here; unknown ids reject
 * with `notFound` (mirrors the real command). No network, ever.
 */
export const MOCK_SERVER_VERSIONS: Readonly<Record<string, string>> = {
  "kind-k8x-test": "v1.33.12",
  "prod-eu-west": "v1.33.2",
};

/**
 * Fixture containers per pod (CS-15 picker). Pods not listed here resolve to
 * one main container `"app"` in fixture mode (see `api.podContainers`).
 * Names only — no images/env (mirrors the Rust `PodContainers` contract).
 */
export const MOCK_POD_CONTAINERS: Readonly<Record<string, PodContainersFixture>> = {
  "checkout-api-7d9f8b6c4-x2k9p": {
    containers: [
      { name: "api", kind: "main", restartCount: 7 },
      { name: "istio-proxy", kind: "main", restartCount: 0 },
      { name: "migrate", kind: "init", restartCount: 0 },
    ],
    defaultContainer: "api",
  },
  "checkout-api-6b8d7f5c9-q8f2j": {
    containers: [
      { name: "api", kind: "main", restartCount: 0 },
      { name: "istio-proxy", kind: "main", restartCount: 0 },
    ],
    defaultContainer: "api",
  },
};

/**
 * Fixture log lines (CS-15). 40 lines, timestamps on every line; line 13
 * carries ANSI colour codes and line 27 a bidi override (U+202E) so fixture
 * mode exercises the sanitizer. Invented content — no real cluster data.
 */
export const MOCK_LOG_LINES: readonly LogLineFixture[] = Array.from({ length: 40 }, (_, i) => {
  const ts = `2026-11-12T09:00:${String(i).padStart(2, "0")}.000000000Z`;
  if (i === 12) return { ts, text: "\u001b[31mERROR\u001b[0m payment gateway timeout after 3000ms (order=ord-1042)" };
  if (i === 26) return { ts, text: "WARN user-agent=\u202Etxt.exe slow request path=/api/cart" };
  const level = i % 9 === 0 ? "WARN" : "INFO";
  return { ts, text: `${level} checkout-api request id=req-${1000 + i} path=/api/checkout status=200 dur=${12 + i}ms` };
});
