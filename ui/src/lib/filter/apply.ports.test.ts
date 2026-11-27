/**
 * CS-40 acceptance tests (slice 40-2) — the pods text filter also matches the
 * declared ports (openspec/changes/cs-40-pod-columns-actions/design.md §3.5).
 * RED until 40-2 (`columnsOf` in `apply.ts` does not include ports yet).
 */
import { describe, expect, it } from "vitest";
import { applyLocalFilter } from "./apply";
import type { PodRow } from "../api";
import { MOCK_PODS } from "../mock-data";
import type { PodPort } from "../table/podPorts";

type PodWithPorts = PodRow & { ports?: PodPort[] };

function withPorts(row: PodRow, ports: PodPort[]): PodRow {
  const r: PodWithPorts = { ...row, ports };
  return r;
}

const web = withPorts(MOCK_PODS[0], [{ container: "app", name: "http-web", port: 8080, protocol: "TCP" }]);
const dns = withPorts(MOCK_PODS[1], [{ container: "dns", name: null, port: 53, protocol: "UDP" }]);
const bare = withPorts(MOCK_PODS[2], []);
const ROWS = [web, dns, bare];

const text = (value: string, negate = false) => ({ kind: "text" as const, value, negate });

describe("applyLocalFilter — ports", () => {
  it("a text term matches the port number", () => {
    expect(applyLocalFilter(ROWS, [text("8080")])).toEqual([web]);
    expect(applyLocalFilter(ROWS, [text("53/udp")])).toEqual([dns]);
  });

  it("a text term matches the port name (case-insensitive)", () => {
    expect(applyLocalFilter(ROWS, [text("HTTP-WEB")])).toEqual([web]);
  });

  it("negation excludes pods whose ports match; pods without ports are kept", () => {
    expect(applyLocalFilter(ROWS, [text("8080", true)])).toEqual([dns, bare]);
  });

  it("a pod without ports (or an old row with no `ports` key) never matches a port term", () => {
    const legacy: PodRow = { ...MOCK_PODS[3] };
    expect(applyLocalFilter([bare, legacy], [text("8080")])).toEqual([]);
  });
});
