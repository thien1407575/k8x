/**
 * CS-06b-1 acceptance tests — `--sort-by` whitelist + client-side sort
 * (openspec/changes/cs-06b-1-filter-kubectl/design.md §Sort).
 */
import { describe, expect, it } from "vitest";
import { MOCK_PODS } from "../mock-data";
import { MAX_SORT_PATH_LENGTH, SORT_PATHS, parseSortPath, sortRows, type SortSpec } from "./sort";

const names = (rows: { name: string }[]) => rows.map((r) => r.name);
const spec = (path: keyof typeof SORT_PATHS): SortSpec => ({ path, column: SORT_PATHS[path] });

describe("parseSortPath", () => {
  it("accepts the whitelisted paths in kubectl's relaxed spellings", () => {
    expect(parseSortPath(".metadata.name")).toEqual({ ok: true, sort: spec(".metadata.name") });
    expect(parseSortPath("metadata.name")).toEqual({ ok: true, sort: spec(".metadata.name") });
    expect(parseSortPath("{.metadata.name}")).toEqual({ ok: true, sort: spec(".metadata.name") });
    expect(parseSortPath(" {.spec.nodeName} ")).toEqual({ ok: true, sort: spec(".spec.nodeName") });
    expect(parseSortPath(".status.containerStatuses[0].restartCount")).toEqual({
      ok: true,
      sort: { path: ".status.containerStatuses[0].restartCount", column: "restarts" },
    });
    expect(parseSortPath("status.podIP")).toEqual({ ok: true, sort: spec(".status.podIP") });
  });

  it("rejects anything outside the whitelist, naming the supported paths", () => {
    for (const bad of [".status.phase", ".metadata.labels.app", "", "{}", ".metadata.name}", "$(id)"]) {
      const r = parseSortPath(bad);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).toContain(".metadata.creationTimestamp");
    }
    expect(MAX_SORT_PATH_LENGTH).toBe(256);
    expect(parseSortPath(`.${"a".repeat(MAX_SORT_PATH_LENGTH)}`).ok).toBe(false);
  });
});

describe("sortRows", () => {
  it("name: code-unit ascending", () => {
    expect(names(sortRows(MOCK_PODS, spec(".metadata.name")))).toEqual([
      "cart-svc-5d4f6c88-j7n3m",
      "cart-svc-77aa91c-z5w8e",
      "checkout-api-6b8d7f5c9-q8f2j",
      "checkout-api-7d9f8b6c4-x2k9p",
      "checkout-canary-88f9d-2p4k7",
      "checkout-worker-5f7c9d-ml3x8",
      "db-migrate-28841120-s4d7f",
      "payments-6c7d8f9b-r9t2w",
      "payments-6c7d8f9b-xk2l4",
      "search-indexer-9912-p2k9x",
    ]);
  });

  it("restarts: numeric, ties by (namespace, name)", () => {
    expect(names(sortRows(MOCK_PODS, spec(".status.containerStatuses[0].restartCount")))).toEqual([
      "cart-svc-5d4f6c88-j7n3m",
      "cart-svc-77aa91c-z5w8e",
      "checkout-api-6b8d7f5c9-q8f2j",
      "checkout-canary-88f9d-2p4k7",
      "checkout-worker-5f7c9d-ml3x8",
      "db-migrate-28841120-s4d7f",
      "payments-6c7d8f9b-xk2l4",
      "search-indexer-9912-p2k9x",
      "payments-6c7d8f9b-r9t2w",
      "checkout-api-7d9f8b6c4-x2k9p",
    ]);
    const ten = { ...MOCK_PODS[1], name: "z-ten", restarts: 10 };
    const nine = { ...MOCK_PODS[1], name: "a-nine", restarts: 9 };
    expect(names(sortRows([ten, nine], spec(".status.containerStatuses[0].restartCount")))).toEqual([
      "a-nine",
      "z-ten",
    ]);
  });

  it("creationTimestamp: oldest first (largest age), unknown age last", () => {
    const noAge = { ...MOCK_PODS[1], name: "aaa-no-age", ageSecs: null };
    expect(names(sortRows([...MOCK_PODS, noAge], spec(".metadata.creationTimestamp")))).toEqual([
      "checkout-api-6b8d7f5c9-q8f2j",
      "checkout-worker-5f7c9d-ml3x8",
      "cart-svc-5d4f6c88-j7n3m",
      "cart-svc-77aa91c-z5w8e",
      "search-indexer-9912-p2k9x",
      "db-migrate-28841120-s4d7f",
      "payments-6c7d8f9b-r9t2w",
      "checkout-api-7d9f8b6c4-x2k9p",
      "checkout-canary-88f9d-2p4k7",
      "payments-6c7d8f9b-xk2l4",
      "aaa-no-age",
    ]);
  });

  it("ip / node: string order, null cells last (ties by name)", () => {
    expect(names(sortRows(MOCK_PODS, spec(".status.podIP")))).toEqual([
      "payments-6c7d8f9b-r9t2w", // 10.244.1.12
      "payments-6c7d8f9b-xk2l4", // 10.244.1.7
      "checkout-worker-5f7c9d-ml3x8", // 10.244.2.9
      "checkout-api-6b8d7f5c9-q8f2j", // 10.244.3.18
      "checkout-api-7d9f8b6c4-x2k9p", // 10.244.3.21
      "cart-svc-5d4f6c88-j7n3m", // 10.244.3.5
      "cart-svc-77aa91c-z5w8e", // 10.244.3.9
      "checkout-canary-88f9d-2p4k7", // null
      "db-migrate-28841120-s4d7f", // null
      "search-indexer-9912-p2k9x", // null
    ]);
    const byNode = names(sortRows(MOCK_PODS, spec(".spec.nodeName")));
    expect(byNode.slice(0, 2)).toEqual(["cart-svc-5d4f6c88-j7n3m", "checkout-api-6b8d7f5c9-q8f2j"]);
    expect(byNode[byNode.length - 1]).toBe("checkout-canary-88f9d-2p4k7");
  });

  it("namespace sort tie-breaks by name; never mutates; null sort keeps order", () => {
    const other = { ...MOCK_PODS[0], name: "zzz", namespace: "a-first" };
    const input = [...MOCK_PODS, other];
    const snapshot = names(input);
    const sorted = names(sortRows(input, spec(".metadata.namespace")));
    expect(sorted[0]).toBe("zzz");
    expect(sorted[1]).toBe("cart-svc-5d4f6c88-j7n3m");
    expect(names(input)).toEqual(snapshot);
    expect(names(sortRows(input, null))).toEqual(snapshot);
    expect(sortRows(input, null)).not.toBe(input);
  });
});
