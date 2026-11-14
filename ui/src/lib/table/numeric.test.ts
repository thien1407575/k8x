/**
 * cs-ui-q2 (folded into CS-06b-2c-2) acceptance — which columns are numeric
 * (right-aligned): `isNumericColumnType` for server tables, the frozen
 * `NUMERIC_POD_COLUMNS` for the pods table (design.md §Numeric columns).
 */
import { describe, expect, it } from "vitest";
import { isNumericColumnType } from "./numeric";
import { NUMERIC_POD_COLUMNS, POD_COLUMN_IDS } from "./podColumns";

describe("isNumericColumnType", () => {
  it("is true exactly for the OpenAPI types `integer` and `number`", () => {
    expect(isNumericColumnType("integer")).toBe(true);
    expect(isNumericColumnType("number")).toBe(true);
  });

  it("is false for every other type, case-sensitively, including unusable ones", () => {
    for (const t of ["string", "date", "boolean", "", "Integer", "NUMBER", " integer", "integer ", "int", "float", "__proto__"]) {
      expect(isNumericColumnType(t), JSON.stringify(t)).toBe(false);
    }
  });
});

describe("NUMERIC_POD_COLUMNS", () => {
  it("is restarts, cpu, mem, age — all real column ids; ready and the text columns stay left (guard)", () => {
    expect([...NUMERIC_POD_COLUMNS]).toEqual(["restarts", "cpu", "mem", "age"]);
    for (const id of NUMERIC_POD_COLUMNS) expect(POD_COLUMN_IDS).toContain(id);
    for (const id of ["status", "name", "namespace", "ready", "node", "ip"]) {
      expect((NUMERIC_POD_COLUMNS as readonly string[]).includes(id), id).toBe(false);
    }
  });
});
