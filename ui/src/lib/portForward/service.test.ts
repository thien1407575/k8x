/**
 * CS-25-2 acceptance (planner-owned, READ-ONLY for the implementer) - pure
 * helpers of `service.ts`: forwardability + disabled reasons, default local
 * port, row<->forward matching, cap, ended labels, popover error copy.
 * Spec: openspec/changes/cs-25-service-port-forward (design.md, ui-ux.md,
 * tasks.md "25-1 kickoff" OQ-25-8/9, "25-2 kickoff").
 */
import { describe, expect, it } from "vitest";
import {
  CAP_REACHED_REASON,
  MAX_FORWARDS_PER_WINDOW,
  capReached,
  defaultLocalPort,
  findServiceForward,
  localhostAddress,
  serviceEndedLabel,
  serviceErrorHeading,
  serviceErrorText,
  serviceForwardModel,
} from "./service";
import type { PortForwardInfo } from "../bindings";

const svc = (spec: Record<string, unknown>): unknown => ({
  apiVersion: "v1",
  kind: "Service",
  metadata: { name: "web", namespace: "shop" },
  spec,
});

const fwd = (over: Partial<PortForwardInfo> & { forwardId: string }): PortForwardInfo => ({
  clusterId: "c1",
  namespace: "shop",
  pod: "web-0",
  remotePort: 8080,
  localPort: 49152,
  localAddress: "127.0.0.1:49152",
  activeConnections: 0,
  totalConnections: 0,
  rejectedConnections: 0,
  connectionErrors: 0,
  bytesToPod: 0,
  bytesFromPod: 0,
  ...over,
});

describe("serviceForwardModel", () => {
  it("lists ports in spec order; absent protocol is TCP; TCP ports with a selector are forwardable", () => {
    const m = serviceForwardModel(
      svc({
        type: "ClusterIP",
        selector: { app: "web" },
        ports: [
          { name: "http", port: 80, targetPort: 8080 },
          { name: "metrics", port: 9100, protocol: "TCP", targetPort: "metrics" },
        ],
      }),
    );
    expect(m.blockedReason).toBeNull();
    expect(m.ports).toEqual([
      { name: "http", port: 80, protocol: "TCP", targetPort: 8080, reason: null },
      { name: "metrics", port: 9100, protocol: "TCP", targetPort: "metrics", reason: null },
    ]);
  });

  it("UDP and SCTP ports are disabled with a per-port reason; TCP siblings stay forwardable", () => {
    const m = serviceForwardModel(
      svc({
        selector: { app: "web" },
        ports: [
          { name: "dns", port: 53, protocol: "UDP", targetPort: 53 },
          { port: 3868, protocol: "SCTP" },
          { name: "http", port: 80 },
        ],
      }),
    );
    expect(m.blockedReason).toBeNull();
    expect(m.ports.map((p) => p.reason)).toEqual(["UDP is not supported", "SCTP is not supported", null]);
    expect(m.ports[1].name).toBeNull();
    expect(m.ports[1].targetPort).toBeNull();
  });

  it("ExternalName: every port disabled with the Service-level reason", () => {
    const m = serviceForwardModel(
      svc({ type: "ExternalName", externalName: "db.example.com", ports: [{ port: 5432 }, { port: 5433 }] }),
    );
    expect(m.blockedReason).toBe("ExternalName Services cannot be forwarded");
    expect(m.ports.map((p) => p.reason)).toEqual([
      "ExternalName Services cannot be forwarded",
      "ExternalName Services cannot be forwarded",
    ]);
  });

  it("no selector (absent or empty): every port disabled with 'Service has no selector'", () => {
    for (const spec of [{ ports: [{ port: 80 }] }, { selector: {}, ports: [{ port: 80 }] }]) {
      const m = serviceForwardModel(svc(spec));
      expect(m.blockedReason).toBe("Service has no selector");
      expect(m.ports[0].reason).toBe("Service has no selector");
    }
  });

  it("ExternalName wins over no-selector (same gate order as the backend)", () => {
    expect(serviceForwardModel(svc({ type: "ExternalName", ports: [{ port: 1 }] })).blockedReason).toBe(
      "ExternalName Services cannot be forwarded",
    );
  });

  it("a Service-level reason wins over a per-port protocol reason", () => {
    const m = serviceForwardModel(svc({ ports: [{ port: 53, protocol: "UDP" }] }));
    expect(m.ports[0].reason).toBe("Service has no selector");
  });

  it("no ports: empty list", () => {
    expect(serviceForwardModel(svc({ selector: { a: "b" } })).ports).toEqual([]);
    expect(serviceForwardModel(svc({ selector: { a: "b" }, ports: [] })).ports).toEqual([]);
  });

  it("never throws on hostile shapes and skips entries without a valid port number", () => {
    for (const doc of [null, undefined, 7, "x", [], {}, { spec: null }, { spec: { ports: "nope" } }]) {
      expect(() => serviceForwardModel(doc)).not.toThrow();
    }
    const m = serviceForwardModel(
      svc({ selector: { a: "b" }, ports: [null, 7, { port: "80" }, { port: 0 }, { port: 70000 }, { port: 8080 }] }),
    );
    expect(m.ports.map((p) => p.port)).toEqual([8080]);
  });
});

