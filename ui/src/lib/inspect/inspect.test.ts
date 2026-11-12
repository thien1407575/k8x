/**
 * CS-08a acceptance tests — Inspector display helpers (ui-shell §9, UXR-30 #5;
 * openspec/changes/cs-08a-row-keys-describe/design.md §TypeScript).
 */
import { describe, expect, it } from "vitest";
import type { ContainerStateInfo, EnvVarInfo } from "../api";
import {
  INSPECTOR_TARGET_PREFIX,
  displayText,
  envSourceText,
  inspectorTarget,
  podOfInspectorTarget,
  qosText,
  quantityOf,
  stateText,
} from "./inspect";

const state = (s: Partial<ContainerStateInfo> & Pick<ContainerStateInfo, "state">): ContainerStateInfo => ({
  reason: null,
  message: null,
  exitCode: null,
  startedAt: null,
  finishedAt: null,
  ...s,
});

describe("targets", () => {
  it("round-trips pod/<name>", () => {
    expect(INSPECTOR_TARGET_PREFIX).toBe("pod/");
    expect(inspectorTarget("api-1")).toBe("pod/api-1");
    expect(podOfInspectorTarget("pod/api-1")).toBe("api-1");
    expect(podOfInspectorTarget("pod/")).toBeNull();
    expect(podOfInspectorTarget("v1/pods")).toBeNull();
    expect(podOfInspectorTarget("")).toBeNull();
  });
});

describe("displayText", () => {
  it("shows — for missing values and sanitizes the rest", () => {
    expect(displayText(null)).toBe("—");
    expect(displayText(undefined)).toBe("—");
    expect(displayText("")).toBe("—");
    expect(displayText("ok")).toBe("ok");
    const out = displayText("a\u001b[31mred\u001b[0m\u202Eb");
    expect(out).not.toContain("\u001b");
    expect(out).not.toContain("\u202E");
    expect(out).toContain("red");
  });
});

describe("quantityOf", () => {
  const list = [
    { resource: "cpu", value: "250m" },
    { resource: "memory", value: "256Mi" },
  ];
  it("returns the raw quantity or — (never 0)", () => {
    expect(quantityOf(list, "cpu")).toBe("250m");
    expect(quantityOf(list, "memory")).toBe("256Mi");
    expect(quantityOf(list, "ephemeral-storage")).toBe("—");
    expect(quantityOf([], "cpu")).toBe("—");
  });
});

describe("stateText", () => {
  it("describes each container phase", () => {
    expect(stateText(state({ state: "running" }))).toBe("Running");
    expect(stateText(state({ state: "running", startedAt: "2026-11-12T10:05:00Z" }))).toBe(
      "Running since 2026-11-12T10:05:00Z",
    );
    expect(stateText(state({ state: "waiting" }))).toBe("Waiting");
    expect(stateText(state({ state: "waiting", reason: "CrashLoopBackOff" }))).toBe("Waiting (CrashLoopBackOff)");
    expect(stateText(state({ state: "terminated", reason: "OOMKilled", exitCode: 137 }))).toBe(
      "Terminated (OOMKilled, exit 137)",
    );
    expect(stateText(state({ state: "terminated", reason: "Completed" }))).toBe("Terminated (Completed)");
    expect(stateText(state({ state: "terminated", exitCode: 1 }))).toBe("Terminated (exit 1)");
    expect(stateText(state({ state: "terminated" }))).toBe("Terminated");
    expect(stateText(state({ state: "unknown" }))).toBe("Unknown");
  });

  it("sanitizes the reason", () => {
    const out = stateText(state({ state: "waiting", reason: "Err\u202Ex" }));
    expect(out).toBe("Waiting (Err\uFFFDx)");
  });
});

describe("envSourceText", () => {
  const env = (from: EnvVarInfo["from"]): EnvVarInfo => ({ name: "X", from });
  it("shows literal values and references only", () => {
    expect(envSourceText(env({ source: "value", value: "debug", redacted: false }))).toBe("debug");
    expect(envSourceText(env({ source: "value", value: "", redacted: false }))).toBe("");
    expect(envSourceText(env({ source: "value", value: "***REDACTED***", redacted: true }))).toBe("***REDACTED***");
    expect(envSourceText(env({ source: "secretKeyRef", name: "db-creds", key: "username" }))).toBe(
      "secret db-creds/username",
    );
    expect(envSourceText(env({ source: "configMapKeyRef", name: "flags", key: "features" }))).toBe(
      "configmap flags/features",
    );
    expect(envSourceText(env({ source: "fieldRef", path: "status.podIP" }))).toBe("field status.podIP");
    expect(envSourceText(env({ source: "resourceFieldRef", resource: "limits.memory" }))).toBe(
      "resource limits.memory",
    );
    expect(envSourceText(env({ source: "unknown" }))).toBe("—");
  });
});

describe("qosText", () => {
  it("names the class or —", () => {
    expect(qosText("Guaranteed")).toBe("Guaranteed");
    expect(qosText("BestEffort")).toBe("BestEffort");
    expect(qosText(null)).toBe("—");
  });
});
