/**
 * CS-09-2 acceptance — manifest IPC adapter + pure helpers
 * (openspec/changes/cs-09-yaml-apply/design.md §4.1). Planner-owned —
 * READ-ONLY for implementers. Tauri mode is simulated with
 * `window.__TAURI_INTERNALS__` + a recording `../bindings` fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  calls: [] as Array<{ cmd: string; args: unknown[] }>,
  reply: { status: "ok", data: null } as unknown,
}));

vi.mock("../bindings", () => ({
  commands: {
    resourceManifestView: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "view", args });
      return fake.reply;
    },
    resourceManifestDryRun: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "dryRun", args });
      return fake.reply;
    },
    resourceManifestApply: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "apply", args });
      return fake.reply;
    },
  },
  events: {
    watchBatch: { listen: async () => () => undefined },
    clusterConnectProgress: { listen: async () => () => undefined },
  },
}));

import {
  MANIFEST_NEEDS_DESKTOP,
  MAX_DIFF_LINES,
  MAX_MANIFEST_TEXT_BYTES,
  applyManifest,
  conflictText,
  dryRunManifest,
  invalidText,
  lineDiff,
  podManifestRef,
  textBytes,
  viewManifest,
  type ResourceRef,
} from "./manifest";
import { MOCK_PODS } from "../mock-data";

const POD = MOCK_PODS[1];
const REF: ResourceRef = { group: "", version: "v1", resource: "configmaps", namespace: "shop", name: "app-config" };

beforeEach(() => {
  fake.calls.length = 0;
  fake.reply = { status: "ok", data: null };
});

describe("pure helpers", () => {
  it("podManifestRef is the core v1 pod reference; caps match the backend", () => {
    expect(podManifestRef("shop", "web-0")).toEqual({
      group: "",
      version: "v1",
      resource: "pods",
      namespace: "shop",
      name: "web-0",
    });
    expect(MAX_MANIFEST_TEXT_BYTES).toBe(1024 * 1024);
    expect(MAX_DIFF_LINES).toBe(20000);
    expect(textBytes("abc")).toBe(3);
    expect(textBytes("é")).toBe(2);
    expect(textBytes("日本")).toBe(6);
    expect(textBytes("😀")).toBe(4);
  });

  it("lineDiff keeps order, puts deletions before additions, ignores the trailing newline", () => {
    expect(lineDiff("a\nb\n", "a\nb")).toEqual({
      lines: [
        { op: "same", text: "a" },
        { op: "same", text: "b" },
      ],
      truncated: false,
    });
    expect(lineDiff("a\nmode: blue\nc", "a\nmode: green\nc\nd")).toEqual({
      lines: [
        { op: "same", text: "a" },
        { op: "del", text: "mode: blue" },
        { op: "add", text: "mode: green" },
        { op: "same", text: "c" },
        { op: "add", text: "d" },
      ],
      truncated: false,
    });
    expect(lineDiff("", "")).toEqual({ lines: [], truncated: false });
    expect(lineDiff("", "x")).toEqual({ lines: [{ op: "add", text: "x" }], truncated: false });
  });

  it("lineDiff gives up above MAX_DIFF_LINES input lines", () => {
    const half = Array.from({ length: MAX_DIFF_LINES / 2 + 1 }, (_, i) => `l${i}`).join("\n");
    expect(lineDiff(half, `${half}\nextra`)).toEqual({ lines: [], truncated: true });
    const small = Array.from({ length: 100 }, (_, i) => `l${i}`).join("\n");
    expect(lineDiff(small, small).truncated).toBe(false);
  });

  it("conflict and invalid texts", () => {
    expect(conflictText({ manager: "helm", field: ".data.mode" })).toBe(".data.mode — managed by helm");
    expect(conflictText({ manager: null, field: ".data.x" })).toBe(".data.x — managed by another field manager");
    expect(invalidText({ field: "data.mode", reason: "FieldValueInvalid" })).toBe("data.mode: FieldValueInvalid");
    expect(invalidText({ field: null, reason: "FieldValueRequired" })).toBe("FieldValueRequired");
  });
});

describe("mock mode", () => {
  it("views a fixture pod; unknown pods are a 404; dry-run/apply need the desktop app; no IPC", async () => {
    const view = await viewManifest("prod-eu-west", podManifestRef(POD.namespace, POD.name));
    expect(view).toMatchObject({ format: "json", masked: false, editable: true, kind: "Pod", apiVersion: "v1" });
    const obj = JSON.parse(view.text) as { metadata: { name: string; namespace: string } };
    expect(obj.metadata).toMatchObject({ name: POD.name, namespace: POD.namespace });
    await expect(viewManifest("prod-eu-west", podManifestRef("checkout", "nope"))).rejects.toMatchObject({
      kind: "k8s",
      code: 404,
    });
    await expect(dryRunManifest({ clusterId: "c", target: REF, text: "{}", force: false })).rejects.toEqual({
      kind: "invalid",
      message: MANIFEST_NEEDS_DESKTOP,
    });
    await expect(applyManifest({ clusterId: "c", ticketId: "m-1" })).rejects.toEqual({
      kind: "invalid",
      message: MANIFEST_NEEDS_DESKTOP,
    });
    expect(fake.calls).toEqual([]);
  });
});

describe("tauri mode", () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("sends exactly the frozen arguments and returns the payload", async () => {
    const view = { text: "{}", format: "json", masked: false, editable: true, kind: "ConfigMap", apiVersion: "v1" };
    fake.reply = { status: "ok", data: view };
    await expect(viewManifest("kind", REF)).resolves.toEqual(view);
    const ready = {
      type: "ready",
      ticketId: "m-1",
      live: "{}",
      result: "{}",
      format: "json",
      changed: true,
      force: false,
    };
    fake.reply = { status: "ok", data: ready };
    await expect(dryRunManifest({ clusterId: "kind", target: REF, text: "{}", force: false })).resolves.toEqual(ready);
    fake.reply = { status: "ok", data: { type: "applied", text: "{}", format: "json" } };
    await applyManifest({ clusterId: "kind", ticketId: "m-1" });
    expect(fake.calls).toEqual([
      { cmd: "view", args: ["kind", REF] },
      { cmd: "dryRun", args: [{ clusterId: "kind", target: REF, text: "{}", force: false }] },
      { cmd: "apply", args: [{ clusterId: "kind", ticketId: "m-1" }] },
    ]);
  });

  it("rethrows typed IpcErrors verbatim", async () => {
    const err = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: patch configmaps" };
    fake.reply = { status: "error", error: err };
    await expect(dryRunManifest({ clusterId: "kind", target: REF, text: "{}", force: true })).rejects.toEqual(err);
    await expect(viewManifest("kind", REF)).rejects.toEqual(err);
  });
});