describe("defaultLocalPort (design.md pinned rule)", () => {
  it("service port >= 1024 and unused => the service port", () => {
    expect(defaultLocalPort(8080, [])).toBe(8080);
    expect(defaultLocalPort(1024, [])).toBe(1024);
    expect(defaultLocalPort(65535, [])).toBe(65535);
  });

  it("service port < 1024 => 0 (auto)", () => {
    expect(defaultLocalPort(80, [])).toBe(0);
    expect(defaultLocalPort(1023, [])).toBe(0);
  });

  it("service port already used as localPort by ANY active forward of the window => 0", () => {
    expect(defaultLocalPort(8080, [{ localPort: 3000 }, { localPort: 8080 }])).toBe(0);
    expect(defaultLocalPort(8080, [{ localPort: 3000 }])).toBe(8080);
  });
});

describe("findServiceForward (row <-> forward matching)", () => {
  const list = [
    fwd({ forwardId: "pod", pod: "web-0" }),
    fwd({ forwardId: "a", service: "web", servicePort: 80, localPort: 8080 }),
    fwd({ forwardId: "b", service: "web", servicePort: 9100, localPort: 9100 }),
    fwd({ forwardId: "c", service: "web", servicePort: 80, localPort: 8081 }),
    fwd({ forwardId: "d", service: "web", servicePort: 80, namespace: "other", localPort: 9999 }),
    fwd({ forwardId: "e", service: "api", servicePort: 80, localPort: 7000 }),
  ];

  it("matches (namespace, service, servicePort); the LAST match wins (most recent forward)", () => {
    expect(findServiceForward(list, "shop", "web", 80)?.forwardId).toBe("c");
    expect(findServiceForward(list, "shop", "web", 9100)?.forwardId).toBe("b");
  });

  it("does not match another namespace, another Service, another port, or a pod forward", () => {
    expect(findServiceForward(list, "shop", "web", 81)).toBeUndefined();
    expect(findServiceForward(list, "other", "web", 80)?.forwardId).toBe("d");
    expect(findServiceForward(list, "nope", "web", 80)).toBeUndefined();
    expect(findServiceForward([list[0]], "shop", "web", 8080)).toBeUndefined();
  });
});

describe("cap + addresses + labels", () => {
  it("capReached at 8 forwards (any kind), not at 7", () => {
    expect(MAX_FORWARDS_PER_WINDOW).toBe(8);
    expect(CAP_REACHED_REASON).toBe("Port-forward limit reached (8 per window)");
    expect(capReached(Array.from({ length: 7 }))).toBe(false);
    expect(capReached(Array.from({ length: 8 }))).toBe(true);
    expect(capReached(Array.from({ length: 9 }))).toBe(true);
    expect(capReached([])).toBe(false);
  });

  it("localhostAddress is localhost:<port>", () => {
    expect(localhostAddress(8080)).toBe("localhost:8080");
    expect(localhostAddress(49152)).toBe("localhost:49152");
  });

  it("ended labels per reason (ui-ux.md)", () => {
    expect(serviceEndedLabel({ kind: "podNotFound" })).toBe("Ended: pod no longer exists");
    expect(serviceEndedLabel({ kind: "clusterDisconnected" })).toBe("Ended: cluster disconnected");
    expect(serviceEndedLabel({ kind: "forbidden" })).toBe("Ended: permission denied");
    expect(serviceEndedLabel({ kind: "listenerFailed" })).toBe("Ended: local listener failed");
  });
});

describe("popover error copy (ui-ux.md, OQ-25-8/9/15)", () => {
  // The backend sends these Service-state failures as wire kind `invalid`
  // (OQ-25-8); the UI must NOT tell the user to "check the port" for them.
  const STATE_MESSAGES = [
    "No ready endpoints",
    "ExternalName services cannot be port-forwarded",
    "Service has no selector, so there are no pods to forward to",
  ];

  it("Service-state invalids keep the 'Cannot forward to <service>' heading and the text verbatim", () => {
    for (const message of STATE_MESSAGES) {
      const err = { kind: "invalid", message };
      expect(serviceErrorHeading(err, "web")).toBe("Cannot forward to web");
      expect(serviceErrorText(err)).toBe(message);
    }
  });

  it("any other invalid (port in use, not declared, UDP, bad port) => 'Check the port'", () => {
    for (const message of [
      "Port 8080 is already in use",
      "Port 81 is not declared on this Service",
      "Port 53 is UDP; only TCP can be forwarded",
    ]) {
      const err = { kind: "invalid", message };
      expect(serviceErrorHeading(err, "web")).toBe("Check the port");
      expect(serviceErrorText(err)).toBe(message);
    }
  });

  it("k8s => 'reason - hint' with an em dash; notFound/auth => message; heading is the service heading", () => {
    const k8s = { kind: "k8s", code: 403, reason: "Forbidden", hint: "need create pods/portforward in shop" };
    expect(serviceErrorHeading(k8s, "web")).toBe("Cannot forward to web");
    expect(serviceErrorText(k8s)).toBe("Forbidden — need create pods/portforward in shop");
    const nf = { kind: "notFound", message: "Cluster is not connected" };
    expect(serviceErrorHeading(nf, "web")).toBe("Cannot forward to web");
    expect(serviceErrorText(nf)).toBe("Cluster is not connected");
  });

  it("an Error uses its message; anything else gets a static fallback (never throws, no raw object text)", () => {
    expect(serviceErrorText(new Error("Port forwarding needs the k8x desktop app."))).toBe(
      "Port forwarding needs the k8x desktop app.",
    );
    for (const odd of [null, undefined, 7, "boom", {}]) {
      const text = serviceErrorText(odd);
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toContain("[object");
      expect(() => serviceErrorHeading(odd, "web")).not.toThrow();
    }
  });
});
