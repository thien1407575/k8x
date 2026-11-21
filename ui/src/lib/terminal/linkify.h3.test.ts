/**
 * CS-H3 slice H3-2 acceptance (finding H3-9) — `findLinks` links ONLY pod
 * output. The live cache that gates links (`knownNames`) holds pods only, so a
 * `ns/name` collision with another kind (a Deployment named like a pod) must
 * never produce a link that opens the wrong object.
 * Planner-owned — READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import type { DetectedIntent_Serialize as DetectedIntent } from "../bindings";
import { findLinks } from "./linkify";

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
];
const KNOWN = new Set(["checkout/api-7d9f-x2k"]);

describe("H3-9: findLinks returns [] for non-pod resources", () => {
  it("a non-pod resource token never links, even when ns/name is in the pod cache", () => {
    for (const resource of ["deployments", "deploy", "svc", "services", "nodes", "configmaps", "statefulsets.apps", "pods.v1"]) {
      expect(findLinks(ROWS, intent({ resource }), KNOWN, null), resource).toEqual([]);
    }
  });

  it("the pod tokens `po`, `pod`, `pods` still link, case-insensitively", () => {
    for (const resource of ["po", "pod", "pods", "Pods", "PODS", "Po"]) {
      expect(findLinks(ROWS, intent({ resource }), KNOWN, null), resource).toEqual([
        { row: 1, startCol: 0, endCol: 12, name: "api-7d9f-x2k", namespace: "checkout" },
      ]);
    }
  });

  it("the -A layout follows the same rule", () => {
    const rows = ["NAMESPACE   NAME            READY", "checkout    api-7d9f-x2k    1/1"];
    const all = intent({ namespace: { kind: "all" } });
    expect(findLinks(rows, { ...all, resource: "deployments" }, KNOWN, null)).toEqual([]);
    expect(findLinks(rows, { ...all, resource: "po" }, KNOWN, null)).toHaveLength(1);
  });
});
