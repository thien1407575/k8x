/** CS-35 slice 35-9 acceptance: kind extras (ui-ux section 3 "Kind extras", OQ-35-1). RED until implemented. */
import { describe, expect, it } from "vitest";
import {
  METRICS_UNAVAILABLE_REASON,
  defaultColumnIndices,
  eventsDefaultSort,
  parseKubeDuration,
  usageBar,
  warningFor,
  warningIndex,
} from "./extras";

const EVENT_COLUMNS = [
  { name: "Last Seen" },
  { name: "Type" },
  { name: "Reason" },
  { name: "Object" },
  { name: "Message" },
];

function ev(ns: string, lastSeen: string | null, type: string, reason: string, object: string) {
  return { name: `${object}.${reason}`, namespace: ns, cells: [lastSeen, type, reason, object, "msg"] };
}

describe("parseKubeDuration", () => {
  it.each([
    ["42s", 42],
    ["3m30s", 210],
    ["5h", 18_000],
    ["2d4h", 2 * 86_400 + 4 * 3_600],
    ["1y40d", 365 * 86_400 + 40 * 86_400],
    ["0s", 0],
  ])("%s -> %i", (input, secs) => {
    expect(parseKubeDuration(input)).toBe(secs);
  });
  it.each([[null], [""], ["<unknown>"], ["abc"], ["5x"]])("%s -> null", (input) => {
    expect(parseKubeDuration(input)).toBeNull();
  });
});

describe("warningIndex / warningFor (Pod Warning column)", () => {
  const rows = [
    ev("a", "5m", "Warning", "BackOff", "pod/web-1"),
    ev("a", "10m", "Warning", "Failed", "pod/web-1"),
    ev("a", "20m", "Warning", "BackOff", "pod/web-1"),
    ev("a", "30m", "Warning", "Unhealthy", "pod/web-1"),
    ev("a", "2h", "Warning", "Old", "pod/web-1"),
    ev("a", "1m", "Normal", "Pulled", "pod/web-1"),
    ev("b", "1m", "Warning", "BackOff", "pod/web-1"),
    ev("a", "<unknown>", "Warning", "Weird", "pod/web-2"),
    ev("a", "2m", "Warning", "NodeNotReady", "node/n1"),
  ];

  it("counts Warning events in the last hour only, per namespace and object", () => {
    const idx = warningIndex(EVENT_COLUMNS, rows);
    expect(warningFor(idx, "a", "web-1")?.count).toBe(4);
    expect(warningFor(idx, "b", "web-1")?.count).toBe(1);
  });

  it("lists up to 3 distinct reasons, most recent first", () => {
    const idx = warningIndex(EVENT_COLUMNS, rows);
    expect(warningFor(idx, "a", "web-1")?.reasons).toEqual(["BackOff", "Failed", "Unhealthy"]);
  });

  it("returns null for pods without recent warnings, unknown times and non-pod objects", () => {
    const idx = warningIndex(EVENT_COLUMNS, rows);
    expect(warningFor(idx, "a", "web-2")).toBeNull();
    expect(warningFor(idx, "a", "n1")).toBeNull();
    expect(warningFor(idx, "a", "missing")).toBeNull();
  });

  it("honours a custom window and tolerates missing columns", () => {
    expect(warningFor(warningIndex(EVENT_COLUMNS, rows, 600), "a", "web-1")?.count).toBe(2);
    expect(warningIndex([{ name: "Name" }], rows).size).toBe(0);
  });
});

describe("eventsDefaultSort (Last seen desc)", () => {
  it("puts the most recent event first, unknown last, stable on ties", () => {
    const rows = [
      ev("a", "2h", "Normal", "C", "pod/c"),
      ev("a", "<unknown>", "Normal", "U", "pod/u"),
      ev("a", "30s", "Normal", "A", "pod/a"),
      ev("a", "5m", "Normal", "B1", "pod/b"),
      ev("a", "5m", "Normal", "B2", "pod/b"),
    ];
    const sorted = eventsDefaultSort(EVENT_COLUMNS, rows);
    expect(sorted.map((r) => r.cells[2])).toEqual(["A", "B1", "B2", "C", "U"]);
    expect(rows[0].cells[2]).toBe("C"); // input untouched
  });
  it("returns the rows unchanged without a Last Seen column", () => {
    const rows = [ev("a", "5m", "Normal", "X", "pod/x")];
    expect(eventsDefaultSort([{ name: "Name" }], rows)).toEqual(rows);
  });
});

describe("usageBar (Node CPU/Memory)", () => {
  it("renders percent, rounded and clamped to 0..100", () => {
    expect(usageBar(500, 2000)).toEqual({ kind: "bar", percent: 25, label: "25%" });
    expect(usageBar(1, 3)).toEqual({ kind: "bar", percent: 33, label: "33%" });
    expect(usageBar(3000, 2000)).toEqual({ kind: "bar", percent: 100, label: "100%" });
    expect(usageBar(0, 2000)).toEqual({ kind: "bar", percent: 0, label: "0%" });
  });
  it("is N/A with the metrics-server reason, never empty", () => {
    const na = { kind: "na", label: "N/A", reason: METRICS_UNAVAILABLE_REASON };
    expect(METRICS_UNAVAILABLE_REASON).toBe("metrics-server not available");
    expect(usageBar(null, 2000)).toEqual(na);
    expect(usageBar(500, null)).toEqual(na);
    expect(usageBar(500, 0)).toEqual(na);
    expect(usageBar(Number.NaN, 2000)).toEqual(na);
  });
});

describe("defaultColumnIndices (Job / CronJob)", () => {
  const JOB = ["Name", "Namespace", "Status", "Completions", "Duration", "Age", "Containers", "Images", "Selector"].map((name) => ({ name }));
  const CRON = ["Name", "Namespace", "Schedule", "Timezone", "Suspend", "Active", "Last Schedule", "Age"].map((name) => ({ name }));

  it("Jobs: Name, Namespace, Status, Completions, Duration, Age (wide ones hidden)", () => {
    expect(defaultColumnIndices("batch/v1/jobs", JOB)).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it("CronJobs: Name, Namespace, Schedule, Suspended, Active, Last schedule, Age (Timezone hidden)", () => {
    expect(defaultColumnIndices("batch/v1/cronjobs", CRON)).toEqual([0, 1, 2, 4, 5, 6, 7]);
  });
  it("returns null for other kinds so the table keeps its default", () => {
    expect(defaultColumnIndices("v1/pods", JOB)).toBeNull();
  });
  it("skips columns the server did not send", () => {
    expect(defaultColumnIndices("batch/v1/jobs", [{ name: "Name" }, { name: "Age" }])).toEqual([0, 1]);
  });
});
