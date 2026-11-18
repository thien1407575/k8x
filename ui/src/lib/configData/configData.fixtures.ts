/**
 * CS-24 24-2 kickoff fixtures for the red tests (READ-ONLY for the worker).
 * Fake marker values only — never a real secret.
 */
import type { ConfigMapData, PodConfigRefs, ResourceRef, SecretKeys, SecretReveal } from "../bindings";

export const MARKER = "K8X-FAKE-MARKER-0001";
export const MARKER2 = "K8X-FAKE-MARKER-0002";

export const cmTarget: ResourceRef = { group: "", version: "v1", resource: "configmaps", namespace: "demo", name: "app-config" };
export const secretTarget: ResourceRef = { group: "", version: "v1", resource: "secrets", namespace: "demo", name: "db-creds" };
export const otherSecretTarget: ResourceRef = { ...secretTarget, name: "other-creds" };

export const secretKeys = (): SecretKeys => ({
  keys: [
    { key: "api-token", byteLen: 20, binary: false },
    { key: "blob.bin", byteLen: 512, binary: true },
    { key: "password", byteLen: 8, binary: false },
  ],
  secretType: "Opaque",
  truncated: false,
});

export const configMapData = (): ConfigMapData => ({
  entries: [
    { key: "LOG_LEVEL", value: "info", truncated: false },
    { key: "app.properties", value: "server.port=8080\nserver.name=demo", truncated: true },
  ],
  binary: [{ key: "logo.png", byteLen: 512 }],
  truncated: false,
});

export const textReveal = (value: string = MARKER): SecretReveal => ({ type: "text", value, byteLen: value.length });

/** Pod "Config & env" fixture: pod `web-pod` in namespace `checkout`. */
export const podRefs = (): PodConfigRefs => ({
  env: [
    { container: "web", name: "LOG_LEVEL", kind: "configMap", object: "app-config", key: "LOG_LEVEL", value: { type: "value", value: "info", truncated: false } },
    { container: "web", name: "DB_PASSWORD", kind: "secret", object: "db-creds", key: "password", value: { type: "masked", byteLen: 8, binary: false } },
    { container: "web", name: "API_KEY", kind: "secret", object: "api-keys", key: "token", value: { type: "masked", byteLen: 20, binary: false } },
    { container: "web", name: "APP_CONFIG", kind: "configMap", object: "app-config", key: "app.properties", value: { type: "value", value: "server.port=8080", truncated: true } },
    { container: "web", name: "API_URL", kind: "configMap", object: "missing-cm", key: "url", value: { type: "notFound" } },
    { container: "web", name: "TOKEN", kind: "secret", object: "locked", key: "token", value: { type: "forbidden" } },
  ],
  envFrom: [
    { container: "web", kind: "configMap", object: "app-config", prefix: "APP_", optional: true, keys: { type: "keys", keys: ["LOG_LEVEL", "app.properties"], truncated: false } },
    { container: "web", kind: "secret", object: "db-creds", prefix: "", optional: false, keys: { type: "keys", keys: ["password", "username"], truncated: false } },
    { container: "web", kind: "configMap", object: "gone", prefix: "", optional: true, keys: { type: "notFound" } },
  ],
  volumes: [
    { volume: "cfg", kind: "configMap", object: "app-config", optional: false, keys: { type: "keys", keys: ["LOG_LEVEL"], truncated: false } },
    { volume: "certs", kind: "secret", object: "tls-cert", optional: true, keys: { type: "notFound" } },
    { volume: "locked-vol", kind: "secret", object: "locked", optional: false, keys: { type: "forbidden" } },
  ],
  truncated: false,
});

export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
