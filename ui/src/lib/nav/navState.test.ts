/**
 * CS-21-1 acceptance - sidebar state + keyboard model (header of ./navState.ts).
 */
import { describe, expect, it } from "vitest";
import { flattenNav, initialNavState, navKey, revealItem, setCollapsed, toggleGroup, type NavRow } from "./navState";
import type { NavGroup, NavItem } from "./tree";

const item = (id: string, label = id, namespaced = true): NavItem => ({
  id,
  label,
  target: { type: "resource", gvr: id },
  namespaced,
});
const TREE: NavGroup[] = [
  { id: "cluster", label: "Cluster", items: [item("v1/nodes", "Nodes", false)], groups: [] },
  { id: "workloads", label: "Workloads", items: [item("pods", "Pods"), item("apps/v1/deployments", "Deployments")], groups: [] },
  {
    id: "custom",
    label: "Custom Resources",
    items: [item("crd", "Definitions", false)],
    groups: [{ id: "crd:cert-manager.io", label: "cert-manager.io", items: [item("cm/v1/certificates", "Certificate")], groups: [] }],
  },
];
const ids = (rows: readonly NavRow[]) => rows.map((r) => r.id);

describe("state", () => {
  it("initial: open, only workloads expanded", () => {
    expect(initialNavState()).toEqual({ collapsed: false, expanded: ["workloads"] });
  });

  it("toggleGroup toggles without mutating; setCollapsed sets", () => {
    const s0 = initialNavState();
    const s1 = toggleGroup(s0, "cluster");
    expect([...s1.expanded].sort()).toEqual(["cluster", "workloads"]);
    expect(s0.expanded).toEqual(["workloads"]);
    expect(toggleGroup(s1, "cluster").expanded).toEqual(["workloads"]);
    expect(setCollapsed(s0, true).collapsed).toBe(true);
    expect(setCollapsed(s0, true).expanded).toEqual(s0.expanded);
  });

  it("revealItem expands the owning group(s), including a nested one", () => {
    const s = revealItem({ collapsed: false, expanded: [] }, TREE, "cm/v1/certificates");
    expect([...s.expanded].sort()).toEqual(["crd:cert-manager.io", "custom"]);
    expect(revealItem(initialNavState(), TREE, "unknown")).toEqual(initialNavState());
  });
});

describe("flattenNav", () => {
  it("lists group rows and the items of expanded groups only", () => {
    const rows = flattenNav(TREE, initialNavState());
    expect(ids(rows)).toEqual(["cluster", "workloads", "pods", "apps/v1/deployments", "custom"]);
    expect(rows[0]).toEqual({ kind: "group", id: "cluster", label: "Cluster", depth: 0, expanded: false });
    expect(rows[2]).toEqual({ kind: "item", id: "pods", label: "Pods", depth: 1, groupId: "workloads" });
  });

  it("nested group rows come after the parent's items, at depth 1", () => {
    const rows = flattenNav(TREE, { collapsed: false, expanded: ["custom", "crd:cert-manager.io"] });
    expect(ids(rows).slice(-4)).toEqual(["custom", "crd", "crd:cert-manager.io", "cm/v1/certificates"]);
    const nested = rows.find((r) => r.id === "crd:cert-manager.io");
    expect(nested).toMatchObject({ kind: "group", depth: 1, expanded: true });
  });
});

describe("navKey", () => {
  const open = () => flattenNav(TREE, { collapsed: false, expanded: ["workloads", "custom"] });
  // cluster, workloads, pods, deployments, custom, crd, crd:cert-manager.io

  it("ArrowDown/Up/Home/End move focus without wrapping", () => {
    expect(navKey(open(), "cluster", "ArrowDown")).toEqual({ type: "focus", id: "workloads" });
    expect(navKey(open(), null, "ArrowDown")).toEqual({ type: "focus", id: "cluster" });
    expect(navKey(open(), "pods", "ArrowUp")).toEqual({ type: "focus", id: "workloads" });
    expect(navKey(open(), "cluster", "ArrowUp")).toBeNull();
    expect(navKey(open(), "crd:cert-manager.io", "ArrowDown")).toBeNull();
    expect(navKey(open(), "pods", "Home")).toEqual({ type: "focus", id: "cluster" });
    expect(navKey(open(), "pods", "End")).toEqual({ type: "focus", id: "crd:cert-manager.io" });
  });

  it("ArrowRight expands a collapsed group, else goes to its first child", () => {
    expect(navKey(open(), "cluster", "ArrowRight")).toEqual({ type: "toggle", id: "cluster", expanded: true });
    expect(navKey(open(), "workloads", "ArrowRight")).toEqual({ type: "focus", id: "pods" });
    expect(navKey(open(), "pods", "ArrowRight")).toBeNull();
  });

  it("ArrowLeft collapses an expanded group, else goes to the parent group", () => {
    expect(navKey(open(), "workloads", "ArrowLeft")).toEqual({ type: "toggle", id: "workloads", expanded: false });
    expect(navKey(open(), "pods", "ArrowLeft")).toEqual({ type: "focus", id: "workloads" });
    expect(navKey(open(), "cluster", "ArrowLeft")).toBeNull();
  });

  it("Enter/Space: activate an item, toggle a group; other keys null", () => {
    expect(navKey(open(), "pods", "Enter")).toEqual({ type: "activate", id: "pods" });
    expect(navKey(open(), "pods", " ")).toEqual({ type: "activate", id: "pods" });
    expect(navKey(open(), "cluster", "Enter")).toEqual({ type: "toggle", id: "cluster", expanded: true });
    expect(navKey(open(), "workloads", " ")).toEqual({ type: "toggle", id: "workloads", expanded: false });
    expect(navKey(open(), "pods", "x")).toBeNull();
    expect(navKey(open(), "pods", "Tab")).toBeNull();
  });
});
