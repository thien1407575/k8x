/**
 * CS-08b-2 acceptance tests — pure pod-spec text helpers
 * (openspec/changes/cs-08b-2-pod-spec/design.md §TypeScript).
 */
import { describe, expect, it } from "vitest";
import type { PodSpecDescribe, ProbeInfo, VolumeSourceInfo } from "../api";
import {
  affinityText,
  hasPodSpecDetails,
  isHostPathVolume,
  mountText,
  nodeSelectorText,
  probeHandlerText,
  probeText,
  projectedSourceText,
  tolerationText,
  volumeSourceText,
} from "./podSpec";
import { EMPTY_POD_SPEC, MOCK_POD_SPEC } from "./podSpec.fixtures";

const SPEC = MOCK_POD_SPEC["checkout-api-7d9f8b6c4-x2k9p"];

describe("volumeSourceText", () => {
  it("renders every source kind (names/types only)", () => {
    const cases: Array<[VolumeSourceInfo, string]> = [
      [{ type: "secret", secretName: "api-tls", optional: false }, "secret api-tls"],
      [{ type: "secret", secretName: null, optional: true }, "secret — (optional)"],
      [{ type: "configMap", name: "app-config", optional: true }, "configmap app-config (optional)"],
      [{ type: "persistentVolumeClaim", claimName: "data", readOnly: true }, "pvc data (read-only)"],
      [{ type: "persistentVolumeClaim", claimName: "data", readOnly: false }, "pvc data"],
      [{ type: "emptyDir", medium: "Memory", sizeLimit: "256Mi" }, "emptyDir medium=Memory limit=256Mi"],
      [{ type: "emptyDir", medium: null, sizeLimit: null }, "emptyDir"],
      [{ type: "hostPath", path: "/var/log", hostPathType: "DirectoryOrCreate" }, "hostPath /var/log (DirectoryOrCreate)"],
      [{ type: "hostPath", path: "/", hostPathType: null }, "hostPath /"],
      [{ type: "downwardApi" }, "downward API"],
      [
        { type: "csi", driver: "secrets-store.csi.k8s.io", readOnly: true, nodePublishSecretName: "csi-creds" },
        "csi secrets-store.csi.k8s.io (read-only) secret csi-creds",
      ],
      [{ type: "csi", driver: "d", readOnly: false, nodePublishSecretName: null }, "csi d"],
      [{ type: "ephemeral", storageClass: "fast" }, "ephemeral storageClass=fast"],
      [{ type: "ephemeral", storageClass: null }, "ephemeral"],
      [{ type: "nfs", server: "nfs.local", path: "/exports", readOnly: true }, "nfs nfs.local:/exports (read-only)"],
      [{ type: "other", kind: "flexVolume" }, "flexVolume"],
      [{ type: "unknown" }, "unknown source"],
    ];
    for (const [src, text] of cases) {
      expect(volumeSourceText(src), JSON.stringify(src)).toBe(text);
    }
  });

  it("projected lists its sources; the service account token shows type + expiry only", () => {
    expect(volumeSourceText(SPEC.volumes[2].source)).toBe(
      "projected: service account token (expires 3607s), configmap kube-root-ca.crt, downward API",
    );
    expect(volumeSourceText({ type: "projected", sources: [] })).toBe("projected");
    expect(projectedSourceText({ type: "serviceAccountToken", expirationSeconds: null })).toBe("service account token");
    expect(projectedSourceText({ type: "secret", name: "s1", optional: true })).toBe("secret s1 (optional)");
    expect(projectedSourceText({ type: "configMap", name: null, optional: false })).toBe("configmap —");
    expect(projectedSourceText({ type: "other", kind: "clusterTrustBundle" })).toBe("clusterTrustBundle");
    expect(projectedSourceText({ type: "unknown" })).toBe("unknown");
  });

  it("sanitizes cluster strings again (control/bidi → U+FFFD)", () => {
    const text = volumeSourceText({ type: "secret", secretName: "a\u202Eb\u001b[31m", optional: false });
    expect(text).not.toContain("\u202E");
    expect(text).not.toContain("\u001b");
    expect(text.startsWith("secret a")).toBe(true);
  });

  it("isHostPathVolume flags only hostPath", () => {
    expect(SPEC.volumes.map(isHostPathVolume)).toEqual([false, false, false, false, true, false]);
  });
});

describe("mountText", () => {
  it("kubectl style: path from volume (ro|rw[, subPath])", () => {
    expect(mountText({ name: "config", mountPath: "/etc/checkout", subPath: null, readOnly: true })).toBe(
      "/etc/checkout from config (ro)",
    );
    expect(mountText({ name: "data", mountPath: "/data", subPath: "checkout", readOnly: false })).toBe(
      "/data from data (rw, subPath checkout)",
    );
    expect(mountText({ name: "d", mountPath: "/d", subPath: "", readOnly: false })).toBe("/d from d (rw)");
  });
});

