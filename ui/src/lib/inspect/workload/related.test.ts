/**
 * CS-47 [red] — owned / related objects (design.md §5). Fails today: the stub throws "not implemented".
 */
import { describe, expect, it } from "vitest";
import { claimGroupsOf, ownsChild, podSelectorOf, warningsFor, WARNING_EVENTS_FIELD_SELECTOR } from "./related";

describe("podSelectorOf", () => {
  it("matchLabels -> sorted k=v list", () => {
    expect(podSelectorOf({ spec: { selector: { matchLabels: { tier: "api", app: "web" } } } })).toBe("app=web,tier=api");
  });

  it("matchExpressions -> set-based selector, combined with matchLabels", () => {
    const doc = {
      spec: {
        selector: {
          matchLabels: { app: "web" },
          matchExpressions: [
            { key: "env", operator: "In", values: ["prod", "stage"] },
            { key: "legacy", operator: "NotIn", values: ["true"] },
            { key: "canary", operator: "Exists" },
            { key: "frozen", operator: "DoesNotExist" },
          ],
        },
      },
    };
    expect(podSelectorOf(doc)).toBe("app=web,env in (prod,stage),legacy notin (true),canary,!frozen");
  });

  it("no usable selector -> null (never an empty selector that would match every pod)", () => {
    expect(podSelectorOf({})).toBeNull();
    expect(podSelectorOf({ spec: { selector: {} } })).toBeNull();
    expect(podSelectorOf({ spec: { selector: { matchLabels: {} } } })).toBeNull();
    expect(podSelectorOf({ spec: { selector: "app=web" } })).toBeNull();
  });
});

describe("ownsChild", () => {
  const dep = { kind: "Deployment", name: "web" } as const;

  it("Deployment owns its ReplicaSets and Pods, not those of a name-prefixed sibling", () => {
    expect(ownsChild(dep, "ReplicaSet", "web-7d9f6c8b")).toBe(true);
    expect(ownsChild(dep, "Pod", "web-7d9f6c8b-abcde")).toBe(true);
    expect(ownsChild(dep, "Pod", "web-api-7d9f6c8b-abcde")).toBe(false);
    expect(ownsChild(dep, "ReplicaSet", "web-api-7d9f6c8b")).toBe(false);
    expect(ownsChild(dep, "Pod", "web-abcde")).toBe(false);
  });

  it("StatefulSet owns <name>-<ordinal> pods only", () => {
    const sts = { kind: "StatefulSet", name: "db" } as const;
    expect(ownsChild(sts, "Pod", "db-0")).toBe(true);
    expect(ownsChild(sts, "Pod", "db-12")).toBe(true);
    expect(ownsChild(sts, "Pod", "db-replica-0")).toBe(false);
    expect(ownsChild(sts, "Pod", "db-abcde")).toBe(false);
  });

  it("DaemonSet and Job own <name>-<5 chars> pods", () => {
    expect(ownsChild({ kind: "DaemonSet", name: "agent" }, "Pod", "agent-x7k2p")).toBe(true);
    expect(ownsChild({ kind: "Job", name: "migrate" }, "Pod", "migrate-x7k2p")).toBe(true);
    expect(ownsChild({ kind: "Job", name: "migrate" }, "Pod", "migrate-v2-x7k2p")).toBe(false);
  });

  it("CronJob owns Jobs <name>-<digits> and their pods", () => {
    const cron = { kind: "CronJob", name: "report" } as const;
    expect(ownsChild(cron, "Job", "report-29398560")).toBe(true);
    expect(ownsChild(cron, "Job", "report-weekly-29398560")).toBe(false);
    expect(ownsChild(cron, "Job", "report-manual")).toBe(false);
    expect(ownsChild(cron, "Pod", "report-29398560-x7k2p")).toBe(true);
  });

  it("a parent never owns a child kind it cannot have", () => {
    expect(ownsChild({ kind: "StatefulSet", name: "db" }, "ReplicaSet", "db-7d9f6c8b")).toBe(false);
    expect(ownsChild(dep, "Job", "web-29398560")).toBe(false);
  });

  it("names containing regex metacharacters cannot match something else", () => {
    expect(ownsChild({ kind: "Deployment", name: "a.b" }, "ReplicaSet", "axb-7d9f6c8b")).toBe(false);
  });
});

