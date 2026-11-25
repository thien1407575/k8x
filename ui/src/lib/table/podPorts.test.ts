/**
 * CS-40 acceptance tests (slice 40-2) — pure Ports helpers
 * (openspec/changes/cs-40-pod-columns-actions/design.md §3). RED until 40-2:
 * the stub in `podPorts.ts` throws.
 */
import { describe, expect, it } from "vitest";
import {
  MAX_PORTS_IN_CELL,
  comparePorts,
  firstPort,
  portsCellText,
  portsFilterStrings,
  portsTooltip,
  tcpPorts,
  type PodPort,
} from "./podPorts";

const http: PodPort = { container: "app", name: "http", port: 8080, protocol: "TCP" };
const metrics: PodPort = { container: "app", name: null, port: 9090, protocol: "TCP" };
const dns: PodPort = { container: "dns", name: "dns-udp", port: 53, protocol: "UDP" };

describe("portsCellText", () => {
  it("joins distinct ports with ', ' (TCP bare, other protocols suffixed)", () => {
    expect(portsCellText([http, metrics])).toBe("8080, 9090");
    expect(portsCellText([http, dns])).toBe("8080, 53/UDP");
  });

  it("none / undefined → an em dash", () => {
    expect(portsCellText([])).toBe("—");
    expect(portsCellText(undefined)).toBe("—");
  });

  it("collapses duplicates (same port + protocol) and keeps spec order", () => {
    const twin: PodPort = { ...http, container: "sidecar" };
    expect(portsCellText([http, twin, metrics])).toBe("8080, 9090");
  });

  it("more than MAX_PORTS_IN_CELL distinct ports → first N then ' +K'", () => {
    expect(MAX_PORTS_IN_CELL).toBe(4);
    const six: PodPort[] = [1, 2, 3, 4, 5, 6].map((n) => ({ container: "app", port: 8000 + n, protocol: "TCP" }));
    expect(portsCellText(six)).toBe("8001, 8002, 8003, 8004 +2");
  });
});

describe("portsTooltip", () => {
  it("one name:port/PROTO per line; nameless → port/PROTO; spec order", () => {
    expect(portsTooltip([http, metrics, dns])).toBe("http:8080/TCP\n9090/TCP\ndns-udp:53/UDP");
  });

  it("no ports → 'No declared ports'", () => {
    expect(portsTooltip([])).toBe("No declared ports");
    expect(portsTooltip(undefined)).toBe("No declared ports");
  });

  it("is plain text: markup in a name stays literal", () => {
    const evil: PodPort = { container: "app", name: "<img src=x>", port: 80, protocol: "TCP" };
    expect(portsTooltip([evil])).toBe("<img src=x>:80/TCP");
  });
});

describe("firstPort / comparePorts", () => {
  it("firstPort is the first declared port in spec order, else null", () => {
    expect(firstPort([metrics, http])).toBe(9090);
    expect(firstPort([])).toBeNull();
    expect(firstPort(undefined)).toBeNull();
  });

  it("ascending / descending on the first port; a pod without ports is LAST in both directions", () => {
    const a = [http]; // 8080
    const b = [dns]; // 53
    const none: PodPort[] = [];
    expect(comparePorts(a, b, "asc")).toBeGreaterThan(0);
    expect(comparePorts(a, b, "desc")).toBeLessThan(0);
    expect(comparePorts(none, a, "asc")).toBeGreaterThan(0);
    expect(comparePorts(none, a, "desc")).toBeGreaterThan(0);
    expect(comparePorts(a, none, "asc")).toBeLessThan(0);
    expect(comparePorts(a, none, "desc")).toBeLessThan(0);
    expect(comparePorts(none, undefined, "asc")).toBe(0);
    expect(comparePorts([http], [{ ...metrics, port: 8080 }], "asc")).toBe(0);
  });
});

describe("portsFilterStrings", () => {
  it("number, number/PROTO and name per port (so typing 8080 or 'http' finds the pod)", () => {
    expect(portsFilterStrings([http, metrics])).toEqual(["8080", "8080/TCP", "http", "9090", "9090/TCP"]);
    expect(portsFilterStrings([])).toEqual([]);
    expect(portsFilterStrings(undefined)).toEqual([]);
  });
});

describe("tcpPorts", () => {
  it("only TCP, spec order, one entry per port number", () => {
    const twin: PodPort = { ...http, container: "sidecar" };
    expect(tcpPorts([dns, http, twin, metrics])).toEqual([http, metrics]);
    expect(tcpPorts([dns])).toEqual([]);
    expect(tcpPorts(undefined)).toEqual([]);
  });
});
