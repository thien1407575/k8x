/**
 * CS-21-0 web-demo fixtures (openspec/changes/cs-21-nav-inspector/design.md
 * section 21-0). STUB - the implementer fills the bodies (and may split the
 * data into sibling `ui/src/lib/mock/*.ts` files); exported names, signatures
 * and `DEMO_GVRS` are frozen by `demo.test.ts`.
 *
 * Fake, deterministic, type-checked against `bindings.ts`; no real hosts, IPs,
 * tokens (example.com / 10.0.x.x only). Consumed ONLY from the mock branches of
 * `lib/api.ts` / `lib/manifest/manifest.ts` (`isMockMode()`); this module
 * must not read env or `window` and must not import `@tauri-apps/*`.
 */
import type { ClusterDiscovery, ManifestView, ResourceEvents_Serialize, ResourceRef, TableColumn, TableRow_Serialize } from "../bindings";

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

/** Superset of the CS-13a discovery fixture: every `DEMO_GVRS` entry listable,
 *  groups core/apps/batch/networking.k8s.io/rbac.authorization.k8s.io/
 *  storage.k8s.io/cert-manager.io. */
export function demoDiscovery(): ClusterDiscovery {
  throw new Error("CS-21-0 stub: demoDiscovery not implemented");
}

/** Server-side Table shape (printer columns; column 0 `format: "name"`), or
 *  `null` for a gvr outside `DEMO_GVRS`. Namespaced kinds hold rows in >= 2
 *  namespaces; cluster-scoped rows have `namespace: null`. */
export function demoTable(_gvr: string): { columns: TableColumn[]; rows: TableRow_Serialize[] } | null {
  void [_gvr];
  throw new Error("CS-21-0 stub: demoTable not implemented");
}

/** What `resource_manifest_view` returns: YAML text (format "yaml"), Secret
 *  `data`/`stringData` values replaced by `<masked>` (`SECRET_MASK`), `masked:
 *  true`, `editable: false`; `null` when the ref is not a demo row. */
export function demoManifest(_ref: ResourceRef): ManifestView | null {
  void [_ref];
  throw new Error("CS-21-0 stub: demoManifest not implemented");
}

/** `resource_events` for one object: newest first, mix of Normal/Warning over
 *  the demo (some objects have none). */
export function demoEvents(_namespace: string, _kind: string, _name: string): ResourceEvents_Serialize {
  void [_namespace, _kind, _name];
  throw new Error("CS-21-0 stub: demoEvents not implemented");
}