describe("claimGroupsOf", () => {
  const doc = {
    spec: {
      replicas: 2,
      volumeClaimTemplates: [{ metadata: { name: "data" } }, { metadata: { name: "logs" } }, { metadata: {} }, "x"],
    },
  };

  it("one group per template, ordinals 0..replicas-1, named <template>-<sts>-<n>", () => {
    expect(claimGroupsOf(doc, "db")).toEqual([
      { template: "data", claims: ["data-db-0", "data-db-1"] },
      { template: "logs", claims: ["logs-db-0", "logs-db-1"] },
    ]);
  });

  it("replicas defaults to 1, is capped at 100, and no templates -> []", () => {
    expect(claimGroupsOf({ spec: { volumeClaimTemplates: [{ metadata: { name: "d" } }] } }, "s")[0].claims).toEqual(["d-s-0"]);
    expect(claimGroupsOf({ spec: { replicas: 5000, volumeClaimTemplates: [{ metadata: { name: "d" } }] } }, "s")[0].claims).toHaveLength(100);
    expect(claimGroupsOf({ spec: { replicas: 2 } }, "s")).toEqual([]);
    expect(claimGroupsOf({}, "s")).toEqual([]);
  });
});

describe("warningsFor", () => {
  const columns = ["Last Seen", "Type", "Reason", "Object", "Message"];
  const row = (ns: string | null, reason: string, object: string) => ({ namespace: ns, cells: ["2m", "Warning", reason, object, "msg"] });
  const rows = [
    row("payments", "ProgressDeadlineExceeded", "deployment/payments-gateway"),
    row("payments", "BackOff", "pod/payments-gateway-7d9f6c8b-h4m2c"),
    row("payments", "BackOff", "pod/payments-gateway-api-7d9f6c8b-zzzzz"),
    row("checkout", "BackOff", "pod/payments-gateway-7d9f6c8b-abcde"),
    row("payments", "FailedMount", "pod/payments-db-0"),
  ];

  it("counts warnings on the workload and on pods it owns; first row's reason; ignores siblings and other namespaces", () => {
    expect(warningsFor(columns, rows, { kind: "Deployment", name: "payments-gateway", namespace: "payments" })).toEqual({
      count: 2,
      reason: "ProgressDeadlineExceeded",
    });
  });

  it("StatefulSet roll-up (FailedMount on db-0)", () => {
    expect(warningsFor(columns, rows, { kind: "StatefulSet", name: "payments-db", namespace: "payments" })).toEqual({ count: 1, reason: "FailedMount" });
  });

  it("all-namespaces scope: namespace null on the parent matches every namespace", () => {
    expect(warningsFor(columns, rows, { kind: "Deployment", name: "payments-gateway", namespace: null })?.count).toBe(3);
  });

  it("none -> null; columns are matched case-insensitively and a missing Object column -> null", () => {
    expect(warningsFor(columns, rows, { kind: "Deployment", name: "other", namespace: "payments" })).toBeNull();
    expect(warningsFor(["reason", "OBJECT"], [{ cells: ["X", "deployment/d"] }], { kind: "Deployment", name: "d", namespace: null })).toEqual({ count: 1, reason: "X" });
    expect(warningsFor(["Reason"], [{ cells: ["X"] }], { kind: "Deployment", name: "d", namespace: null })).toBeNull();
  });

  it("the request selector is `type=Warning`", () => expect(WARNING_EVENTS_FIELD_SELECTOR).toBe("type=Warning"));
});
