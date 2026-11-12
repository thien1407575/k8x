/**
 * CS-13a-1 acceptance tests — generic table state over server-side Table
 * pages (openspec/changes/cs-13a-discovery-generic-table/design.md §UI lib;
 * contract in `table.ts`).
 */
import { describe, expect, it } from "vitest";
import type { ResourceTablePage, TableColumn, TableRow } from "../api";
import {
  LARGE_TABLE_THRESHOLD,
  NONE_TEXT,
  UI_MAX_TABLE_ROWS,
  appendTablePage,
  cellText,
  rowKey,
  shouldAutoLoad,
  showNamespaceColumn,
  startTable,
  visibleColumns,
} from "./table";

function col(name: string, priority = 0): TableColumn {
  return { name, type: "string", format: "", priority, description: "" };
}

function row(name: string, uid: string | null, cells: Array<string | null>, namespace: string | null = "shop"): TableRow {
  return { uid, name, namespace, resourceVersion: "1", createdAt: null, cells };
}

function page(rows: TableRow[], extra: Partial<ResourceTablePage> = {}): ResourceTablePage {
  return {
    clusterId: "kind-k8x-test",
    gvr: "cert-manager.io/v1/certificates",
    namespaced: true,
    namespace: "shop",
    columns: [col("Name"), col("Ready"), col("Issuer", 1)],
    rows,
    continueToken: null,
    resourceVersion: "100",
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
    ...extra,
  };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

describe("constants", () => {
  it("are frozen", () => {
    expect(UI_MAX_TABLE_ROWS).toBe(50_000);
    expect(LARGE_TABLE_THRESHOLD).toBe(2000);
    expect(NONE_TEXT).toBe("<none>");
  });
});

describe("startTable", () => {
  it("copies the first page and dedupes its rows", () => {
    const first = deepFreeze(
      page([row("a", "u1", ["a", "True", "x"]), row("a-dup", "u1", ["a", "True", "x"]), row("b", "u2", ["b", null, "y"])], {
        continueToken: "tok-1",
        remainingItemCount: 5,
        truncatedColumns: true,
      }),
    );
    const s = startTable(first);
    expect(s).toEqual({
      clusterId: "kind-k8x-test",
      gvr: "cert-manager.io/v1/certificates",
      namespaced: true,
      namespace: "shop",
      columns: first.columns,
      rows: [first.rows[0], first.rows[2]],
      continueToken: "tok-1",
      resourceVersion: "100",
      remainingItemCount: 5,
      truncated: false,
      truncatedColumns: true,
    });
    expect(s.rows).not.toBe(first.rows);
    expect(s.columns).not.toBe(first.columns);
  });

  it("caps rows and stops paging", () => {
    const s = startTable(page([row("a", "u1", []), row("b", "u2", []), row("c", "u3", [])], { continueToken: "t" }), 2);
    expect(s.rows.map((r) => r.name)).toEqual(["a", "b"]);
    expect(s.truncated).toBe(true);
    expect(s.continueToken).toBeNull();
    expect(startTable(page([], { truncatedRows: true })).truncated).toBe(true);
  });
});

describe("appendTablePage", () => {
  it("appends new rows mapped onto the first page's columns by name", () => {
    const s0 = deepFreeze(startTable(page([row("a", "u1", ["a", "True", "x"])], { continueToken: "tok-1" })));
    const next = page(
      [
        row("a", "u1", ["Z", "a", "False"]),
        row("b", "u2", ["extra", "b", "True"]),
        row("c", null, ["extra", "c", null]),
      ],
      {
        columns: [col("Extra"), col("Name"), col("Ready")],
        continueToken: "tok-2",
        remainingItemCount: 1,
        resourceVersion: "999",
        truncatedColumns: true,
      },
    );
    const s1 = appendTablePage(s0, next);
    expect(s1).not.toBe(s0);
    expect(s1.columns).toEqual(s0.columns);
    expect(s1.rows.map((r) => [r.name, r.cells])).toEqual([
      ["a", ["a", "True", "x"]],
      ["b", ["b", "True", null]],
      ["c", ["c", null, null]],
    ]);
    expect(s1.continueToken).toBe("tok-2");
    expect(s1.remainingItemCount).toBe(1);
    expect(s1.resourceVersion).toBe("100");
    expect(s1.truncatedColumns).toBe(false);
    expect(s1.truncated).toBe(false);
  });

  it("ignores a page of another cluster, kind or namespace", () => {
    const s0 = startTable(page([row("a", "u1", [])], { continueToken: "tok-1" }));
    for (const other of [
      page([row("x", "ux", [])], { clusterId: "prod-eu-west" }),
      page([row("x", "ux", [])], { gvr: "v1/pods" }),
      page([row("x", "ux", [])], { namespace: "payments" }),
    ]) {
      expect(appendTablePage(s0, other)).toBe(s0);
    }
  });

  it("dedupes uid-less rows by namespace/name and honours the row cap", () => {
    const s0 = startTable(page([row("a", null, []), row("b", null, [])], { continueToken: "t1" }));
    const s1 = appendTablePage(s0, page([row("a", null, []), row("c", null, []), row("d", null, [])], { continueToken: "t2" }), 3);
    expect(s1.rows.map((r) => r.name)).toEqual(["a", "b", "c"]);
    expect(s1.truncated).toBe(true);
    expect(s1.continueToken).toBeNull();
    const s2 = appendTablePage(s0, page([], { truncatedRows: true, continueToken: null }));
    expect(s2.truncated).toBe(true);
  });
});

describe("helpers", () => {
  it("auto-loads only below the UXR-10 threshold while more pages exist", () => {
    const base = startTable(page([row("a", "u1", [])], { continueToken: "t" }));
    expect(shouldAutoLoad(base)).toBe(true);
    expect(shouldAutoLoad(base, 1)).toBe(false);
    expect(shouldAutoLoad({ ...base, continueToken: null })).toBe(false);
    expect(shouldAutoLoad({ ...base, truncated: true })).toBe(false);
  });

  it("selects default or wide columns", () => {
    const cols = [col("Name"), col("Issuer", 1), col("Ready"), col("Status", 2)];
    expect(visibleColumns(cols, false)).toEqual([0, 2]);
    expect(visibleColumns(cols, true)).toEqual([0, 1, 2, 3]);
    expect(visibleColumns([], true)).toEqual([]);
  });

  it("shows a namespace column only for namespaced kinds across all namespaces", () => {
    expect(showNamespaceColumn({ namespaced: true, namespace: null })).toBe(true);
    expect(showNamespaceColumn({ namespaced: true, namespace: "shop" })).toBe(false);
    expect(showNamespaceColumn({ namespaced: false, namespace: null })).toBe(false);
  });

  it("keys rows by uid, else namespace/name", () => {
    expect(rowKey({ uid: "u-1", namespace: "shop", name: "a" })).toBe("u-1");
    expect(rowKey({ uid: null, namespace: "shop", name: "a" })).toBe("shop/a");
    expect(rowKey({ uid: null, namespace: null, name: "node-1" })).toBe("/node-1");
  });

  it("renders missing cells as <none>", () => {
    expect(cellText(null)).toBe(NONE_TEXT);
    expect(cellText("")).toBe("");
    expect(cellText("<b>x</b>")).toBe("<b>x</b>");
  });
});
