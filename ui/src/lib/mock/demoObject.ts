/**
 * CS-21-2c web-demo object JSON (openspec/changes/cs-21-nav-inspector,
 * tasks.md "21-2c kickoff" OQ-c ruling, option 2): a NEW module — `demo.ts`
 * stays frozen, no YAML parser, no dependency.
 *
 * `resourceObjectView` needs compact JSON while `demo.ts` only exposes YAML
 * (`demoManifest`) and keeps its `DOCS` aggregate private. The per-group data
 * files already EXPORT their document builders (`CORE_DOCS`, `APPS_DOCS`, …);
 * this module reuses them on `demoTable` rows, so the demo JSON view and the
 * demo YAML manifest describe the SAME object. Secret documents keep the
 * backend mask (`<masked>` values, `masked: true`) — the builders never emit
 * a real value.
 *
 * Fake, deterministic fixture data only (the sibling modules' rules apply:
 * `example.com` / `10.0.x.x`, timestamps from `DEMO_ANCHOR`). No env, no
 * `window`, no `@tauri-apps/*`; consumed ONLY from the mock branch of
 * `lib/api.ts` behind `isMockMode()` + `VITE_K8X_DEMO`.
 */
import type { ObjectView, ResourceRef, TableRow_Serialize } from "../bindings";
import { gvrKey } from "../discovery/kinds";
import { demoDiscovery, demoTable } from "./demo";
import { APPS_DOCS } from "./demoApps";
import { BATCH_DOCS } from "./demoBatch";
import { CERTMANAGER_DOCS } from "./demoCertManager";
import { CORE_DOCS } from "./demoCore";
import { demoServedDoc, demoServedTable } from "./demoMatrix";
import { NETWORK_DOCS } from "./demoNetwork";
import { RBAC_DOCS } from "./demoRbac";
import type { DemoDoc } from "./demoShared";
import { STORAGE_DOCS } from "./demoStorage";

/** Same aggregate `demo.ts` builds privately — from the exported parts. */
const DOCS: Readonly<Record<string, (r: TableRow_Serialize) => DemoDoc>> = {
  ...CORE_DOCS,
  ...APPS_DOCS,
  ...BATCH_DOCS,
  ...NETWORK_DOCS,
  ...STORAGE_DOCS,
  ...RBAC_DOCS,
  ...CERTMANAGER_DOCS,
};

/** Discovery kind/apiVersion by gvr key (Map — never a prototype lookup). */
const INFO_BY_KEY: ReadonlyMap<string, { kind: string; group: string; version: string }> = new Map(
  demoDiscovery().resources.map((r) => [gvrKey(r), { kind: r.kind, group: r.group, version: r.version }]),
);

/**
 * What `resource_object_view` returns for a demo row: compact JSON of the
 * normalized document (Secret values already `<masked>`), `masked` for a
 * Secret kind, `truncated: false` (demo documents are small). `null` when the
 * ref is not a demo row — the adapter turns that into the same 404 `IpcError`
 * as `viewManifest`. A fresh object every call (row is a deep copy, the doc
 * is rebuilt, the JSON string is new).
 */
export function demoObjectView(ref: ResourceRef): ObjectView | null {
  const key = gvrKey(ref);
  const info = INFO_BY_KEY.get(key);
  // `Object.hasOwn` so a prototype key ("constructor", …) never resolves.
  if (info === undefined || !Object.hasOwn(DOCS, key)) return null;
  const table = demoTable(key);
  if (table === null) return null;
  const row = table.rows.find(
    (r) => r.name === ref.name && (r.namespace === null || r.namespace === ref.namespace),
  );
  if (row === undefined) return null;
  const masked = info.kind === "Secret";
  const apiVersion = info.group === "" ? info.version : `${info.group}/${info.version}`;
  const doc: DemoDoc = { apiVersion, kind: info.kind, ...DOCS[key](row) };
  // CS-21-2d OQ-k (cheap only): `uid` already comes from the builders
  // (`meta(r)`); give pods ONE controller ownerReference so the web demo
  // shows Controlled By. A demo Deployment of the same app + namespace when
  // it exists (the link resolves through discovery); otherwise the pod's
  // ReplicaSet (not a demo kind ⇒ the plain-text path). No new demo kinds.
  if (info.kind === "Pod") {
    const m = doc.metadata;
    if (typeof m === "object" && m !== null && !Array.isArray(m)) {
      // Same app rule as demoCore's `appName` (pod name minus the two
      // generated suffix segments); the ReplicaSet name drops only the last.
      const app = row.name.split("-").slice(0, -2).join("-") || row.name;
      const deployment = demoTable("apps/v1/deployments")?.rows.find(
        (r) => r.name === app && r.namespace === row.namespace,
      );
      const owner =
        deployment !== undefined
          ? { apiVersion: "apps/v1", kind: "Deployment", name: deployment.name, uid: deployment.uid, controller: true }
          : {
              apiVersion: "apps/v1",
              kind: "ReplicaSet",
              name: row.name.split("-").slice(0, -1).join("-") || row.name,
              uid: `demo-rs-${row.uid}`,
              controller: true,
            };
      (m as Record<string, unknown>).ownerReferences = [owner];
    }
  }
  return {
    json: JSON.stringify(doc),
    kind: info.kind,
    apiVersion,
    masked,
    truncated: false,
  };
}

/**
 * CS-54 demo variant of {@link demoObjectView}: the document of the row the
 * demo SERVES (`demoServedTable`: matrix rows, pod model, Age-corrected
 * `createdAt`) built by `demoServedDoc` — so the pod's containers, IP and
 * controller (`ownerReferences` → ReplicaSet) come from the pod model, not
 * from the 21-2d Deployment shortcut above. Anchor-based: `api.ts` rebases
 * the returned `json` ONCE (`demoClock`). `null` when the ref is not a served
 * demo row. `demoObjectView` itself is unchanged (frozen by its tests).
 */
export function demoServedObjectView(ref: ResourceRef): ObjectView | null {
  const key = gvrKey(ref);
  const info = INFO_BY_KEY.get(key);
  if (info === undefined || !Object.hasOwn(DOCS, key)) return null;
  const table = demoServedTable(key);
  if (table === null) return null;
  const row = table.rows.find((r) => r.name === ref.name && (r.namespace === null || r.namespace === ref.namespace));
  if (row === undefined) return null;
  const body = demoServedDoc(key, row);
  if (body === null) return null;
  const apiVersion = info.group === "" ? info.version : `${info.group}/${info.version}`;
  const doc: DemoDoc = { apiVersion, kind: info.kind, ...body };
  return {
    json: JSON.stringify(doc),
    kind: info.kind,
    apiVersion,
    masked: info.kind === "Secret",
    truncated: false,
  };
}
