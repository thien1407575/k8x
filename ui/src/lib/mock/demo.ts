/**
 * CS-21-0 web-demo fixtures (openspec/changes/cs-21-nav-inspector/design.md
 * section 21-0). Exported names, signatures and `DEMO_GVRS` are frozen by
 * `demo.test.ts`; the data lives in sibling `ui/src/lib/mock/demo*.ts` files
 * split by kind group.
 *
 * Fake, deterministic, type-checked against `bindings.ts`; no real hosts, IPs,
 * tokens (example.com / 10.0.x.x only). Consumed ONLY from the mock branches
 * of `lib/api.ts` / `lib/manifest/manifest.ts` (`isMockMode()`); this module
 * must not read env or `window` and must not import `@tauri-apps/*`.
 *
 * Superset rule (design.md §21-0): every `MOCK_DISCOVERY` entry and every
 * `MOCK_TABLES` row is kept verbatim — the demo only ADDS kinds, rows and
 * namespaces so the CS-13a/CS-16 acceptance tests stay green unedited.
 */
import type { ApiResourceInfo, ClusterDiscovery, ManifestView, ResourceEvents_Serialize, ResourceRef, TableColumn, TableRow_Serialize } from "../bindings";
import { MOCK_DISCOVERY } from "../discovery/fixtures";
import { gvrKey } from "../discovery/kinds";
import { APPS_DOCS, APPS_TABLES } from "./demoApps";
import { BATCH_DOCS, BATCH_TABLES } from "./demoBatch";
import { CERTMANAGER_DOCS, CERTMANAGER_TABLES } from "./demoCertManager";
import { CORE_DOCS, CORE_TABLES } from "./demoCore";
import { eventsFor } from "./demoEvents";
import { NETWORK_DOCS, NETWORK_TABLES } from "./demoNetwork";
import { RBAC_DOCS, RBAC_TABLES } from "./demoRbac";
import { STORAGE_DOCS, STORAGE_TABLES } from "./demoStorage";
import { renderYaml } from "./demoYaml";
import type { DemoDoc, DemoTable } from "./demoShared";

/** Every kind the demo must serve end to end (discovery + table + manifest). */
export const DEMO_GVRS: readonly string[] = [
  "v1/pods",
  "v1/services",
  "v1/configmaps",
  "v1/secrets",
  "v1/persistentvolumeclaims",
  "v1/persistentvolumes",
  "v1/serviceaccounts",
  "v1/nodes",
  "v1/namespaces",
  "v1/events",
  "apps/v1/deployments",
  "apps/v1/statefulsets",
  "apps/v1/daemonsets",
  "batch/v1/jobs",
  "batch/v1/cronjobs",
  "networking.k8s.io/v1/ingresses",
  "storage.k8s.io/v1/storageclasses",
  "rbac.authorization.k8s.io/v1/roles",
  "rbac.authorization.k8s.io/v1/rolebindings",
  "rbac.authorization.k8s.io/v1/clusterroles",
  "rbac.authorization.k8s.io/v1/clusterrolebindings",
  "cert-manager.io/v1/certificates",
];

const ALL = ["get", "list", "watch", "create", "update", "patch", "delete", "deletecollection"];
const READ = ["get", "list", "watch"];

function res(
  group: string,
  version: string,
  resource: string,
  kind: string,
  namespaced: boolean,
  shortNames: string[] = [],
  verbs: string[] = ALL,
): ApiResourceInfo {
  return {
    group,
    version,
    resource,
    kind,
    singular: kind.toLowerCase(),
    namespaced,
    verbs,
    shortNames,
    categories: [],
    preferred: true,
  };
}