describe("probes", () => {
  const timing = (handler: ProbeInfo["handler"]): ProbeInfo => ({
    handler,
    initialDelaySecs: 10,
    timeoutSecs: 1,
    periodSecs: 10,
    successThreshold: 1,
    failureThreshold: 3,
  });

  it("handler text per type", () => {
    expect(probeHandlerText({ type: "exec", command: "sh" })).toBe("exec (sh)");
    expect(probeHandlerText({ type: "exec", command: null })).toBe("exec");
    expect(
      probeHandlerText({ type: "httpGet", scheme: "HTTP", host: null, port: "8080", path: "/healthz", headers: [] }),
    ).toBe("http-get http://:8080/healthz");
    expect(
      probeHandlerText({
        type: "httpGet",
        scheme: "HTTPS",
        host: "h.example",
        port: "https",
        path: "/ready",
        headers: ["Authorization", "X-Probe"],
      }),
    ).toBe("http-get https://h.example:https/ready (headers: Authorization, X-Probe)");
    expect(probeHandlerText({ type: "tcpSocket", host: null, port: "5432" })).toBe("tcp-socket :5432");
    expect(probeHandlerText({ type: "tcpSocket", host: "db", port: "pg" })).toBe("tcp-socket db:pg");
    expect(probeHandlerText({ type: "grpc", port: 9090, service: null })).toBe("grpc :9090");
    expect(probeHandlerText({ type: "grpc", port: 9090, service: "health" })).toBe("grpc :9090 service=health");
    expect(probeHandlerText({ type: "unknown" })).toBe("unknown handler");
  });

  it("probeText appends kubectl timing", () => {
    expect(probeText(timing({ type: "httpGet", scheme: "HTTP", host: null, port: "8080", path: "/healthz", headers: [] }))).toBe(
      "http-get http://:8080/healthz delay=10s timeout=1s period=10s #success=1 #failure=3",
    );
    expect(probeText(SPEC.containers[0].startup as ProbeInfo)).toBe(
      "exec (sh) delay=0s timeout=1s period=5s #success=1 #failure=30",
    );
  });
});

describe("scheduling", () => {
  it("tolerationText follows kubectl", () => {
    expect(tolerationText(SPEC.tolerations[0])).toBe("node.kubernetes.io/not-ready:NoExecute op=Exists for 300s");
    expect(tolerationText(SPEC.tolerations[2])).toBe("dedicated=checkout:NoSchedule");
    expect(
      tolerationText({ key: null, operator: "Exists", value: null, effect: null, tolerationSeconds: null }),
    ).toBe("op=Exists");
    expect(tolerationText({ key: null, operator: null, value: null, effect: null, tolerationSeconds: null })).toBe("—");
  });

  it("nodeSelectorText = key=value", () => {
    expect(nodeSelectorText(SPEC.nodeSelector[0])).toBe("kubernetes.io/os=linux");
  });

  it("affinityText lists non-zero groups only", () => {
    expect(affinityText(null)).toBe("—");
    expect(affinityText(SPEC.affinity)).toBe("node affinity: 1 required, 0 preferred · pod anti-affinity: 0 required, 1 preferred");
    expect(
      affinityText({
        nodeRequiredTerms: 0,
        nodePreferredTerms: 0,
        podAffinityRequired: 2,
        podAffinityPreferred: 0,
        podAntiAffinityRequired: 0,
        podAntiAffinityPreferred: 0,
      }),
    ).toBe("pod affinity: 2 required, 0 preferred");
  });
});

describe("hasPodSpecDetails", () => {
  it("false only when there is nothing to show", () => {
    expect(hasPodSpecDetails(EMPTY_POD_SPEC)).toBe(false);
    const bare: PodSpecDescribe = {
      ...structuredClone(EMPTY_POD_SPEC),
      containers: [{ name: "api", kind: "main", mounts: [], liveness: null, readiness: null, startup: null }],
    };
    expect(hasPodSpecDetails(bare)).toBe(false);
    expect(hasPodSpecDetails(SPEC)).toBe(true);
    expect(hasPodSpecDetails({ ...bare, nodeSelector: [{ key: "k", value: "v" }] })).toBe(true);
    expect(hasPodSpecDetails({ ...bare, affinity: SPEC.affinity })).toBe(true);
    const withProbe = structuredClone(bare);
    withProbe.containers[0].readiness = SPEC.containers[0].readiness;
    expect(hasPodSpecDetails(withProbe)).toBe(true);
  });
});
