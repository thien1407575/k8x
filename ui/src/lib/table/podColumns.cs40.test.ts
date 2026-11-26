/**
 * CS-40 acceptance tests (slice 40-2) — podColumns gains `ports` + `logs`, short
 * CPU/MEM labels (openspec/changes/cs-40-pod-columns-actions/design.md §3).
 * RED until 40-2. The old `podColumns.test.ts` pins the previous id list: it is
 * replaced by the planner at G1 (Integrity-ack I-1), never edited by the implementer.
 */
import { describe, expect, it } from "vitest";
import {
  EMPTY_COLUMN_STATE,
  HIDEABLE_POD_COLUMNS,
  NUMERIC_POD_COLUMNS,
  POD_COLUMN_IDS,
  POD_COLUMN_LABELS,
  normalizeColumnState,
  setColumnWidth,
  toggleColumnHidden,
  type PodColumnId,
} from "./podColumns";

/** The new ids are not in `PodColumnId` until 40-2: cast so this file type-checks before and after. */
const col = (id: string): PodColumnId => id as PodColumnId;

describe("podColumns — CS-40 ids and labels", () => {
  it("ids in table order: ports after mem (before node), logs last", () => {
    expect(POD_COLUMN_IDS).toEqual([
      "status",
      "name",
      "namespace",
      "ready",
      "restarts",
      "warning",
      "cpu",
      "mem",
      "ports",
      "node",
      "ip",
      "age",
      "logs",
    ]);
    expect(HIDEABLE_POD_COLUMNS).toEqual(POD_COLUMN_IDS.filter((id) => id !== "name"));
  });

  it("labels: short CPU / MEM (source moves to the header tooltip), Ports, Logs", () => {
    const labels: Readonly<Record<string, string>> = POD_COLUMN_LABELS;
    expect(labels.cpu).toBe("CPU");
    expect(labels.mem).toBe("MEM");
    expect(labels.ports).toBe("Ports");
    expect(labels.logs).toBe("Logs");
  });

  it("numeric right-aligned columns are unchanged (ports and logs stay left-aligned)", () => {
    expect([...NUMERIC_POD_COLUMNS]).toEqual(["restarts", "cpu", "mem", "age"]);
  });
});

describe("podColumns — hiding ports / logs", () => {
  it("toggle keeps canonical table order and removes the key when empty", () => {
    const s1 = toggleColumnHidden(EMPTY_COLUMN_STATE, col("logs"));
    expect(s1).toEqual({ hidden: ["logs"] });
    const s2 = toggleColumnHidden(toggleColumnHidden(s1, "cpu"), col("ports"));
    expect(s2).toEqual({ hidden: ["cpu", "ports", "logs"] });
    const s3 = toggleColumnHidden(toggleColumnHidden(toggleColumnHidden(s2, "cpu"), col("ports")), col("logs"));
    expect(s3).toEqual({});
    expect(Object.hasOwn(s3, "hidden")).toBe(false);
  });

  it("D3: nothing is hidden by default — Node and IP stay visible (no Freelens default-hide)", () => {
    expect(EMPTY_COLUMN_STATE).toEqual({});
    expect(EMPTY_COLUMN_STATE.hidden).toBeUndefined();
  });

  it("normalizeColumnState accepts ports / logs in hidden, canonicalised", () => {
    expect(normalizeColumnState({ hidden: ["logs", "bogus", "ports", "logs"] })).toEqual({ hidden: ["ports", "logs"] });
  });
});

describe("podColumns — resize", () => {
  it("ports is resizable; logs is an icon column and never gets a stored width", () => {
    expect(setColumnWidth(EMPTY_COLUMN_STATE, col("ports"), 140)).toEqual({ widths: { ports: 140 } });
    expect(setColumnWidth(EMPTY_COLUMN_STATE, col("logs"), 140)).toBe(EMPTY_COLUMN_STATE);
    expect(normalizeColumnState({ widths: { logs: 100, ports: 120 } })).toEqual({ widths: { ports: 120 } });
  });
});
