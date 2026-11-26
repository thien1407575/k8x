/**
 * CS-51 (51-1) acceptance - meaningful terminal tab labels
 * (openspec/changes/cs-51-terminal-ux/design.md section 2, ui-ux.md section 3).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Today every terminal tab reads `term` / `Terminal` (or the bare number `2`).
 * `activityTitle` (single-line title, `title` + sr-only) is NOT changed.
 */
import { describe, expect, it } from "vitest";
import { tabTitleParts } from "./tabTitle";
import { activityTitle, type Activity } from "./activity";
import { NEUTRAL_COLOR_VAR } from "../nav/kindMeta";
import { execTargetKey } from "../terminal/podExec";

function term(over: Partial<Activity> = {}): Activity {
  return {
    id: "t-1",
    kind: "terminal",
    clusterId: "kind-k8x-test",
    namespace: "checkout",
    target: "",
    zone: "bottom",
    pinned: false,
    sessionId: null,
    ...over,
  };
}

describe("tabTitleParts - terminal tabs (CS-51)", () => {
  it("local shell: small line `term`, main line = the pinned namespace, neutral colour", () => {
    expect(tabTitleParts(term())).toEqual({ kindShort: "term", name: "checkout", colorVar: NEUTRAL_COLOR_VAR });
  });

  it("all-namespaces pin reads `all namespaces`", () => {
    expect(tabTitleParts(term({ namespace: "*" })).name).toBe("all namespaces");
  });

  it("a numbered duplicate (target `2`, `3`) reads `<namespace> (N)`, never a bare number", () => {
    expect(tabTitleParts(term({ target: "2" })).name).toBe("checkout (2)");
    expect(tabTitleParts(term({ target: "3", namespace: "*" })).name).toBe("all namespaces (3)");
  });

  it("never the generic word `Terminal` for an open local shell", () => {
    expect(tabTitleParts(term()).name).not.toBe("Terminal");
    expect(tabTitleParts(term({ target: "2" })).name).not.toMatch(/^2$/);
  });

  it("pod shell (exec key): small line `exec`, main line `<pod>/<container>`", () => {
    const target = execTargetKey({ namespace: "shop", pod: "api-7d9f6c", container: "app", shell: "sh" });
    expect(tabTitleParts(term({ target }))).toEqual({
      kindShort: "exec",
      name: "api-7d9f6c/app",
      colorVar: NEUTRAL_COLOR_VAR,
    });
  });

  it("pod shell display copy (App renames duplicates `<pod> · <container> · k`) keeps `exec` and gets `(k)`", () => {
    expect(tabTitleParts(term({ target: "api-7d9f6c · app" }))).toMatchObject({
      kindShort: "exec",
      name: "api-7d9f6c/app",
    });
    expect(tabTitleParts(term({ target: "api-7d9f6c · app · 2" }))).toMatchObject({
      kindShort: "exec",
      name: "api-7d9f6c/app (2)",
    });
  });

  it("a hostile namespace name stays plain text (no markup interpretation)", () => {
    const hostile = '<img src=x onerror="1">';
    expect(tabTitleParts(term({ namespace: hostile })).name).toBe(hostile);
  });

  it("guard: activityTitle (single-line title) is unchanged", () => {
    expect(activityTitle(term())).toBe("Terminal");
    expect(activityTitle(term({ target: "2" }))).toBe("Terminal · 2");
  });

  it("guard: non-terminal tabs keep their labels", () => {
    expect(tabTitleParts(term({ kind: "logs", target: "pod/api-1" })).kindShort).toBe("logs");
    expect(tabTitleParts(term({ kind: "workloads", target: "v1/pods" })).kindShort).toBe("pod");
  });
});
