/**
 * CS-06b-2c-3 acceptance tests — named view SHAPE
 * (openspec/changes/cs-06b-2c-3-autocomplete-views/design.md §Named views).
 * A view = { name, query (toRouteQuery), columns (canonical params) } and
 * nothing else — never `appliedText`. Persistence is CS-07.
 */
import { describe, expect, it } from "vitest";
import { parseFilter, type FilterAst } from "./filter/parse";
import { MAX_ROUTE_QUERY_LENGTH, toRouteQuery } from "./filter/route";
import {
  MAX_VIEW_COLUMNS_LENGTH,
  MAX_VIEW_NAME_LENGTH,
  VIEW_INVALID_MESSAGE,
  VIEW_NAME_EMPTY_MESSAGE,
  VIEW_NAME_INVALID_MESSAGE,
  VIEW_TOO_LARGE_MESSAGE,
  makeView,
  parseColumns,
  readView,
  serializeColumns,
} from "./views";

const ast = (text: string): FilterAst => {
  const parsed = parseFilter(text);
  if (!parsed.ok) throw new Error("fixture does not parse");
  return parsed.ast;
};
const COLUMNS = { hidden: ["ip", "node"], widths: { name: 200, age: 80 } } as const;

describe("serializeColumns / parseColumns", () => {
  it("writes a canonical string (hide, then widths, ids in POD_COLUMN_IDS order) and the empty state as empty text", () => {
    expect(serializeColumns({})).toBe("");
    expect(serializeColumns(COLUMNS)).toBe("hide=node%2Cip&w=name%3A200%2Cage%3A80");
  });

  it("round-trips through normalizeColumnState; garbage, unknown ids and `name` in hide are dropped, oversize is refused", () => {
    expect(parseColumns(serializeColumns(COLUMNS))).toEqual({ hidden: ["node", "ip"], widths: { name: 200, age: 80 } });
    expect(parseColumns("")).toEqual({});
    expect(parseColumns("hide=name%2C__proto__%2Cip&w=age%3Aabc%2Cconstructor%3A5%2Cnode%3A9999")).toEqual({
      hidden: ["ip"],
      widths: { node: 640 },
    });
    expect(parseColumns(`hide=${"ip,".repeat(MAX_VIEW_COLUMNS_LENGTH)}`)).toBeNull();
  });
});

describe("makeView", () => {
  it("stores exactly name, route query and column params — never the applied text", () => {
    const filter = ast("-n a,b -l app=web --sort-by=.metadata.name nginx");
    const made = makeView("  prod web  ", filter, COLUMNS);
    expect(made).toEqual({
      ok: true,
      view: { name: "prod web", query: toRouteQuery(filter), columns: serializeColumns(COLUMNS) },
    });
    if (made.ok) expect(Object.keys(made.view).sort()).toEqual(["columns", "name", "query"]);
  });

  it("rejects empty, over-64-character and control/bidi names with fixed messages that never echo the name", () => {
    const filter = ast("nginx");
    expect(makeView("   ", filter, {})).toEqual({ ok: false, message: VIEW_NAME_EMPTY_MESSAGE });
    for (const bad of ["x".repeat(MAX_VIEW_NAME_LENGTH + 1), "a‮b", "a\nb", "a\u0007b"]) {
      expect(makeView(bad, filter, {})).toEqual({ ok: false, message: VIEW_NAME_INVALID_MESSAGE });
    }
    expect(makeView("x".repeat(MAX_VIEW_NAME_LENGTH), filter, {}).ok).toBe(true);
    expect(VIEW_NAME_INVALID_MESSAGE).not.toContain("‮");
  });

  it("refuses a filter whose route query exceeds the route cap, with a fixed message", () => {
    const huge = { ...ast("nginx"), labelSelector: `app=${"a".repeat(MAX_ROUTE_QUERY_LENGTH)}` };
    expect(makeView("v", huge, {})).toEqual({ ok: false, message: VIEW_TOO_LARGE_MESSAGE });
  });
});

describe("readView (untrusted input)", () => {
  it("round-trips a made view back to the same AST and column state", () => {
    const filter = ast("-n a,b -l app=web nginx");
    const made = makeView("prod", filter, COLUMNS);
    if (!made.ok) throw new Error("fixture view not built");
    const read = readView(made.view);
    expect(read).toEqual({
      ok: true,
      name: "prod",
      ast: filter,
      columns: { hidden: ["node", "ip"], widths: { name: 200, age: 80 } },
    });
  });

  it("ignores extra keys (an `appliedText` is never read) and re-validates the name", () => {
    const read = readView({ name: "v", query: "l=app%3Dweb", columns: "", appliedText: "-l evil=1", extra: 1 });
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.ast.labelSelector).toBe("app=web");
    expect(readView({ name: "a‮b", query: "", columns: "" })).toEqual({ ok: false, message: VIEW_NAME_INVALID_MESSAGE });
  });

  it("rejects non-objects, wrong types, bad route queries and oversize fields with one fixed message", () => {
    const ok = { name: "v", query: "", columns: "" };
    const bad: unknown[] = [
      null,
      "x",
      [],
      { ...ok, name: 1 },
      { ...ok, query: 1 },
      { ...ok, columns: null },
      { ...ok, query: "q=-l%20app%3Dweb" }, // flags are not allowed in q
      { ...ok, query: "l=a%07b" }, // control char via the route codec
      { ...ok, query: "a".repeat(MAX_ROUTE_QUERY_LENGTH + 1) },
      { ...ok, columns: "x".repeat(MAX_VIEW_COLUMNS_LENGTH + 1) },
    ];
    for (const input of bad) expect(readView(input), JSON.stringify(input)).toEqual({ ok: false, message: VIEW_INVALID_MESSAGE });
  });

  it("is not fooled by prototype keys on the view object", () => {
    const polluted = JSON.parse('{"name":"v","query":"","columns":"","__proto__":{"query":"x"}}') as unknown;
    expect(readView(polluted)).toMatchObject({ ok: true, name: "v" });
  });
});
