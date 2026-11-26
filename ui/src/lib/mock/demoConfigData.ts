/**
 * CS-24 24-2 web-demo config/secret data (OQ-24-24). Fake, deterministic
 * fixture data ONLY — consumed exclusively from the mock branch of
 * `lib/api.ts` behind `isMockMode()` + `VITE_K8X_DEMO` (the sibling modules'
 * rules apply: no env, no `window`, no `@tauri-apps/*`).
 *
 * Secret VALUES exist only in `demoSecretReveal` and are obviously fake
 * markers (`K8X-FAKE-MARKER-*`); the key list carries names + fake decoded
 * sizes, never a value. Known demo rows reuse the SAME documents as
 * `demoObjectView` (`CORE_DOCS`); unknown names get a generic fallback so
 * the web demo works for any object the table links to (documented mock
 * convenience — the real command 404s there).
 */
import type { ConfigMapData, PodConfigRefs, PodEnvironment, ResourceRef, SecretKeys, SecretReveal, TableRow_Serialize } from "../bindings";
import { demoTable } from "./demo";
import { CORE_DOCS } from "./demoCore";
import { demoPodEnv } from "./demoPods";

/** Find a demo row by name + namespace (demoObjectView rule). */
function findRow(gvr: string, namespace: string, name: string): TableRow_Serialize | undefined {
  return demoTable(gvr)?.rows.find((r) => r.name === name && (r.namespace === null || r.namespace === namespace));
}

/** The `data` record of a demo ConfigMap document (string values only). */
function cmDataOf(row: TableRow_Serialize | undefined): Record<string, string> {
  if (row === undefined) return { mode: "production", "log-level": "info" };
  const doc = CORE_DOCS["v1/configmaps"](row);
  const data = doc.data;
  const out: Record<string, string> = {};
  if (typeof data === "object" && data !== null) {
    for (const [k, v] of Object.entries(data)) if (typeof v === "string") out[k] = v;
  }
  return out;
}

/** Key names of a demo Secret document (values stay masked in the doc). */
function secretKeysOf(row: TableRow_Serialize | undefined): string[] {
  if (row === undefined) return ["token"];
  const doc = CORE_DOCS["v1/secrets"](row);
  const data = doc.data;
  if (typeof data !== "object" || data === null) return ["token"];
  return Object.keys(data).sort();
}

/** Deterministic FAKE decoded size (never derived from a value). */
function fakeSize(key: string): number {
  return 8 + key.length * 4;
}

/** ConfigMap data of a demo row (or the generic fallback). Never bytes. */
export function demoConfigMapData(namespace: string, name: string): ConfigMapData {
  const data = cmDataOf(findRow("v1/configmaps", namespace, name));
  return {
    entries: Object.keys(data)
      .sort()
      .map((key) => ({ key, value: data[key] ?? "", truncated: false })),
    binary: [],
    truncated: false,
  };
}

/** Secret key list: names + fake decoded sizes. NO value field. */
export function demoSecretKeys(namespace: string, name: string): SecretKeys {
  const row = findRow("v1/secrets", namespace, name);
  return {
    keys: secretKeysOf(row).map((key) => ({ key, byteLen: fakeSize(key), binary: false })),
    secretType: row?.cells[1] ?? "Opaque",
    truncated: false,
  };
}

/**
 * One fake reveal. A KNOWN demo Secret with a missing key returns `null`
 * (the adapter turns that into the same 404 as the real command); any other
 * combination returns an obviously fake marker text. Non-Secret targets are
 * rejected by the adapter before this is called.
 */
export function demoSecretReveal(target: ResourceRef, key: string): SecretReveal | null {
  const row = findRow("v1/secrets", target.namespace ?? "", target.name);
  if (row !== undefined && !secretKeysOf(row).includes(key)) return null;
  const value = `K8X-FAKE-MARKER-${target.name}-${key}`;
  return { type: "text", value, byteLen: value.length };
}

/**
 * CS-34-4b demo pod environment: fake rows only (the mock does not take the pod
 * name). Secret rows are ALWAYS `masked`; values exist only via `demoSecretReveal`.
 */
