/**
 * CS-06b-2b acceptance tests — descending sort (`--sort-by=-<path>`, k8x-only)
 * + header-click cycle (openspec/changes/cs-06b-2b-columns-views/design.md
 * §Sort, §Header sort).
 */
import { describe, expect, it } from "vitest";
import { MOCK_PODS } from "../mock-data";
import { toKubectl } from "./kubectl";
import { filterChips, parseFilter, type FilterAst } from "./parse";
import {
  SORTABLE_COLUMNS,
  SORT_PATHS,
  nextHeaderSort,
  parseSortPath,
  sortPathOf,
  sortRows,
  type SortSpec,
} from "./sort";

const names = (rows: { name: string }[]) => rows.map((r) => r.name);
const asc = (path: keyof typeof SORT_PATHS): SortSpec => ({ path, column: SORT_PATHS[path] });
const desc = (path: keyof typeof SORT_PATHS): SortSpec => ({ path, column: SORT_PATHS[path], desc: true });

function ok(input: string): FilterAst {
  const r = parseFilter(input);
  if (!r.ok) throw new Error(`parse failed: ${r.error.message}`);
  return r.ast;
}

describe("parseSortPath — descending", () => {
  it("one leading '-' before any accepted spelling means descending", () => {
    expect(parseSortPath("-.metadata.name")).toEqual({ ok: true, sort: desc(".metadata.name") });
    expect(parseSortPath("-{.metadata.creationTimestamp}")).toEqual({
      ok: true,
      sort: desc(".metadata.creationTimestamp"),
    });
    expect(parseSortPath(" -status.podIP ")).toEqual({ ok: true, sort: desc(".status.podIP") });
  });

  it("ascending specs never carry a desc key; malformed '-' forms are errors", () => {
    const r = parseSortPath(".metadata.name");
    expect(r.ok && Object.hasOwn(r.sort, "desc")).toBe(false);
    for (const bad of ["-", "--.metadata.name", "-{}", "-.status.phase", "- .metadata.name"]) {
      const res = parseSortPath(bad);
      expect(res.ok, bad).toBe(false);
      if (!res.ok) expect(res.message).toContain(".metadata.creationTimestamp");
    }
  });
});

describe("sortRows — descending", () => {
  it("name: reversed code-unit order", () => {
    expect(names(sortRows(MOCK_PODS, desc(".metadata.name")))).toEqual(
      names(sortRows(MOCK_PODS, asc(".metadata.name"))).reverse(),
    );
  });

  it("age descending = newest first; unknown age stays last", () => {
    const noAge = { ...MOCK_PODS[1], name: "aaa-no-age", ageSecs: null };
    const sorted = names(sortRows([...MOCK_PODS, noAge], desc(".metadata.creationTimestamp")));
    expect(sorted[0]).toBe("payments-6c7d8f9b-xk2l4"); // 41 s
    expect(sorted[1]).toBe("checkout-canary-88f9d-2p4k7"); // 360 s
    expect(sorted[sorted.length - 1]).toBe("aaa-no-age");
  });

  it("restarts descending keeps (namespace, name) ASCENDING for ties; null node last", () => {
    const sorted = names(sortRows(MOCK_PODS, desc(".status.containerStatuses[0].restartCount")));
    expect(sorted.slice(0, 3)).toEqual([
      "checkout-api-7d9f8b6c4-x2k9p", // 7
      "payments-6c7d8f9b-r9t2w", // 5
      "cart-svc-5d4f6c88-j7n3m", // 0 — ties ascending by name
    ]);
    const byNode = names(sortRows(MOCK_PODS, desc(".spec.nodeName")));
    expect(byNode[0]).toBe("search-indexer-9912-p2k9x"); // node-eu-1c-2 (max)
    expect(byNode[byNode.length - 1]).toBe("checkout-canary-88f9d-2p4k7"); // null
  });
});

describe("header sort cycle", () => {
  it("every sortable column maps back to its canonical path", () => {
    expect([...SORTABLE_COLUMNS]).toEqual(["name", "namespace", "restarts", "node", "ip", "age"]);
    for (const column of SORTABLE_COLUMNS) {
      const path = sortPathOf(column);
      expect(SORT_PATHS[path], column).toBe(column);
    }
  });

  it("none → asc → desc → none on one column; another column restarts ascending", () => {
    const a = nextHeaderSort(undefined, "name");
    expect(a).toEqual(asc(".metadata.name"));
    expect(a && Object.hasOwn(a, "desc")).toBe(false);
    const d = nextHeaderSort(a, "name");
    expect(d).toEqual(desc(".metadata.name"));
    expect(nextHeaderSort(d, "name")).toBeUndefined();
    expect(nextHeaderSort(d, "age")).toEqual(asc(".metadata.creationTimestamp"));
    expect(nextHeaderSort(asc(".metadata.name"), "restarts")).toEqual(
      asc(".status.containerStatuses[0].restartCount"),
    );
  });
});

describe("grammar + Copy as kubectl", () => {
  it("--sort-by=-<path> parses to a descending sort and its chip keeps the '-'", () => {
    const ast = ok("--sort-by=-.metadata.creationTimestamp nginx");
    expect(ast.sort).toEqual(desc(".metadata.creationTimestamp"));
    expect(filterChips(ast).find((c) => c.key === "sort")?.label).toBe(
      "--sort-by=-.metadata.creationTimestamp",
    );
    expect(ok("--sort-by=.metadata.name").sort).toEqual(asc(".metadata.name"));
  });

  it("Copy as kubectl refuses a descending sort (kubectl has none) and still prints ascending", () => {
    const target = { context: "prod-eu-west", namespace: "checkout" };
    const refused = toKubectl(ok("--sort-by=-.metadata.name"), target);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.message).toContain("descending");
    const fine = toKubectl(ok("--sort-by=.metadata.name"), target);
    expect(fine.ok && fine.command).toContain("--sort-by=.metadata.name");
  });
});
