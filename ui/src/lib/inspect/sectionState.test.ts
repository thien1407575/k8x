/** CS-34-1a [red] — section open state + in-memory memory (design.md §34-1a, ui-ux §8). */
import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { createSectionMemory, sectionMemory, useSectionState, type SectionDef } from "./sectionState";

const SECTIONS: SectionDef[] = [
  { id: "containers", title: "Containers", defaultOpen: true },
  { id: "events", title: "Events", defaultOpen: false },
];

describe("createSectionMemory", () => {
  it("stores per kind + section id and clears", () => {
    const m = createSectionMemory();
    expect(m.get("pod", "events")).toBeUndefined();
    m.set("pod", "events", true);
    m.set("service", "events", false);
    expect(m.get("pod", "events")).toBe(true);
    expect(m.get("service", "events")).toBe(false);
    m.clear();
    expect(m.get("pod", "events")).toBeUndefined();
    expect(m.get("service", "events")).toBeUndefined();
  });

  it("instances are independent of each other and of the app-wide one", () => {
    const a = createSectionMemory();
    const b = createSectionMemory();
    a.set("pod", "events", true);
    expect(a.get("pod", "events")).toBe(true);
    expect(b.get("pod", "events")).toBeUndefined();
    expect(sectionMemory.get("pod", "events")).toBeUndefined();
  });
});

describe("useSectionState", () => {
  it("starts from defaults", () => {
    const memory = createSectionMemory();
    const { result } = renderHook(() => useSectionState("pod", SECTIONS, { remember: true, memory }));
    expect(result.current.isOpen("containers")).toBe(true);
    expect(result.current.isOpen("events")).toBe(false);
  });

  it("toggles re-render and are remembered for the next mount of the same kind", () => {
    const memory = createSectionMemory();
    const first = renderHook(() => useSectionState("pod", SECTIONS, { remember: true, memory }));
    act(() => first.result.current.setOpen("events", true));
    act(() => first.result.current.setOpen("containers", false));
    expect(first.result.current.isOpen("events")).toBe(true);
    expect(first.result.current.isOpen("containers")).toBe(false);
    first.unmount();
    expect(memory.get("pod", "events")).toBe(true);

    const again = renderHook(() => useSectionState("pod", SECTIONS, { remember: true, memory }));
    expect(again.result.current.isOpen("events")).toBe(true);
    expect(again.result.current.isOpen("containers")).toBe(false);

    const otherKind = renderHook(() => useSectionState("service", SECTIONS, { remember: true, memory }));
    expect(otherKind.result.current.isOpen("events")).toBe(false);
    expect(otherKind.result.current.isOpen("containers")).toBe(true);
  });

  it("remember=false uses defaults only and never writes the memory", () => {
    const memory = createSectionMemory();
    memory.set("pod", "events", true);
    expect(memory.get("pod", "events")).toBe(true);
    const { result } = renderHook(() => useSectionState("pod", SECTIONS, { remember: false, memory }));
    expect(result.current.isOpen("events")).toBe(false);
    expect(result.current.isOpen("containers")).toBe(true);
    act(() => result.current.setOpen("containers", false));
    expect(result.current.isOpen("containers")).toBe(false);
    expect(memory.get("pod", "containers")).toBeUndefined();
  });
});
