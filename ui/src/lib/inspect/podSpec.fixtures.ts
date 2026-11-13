/**
 * Fixture pod spec for mock mode + tests (CS-08b-2 — READ-ONLY for the
 * implementer; openspec/changes/cs-08b-2-pod-spec/design.md §UI adapter).
 *
 * Keyed by pod name (the CS-08a describe fixture pod: main `api`, init
 * `migrate`). Static values only — no clock, no real cluster data, no secret
 * values (names/types only, exactly what the Rust DTO can carry).
 */
import type { PodSpecDescribe } from "../api";

/** Payload for a pod with no volumes/probes/scheduling constraints. */
export const EMPTY_POD_SPEC: PodSpecDescribe = {
  volumes: [],
  containers: [],
  tolerations: [],
  nodeSelector: [],
  affinity: null,
  truncated: false,
};

const TIMING = { timeoutSecs: 1, successThreshold: 1, failureThreshold: 3 } as const;

export const MOCK_POD_SPEC: Readonly<Record<string, PodSpecDescribe>> = {
  "checkout-api-7d9f8b6c4-x2k9p": {
    volumes: [
      { name: "config", source: { type: "configMap", name: "checkout-config", optional: false } },
      { name: "api-tls", source: { type: "secret", secretName: "checkout-api-tls", optional: false } },
      {
        name: "kube-api-access-7xk2p",
        source: {
          type: "projected",
          sources: [
            { type: "serviceAccountToken", expirationSeconds: 3607 },
            { type: "configMap", name: "kube-root-ca.crt", optional: false },
            { type: "downwardApi" },
          ],
        },
      },
      { name: "data", source: { type: "persistentVolumeClaim", claimName: "checkout-data", readOnly: false } },
      { name: "host-logs", source: { type: "hostPath", path: "/var/log", hostPathType: "DirectoryOrCreate" } },
      { name: "scratch", source: { type: "emptyDir", medium: "Memory", sizeLimit: "256Mi" } },
    ],
    containers: [
      {
        name: "api",
        kind: "main",
        mounts: [
          { name: "config", mountPath: "/etc/checkout", subPath: null, readOnly: true },
          { name: "api-tls", mountPath: "/etc/tls", subPath: null, readOnly: true },
          {
            name: "kube-api-access-7xk2p",
            mountPath: "/var/run/secrets/kubernetes.io/serviceaccount",
            subPath: null,
            readOnly: true,
          },
          { name: "data", mountPath: "/data", subPath: "checkout", readOnly: false },
          { name: "host-logs", mountPath: "/host/log", subPath: null, readOnly: true },
        ],
        liveness: {
          handler: { type: "httpGet", scheme: "HTTP", host: null, port: "8080", path: "/healthz", headers: ["X-Probe"] },
          initialDelaySecs: 10,
          periodSecs: 10,
          ...TIMING,
        },
        readiness: {
          handler: { type: "httpGet", scheme: "HTTP", host: null, port: "http", path: "/ready", headers: [] },
          initialDelaySecs: 0,
          periodSecs: 5,
          ...TIMING,
        },
        startup: {
          handler: { type: "exec", command: "sh" },
          initialDelaySecs: 0,
          periodSecs: 5,
          timeoutSecs: 1,
          successThreshold: 1,
          failureThreshold: 30,
        },
      },
      {
        name: "migrate",
        kind: "init",
        mounts: [
          { name: "config", mountPath: "/etc/checkout", subPath: null, readOnly: true },
          { name: "scratch", mountPath: "/tmp", subPath: null, readOnly: false },
        ],
        liveness: null,
        readiness: null,
        startup: null,
      },
    ],
    tolerations: [
      { key: "node.kubernetes.io/not-ready", operator: "Exists", value: null, effect: "NoExecute", tolerationSeconds: 300 },
      { key: "node.kubernetes.io/unreachable", operator: "Exists", value: null, effect: "NoExecute", tolerationSeconds: 300 },
      { key: "dedicated", operator: "Equal", value: "checkout", effect: "NoSchedule", tolerationSeconds: null },
    ],
    nodeSelector: [
      { key: "kubernetes.io/os", value: "linux" },
      { key: "topology.kubernetes.io/zone", value: "eu-1b" },
    ],
    affinity: {
      nodeRequiredTerms: 1,
      nodePreferredTerms: 0,
      podAffinityRequired: 0,
      podAffinityPreferred: 0,
      podAntiAffinityRequired: 0,
      podAntiAffinityPreferred: 1,
    },
    truncated: false,
  },
};
