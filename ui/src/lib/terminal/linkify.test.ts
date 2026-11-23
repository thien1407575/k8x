/**
 * CS-30 30-3 acceptance — `findLinks` (design.md §4, D6, S5; ui-ux.md §4/§7).
 * Planner-owned — READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import type { DetectedIntent_Serialize as DetectedIntent } from "../bindings";
import { findLinks, LINKIFY_MAX_LINKS, LINKIFY_MAX_ROWS } from "./linkify";

function intent(over: Partial<DetectedIntent> = {}): DetectedIntent {
  return {
    verb: "get",
    resource: "pods",
    name: null,
    namespace: { kind: "named", name: "checkout" },
    selector: null,
    container: null,
    follow: false,
    watch: false,
    touchesSecrets: false,
    label: "get pods -n checkout",
    ...over,
  };
}

const ROWS = [
  "NAME            READY   STATUS    RESTARTS   AGE",
  "api-7d9f-x2k    1/1     Running   0          3d",
  "web-5c4b-q8m    1/1     Running   2          3d",
];
const KNOWN = new Set(["checkout/api-7d9f-x2k", "checkout/web-5c4b-q8m"]);

describe("findLinks — header + NAME cell", () => {
  it("links the NAME cell of each data row (0-based row, [startCol, endCol))", () => {
    expect(findLinks(ROWS, intent(), KNOWN, null)).toEqual([
      { row: 1, startCol: 0, endCol: 12, name: "api-7d9f-x2k", namespace: "checkout" },
      { row: 2, startCol: 0, endCol: 12, name: "web-5c4b-q8m", namespace: "checkout" },
    ]);
  });

  it("ignores rows before the header (the command row) and when there is no header", () => {
    const rows = ["❯ kubectl get pods -n checkout", ...ROWS];
    const links = findLinks(rows, intent(), KNOWN, null);
    expect(links.map((l) => l.row)).toEqual([2, 3]);
    expect(findLinks(ROWS.slice(1), intent(), KNOWN, null)).toEqual([]);
    expect(findLinks([], intent(), KNOWN, null)).toEqual([]);
  });

  it("-A layout: NAMESPACE then NAME; the namespace comes from the row", () => {
    const rows = [
      "NAMESPACE   NAME            READY   STATUS",
      "checkout    api-7d9f-x2k    1/1     Running",
      "payments    ledger-0        1/1     Running",
    ];
    const known = new Set(["checkout/api-7d9f-x2k", "payments/ledger-0"]);
    expect(findLinks(rows, intent({ namespace: { kind: "all" } }), known, null)).toEqual([
      { row: 1, startCol: 12, endCol: 24, name: "api-7d9f-x2k", namespace: "checkout" },
      { row: 2, startCol: 12, endCol: 20, name: "ledger-0", namespace: "payments" },
    ]);
  });

  it("an unspecified namespace uses the pinned namespace for the cache key", () => {
    const links = findLinks(ROWS, intent({ namespace: { kind: "unspecified" } }), KNOWN, "checkout");
    expect(links.map((l) => l.name)).toEqual(["api-7d9f-x2k", "web-5c4b-q8m"]);
    expect(links.every((l) => l.namespace === "checkout")).toBe(true);
  });
});

describe("findLinks — cache gating and untrusted cells (D6, §7)", () => {
  it("links only names present in the live cache for that namespace", () => {
    const links = findLinks(ROWS, intent(), new Set(["checkout/web-5c4b-q8m"]), null);
    expect(links.map((l) => l.name)).toEqual(["web-5c4b-q8m"]);
    // same name, other namespace → not linked
    expect(findLinks(ROWS, intent(), new Set(["payments/api-7d9f-x2k"]), null)).toEqual([]);
    expect(findLinks(ROWS, intent(), new Set(), null)).toEqual([]);
  });

  it("never links a cell outside the object-name charset, even if the cache holds it", () => {
    const rows = ["NAME   READY", "<b>x</b>   1/1", "evil\u001b[31m   1/1", "ok-1   1/1"];
    const known = new Set(["checkout/<b>x</b>", "checkout/evil\u001b[31m", "checkout/ok-1"]);
    expect(findLinks(rows, intent(), known, null).map((l) => l.name)).toEqual(["ok-1"]);
  });

  it("Secrets output is never linkified", () => {
    const rows = ["NAME   TYPE   DATA   AGE", "db-pass   Opaque   1   3d"];
    const known = new Set(["checkout/db-pass"]);
    const secret = intent({ resource: "secrets", touchesSecrets: true, label: "get secrets -n checkout" });
    expect(findLinks(rows, secret, known, null)).toEqual([]);
  });

  it("only `get` output is linkified", () => {
    for (const verb of ["describe", "logs", "exec"] as const) {
      expect(findLinks(ROWS, intent({ verb }), KNOWN, null), verb).toEqual([]);
    }
  });
});

describe("findLinks — caps (D6/S5)", () => {
  const header = "NAME     READY";
  const row = (i: number) => `pod-${i}   1/1`;

  it("returns at most LINKIFY_MAX_LINKS links, in row order", () => {
    const rows = [header, ...Array.from({ length: 1200 }, (_, i) => row(i))];
    const known = new Set(Array.from({ length: 1200 }, (_, i) => `checkout/pod-${i}`));
    const links = findLinks(rows, intent(), known, null);
    expect(links).toHaveLength(LINKIFY_MAX_LINKS);
    expect(links[0].name).toBe("pod-0");
    expect(links[LINKIFY_MAX_LINKS - 1].name).toBe(`pod-${LINKIFY_MAX_LINKS - 1}`);
  });

  it("scans at most LINKIFY_MAX_ROWS rows", () => {
    const rows = [header, ...Array.from({ length: 2600 }, (_, i) => row(i))];
    // Only names beyond the scan window are known → nothing is found.
    const late = new Set(Array.from({ length: 600 }, (_, i) => `checkout/pod-${i + LINKIFY_MAX_ROWS}`));
    expect(findLinks(rows, intent(), late, null)).toEqual([]);
    // A name inside the window is found.
    const inside = findLinks(rows, intent(), new Set(["checkout/pod-5"]), null);
    expect(inside.map((l) => l.name)).toEqual(["pod-5"]);
    expect(inside[0].row).toBeLessThan(LINKIFY_MAX_ROWS);
  });

  it("S5: 2 000 synthetic rows build in < 50 ms", () => {
    const rows = [header, ...Array.from({ length: LINKIFY_MAX_ROWS - 1 }, (_, i) => row(i))];
    const known = new Set(Array.from({ length: LINKIFY_MAX_ROWS }, (_, i) => `checkout/pod-${i}`));
    findLinks(rows, intent(), known, null); // warm-up
    const t0 = performance.now();
    findLinks(rows, intent(), known, null);
    expect(performance.now() - t0).toBeLessThan(50);
  });

  it("does not mutate its inputs", () => {
    const rows = [...ROWS];
    const known = new Set(KNOWN);
    findLinks(rows, intent(), known, null);
    expect(rows).toEqual(ROWS);
    expect([...known]).toEqual([...KNOWN]);
  });
});