export function demoPodEnvironment(namespace: string, pod?: string): PodEnvironment {
  // CS-54 D3: a pod of the demo model gets ITS containers/vars (no more
  // `migrate`/`web` for a pod that runs `api`); any other name keeps the
  // generic fixture below (api.configData.test.ts pins it).
  const modeled = pod === undefined ? null : demoPodEnv(namespace, pod);
  if (modeled !== null) return modeled;
  return {
    containers: [
      {
        container: "migrate",
        kind: "init",
        vars: [
          { name: "DB_HOST", source: { type: "literal" }, value: { type: "value", value: "postgres.demo.svc", truncated: false } },
          {
            name: "DB_PASSWORD",
            source: { type: "secretKey", object: "db-creds", key: "password", optional: false },
            value: { type: "masked", byteLen: 8, binary: false },
          },
        ],
        envFromIssues: [],
      },
      {
        container: "web",
        kind: "main",
        vars: [
          {
            name: "LOG_LEVEL",
            source: { type: "configMapKey", object: "app-config", key: "LOG_LEVEL", optional: false },
            value: { type: "value", value: "info", truncated: false },
          },
          { name: "POD_IP", source: { type: "field", path: "status.podIP" }, value: { type: "value", value: "10.0.2.14", truncated: false } },
          {
            name: "FEATURE_X",
            source: { type: "configMapKey", object: "feature-flags", key: "FEATURE_X", optional: true },
            value: { type: "missing" },
          },
        ],
        envFromIssues: [{ kind: "secret", object: "registry-auth", prefix: "", optional: false, reason: "forbidden" }],
      },
    ],
    mounts: [
      { container: "web", mountPath: "/etc/tls", subPath: null, volume: "tls", kind: "secret", object: "web-tls", readOnly: true },
    ],
    truncated: false,
  };
}

/**
 * Pod config refs built from the demo ConfigMaps/Secrets of the namespace
 * (the mock does not take/validate the pod name — documented convenience;
 * the real command 404s for an unknown pod). Secret refs are ALWAYS masked;
 * values exist only via `demoSecretReveal`.
 */
export function demoPodConfigRefs(namespace: string): PodConfigRefs {
  const cms = (demoTable("v1/configmaps")?.rows ?? []).filter((r) => r.namespace === namespace).slice(0, 2);
  const secrets = (demoTable("v1/secrets")?.rows ?? []).filter((r) => r.namespace === namespace).slice(0, 2);
  const envName = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const refs: PodConfigRefs = { env: [], envFrom: [], volumes: [], truncated: false };
  for (const r of cms) {
    const data = cmDataOf(r);
    const keys = Object.keys(data).sort();
    const first = keys[0];
    if (first !== undefined) {
      refs.env.push({
        container: "app",
        name: envName(first),
        kind: "configMap",
        object: r.name,
        key: first,
        value: { type: "value", value: data[first] ?? "", truncated: false },
      });
    }
    refs.envFrom.push({ container: "app", kind: "configMap", object: r.name, prefix: "", optional: false, keys: { type: "keys", keys, truncated: false } });
    refs.volumes.push({ volume: r.name, kind: "configMap", object: r.name, optional: false, keys: { type: "keys", keys, truncated: false } });
  }
  for (const r of secrets) {
    const keys = secretKeysOf(r);
    const first = keys[0];
    if (first !== undefined) {
      refs.env.push({
        container: "app",
        name: envName(first),
        kind: "secret",
        object: r.name,
        key: first,
        value: { type: "masked", byteLen: fakeSize(first), binary: false },
      });
    }
    refs.envFrom.push({ container: "app", kind: "secret", object: r.name, prefix: "", optional: false, keys: { type: "keys", keys, truncated: false } });
    if (r.name.includes("tls")) {
      refs.volumes.push({ volume: r.name, kind: "secret", object: r.name, optional: false, keys: { type: "keys", keys, truncated: false } });
    }
  }
  return refs;
}