/** Kinds the demo adds on top of `MOCK_DISCOVERY` (kept verbatim). */
const EXTRA_RESOURCES: ApiResourceInfo[] = [
  res("", "v1", "persistentvolumeclaims", "PersistentVolumeClaim", true, ["pvc"]),
  res("", "v1", "persistentvolumes", "PersistentVolume", false, ["pv"]),
  res("", "v1", "serviceaccounts", "ServiceAccount", true, ["sa"]),
  res("", "v1", "events", "Event", true, ["ev"], READ),
  res("apps", "v1", "daemonsets", "DaemonSet", true, ["ds"]),
  res("batch", "v1", "cronjobs", "CronJob", true, ["cj"]),
  res("storage.k8s.io", "v1", "storageclasses", "StorageClass", false, ["sc"], READ),
  res("rbac.authorization.k8s.io", "v1", "roles", "Role", true),
  res("rbac.authorization.k8s.io", "v1", "rolebindings", "RoleBinding", true),
  res("rbac.authorization.k8s.io", "v1", "clusterroles", "ClusterRole", false),
  res("rbac.authorization.k8s.io", "v1", "clusterrolebindings", "ClusterRoleBinding", false),
];

const DISCOVERY: ClusterDiscovery = {
  ...MOCK_DISCOVERY,
  resources: [...MOCK_DISCOVERY.resources, ...EXTRA_RESOURCES],
};

const TABLES: Readonly<Record<string, DemoTable>> = {
  ...CORE_TABLES,
  ...APPS_TABLES,
  ...BATCH_TABLES,
  ...NETWORK_TABLES,
  ...STORAGE_TABLES,
  ...RBAC_TABLES,
  ...CERTMANAGER_TABLES,
};

const DOCS: Readonly<Record<string, (r: TableRow_Serialize) => DemoDoc>> = {
  ...CORE_DOCS,
  ...APPS_DOCS,
  ...BATCH_DOCS,
  ...NETWORK_DOCS,
  ...STORAGE_DOCS,
  ...RBAC_DOCS,
  ...CERTMANAGER_DOCS,
};

const INFO_BY_KEY: ReadonlyMap<string, ApiResourceInfo> = new Map(
  DISCOVERY.resources.map((r) => [gvrKey(r), r]),
);

/** Superset of the CS-13a discovery fixture: every `DEMO_GVRS` entry listable,
 *  groups core/apps/batch/networking.k8s.io/rbac.authorization.k8s.io/
 *  storage.k8s.io/cert-manager.io. */
export function demoDiscovery(): ClusterDiscovery {
  return structuredClone(DISCOVERY);
}

/** Server-side Table shape (printer columns; column 0 `format: "name"`), or
 *  `null` for a gvr outside `DEMO_GVRS`. Namespaced kinds hold rows in >= 2
 *  namespaces; cluster-scoped rows have `namespace: null`. */
export function demoTable(gvr: string): { columns: TableColumn[]; rows: TableRow_Serialize[] } | null {
  // `Object.hasOwn` so a prototype key ("constructor", …) never resolves.
  if (!Object.hasOwn(TABLES, gvr)) return null;
  return structuredClone(TABLES[gvr]);
}

/** What `resource_manifest_view` returns: YAML text (format "yaml"), Secret
 *  `data`/`stringData` values replaced by `<masked>` (`SECRET_MASK`), `masked:
 *  true`, `editable: false`; `null` when the ref is not a demo row. */
export function demoManifest(ref: ResourceRef): ManifestView | null {
  const key = gvrKey(ref);
  const info = INFO_BY_KEY.get(key);
  if (info === undefined || !Object.hasOwn(TABLES, key) || !Object.hasOwn(DOCS, key)) return null;
  const table = TABLES[key];
  const row = table.rows.find(
    (r) => r.name === ref.name && (r.namespace === null || r.namespace === ref.namespace),
  );
  if (row === undefined) return null;
  const masked = key === "v1/secrets";
  const apiVersion = info.group === "" ? info.version : `${info.group}/${info.version}`;
  const doc: DemoDoc = { apiVersion, kind: info.kind, ...DOCS[key](row) };
  return {
    text: renderYaml(doc),
    format: "yaml",
    masked,
    editable: !masked,
    kind: info.kind,
    apiVersion,
  };
}

/** `resource_events` for one object: newest first, mix of Normal/Warning over
 *  the demo (some objects have none). */
export function demoEvents(namespace: string, kind: string, name: string): ResourceEvents_Serialize {
  return eventsFor(namespace, kind, name);
}
