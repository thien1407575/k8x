/**
 * CS-26 acceptance - user tab colours helpers (R-26-3/R-26-4).
 * openspec/changes/cs-26-kind-colors/design.md. Planner-owned - READ-ONLY for
 * implementers.
 */
import { afterEach, describe, expect, it } from "vitest";
import { HEX_COLOR_RE, applyGroupColors, isGroupColors, isHexColor, withGroupColor } from "./groupColors";
import { NAV_GROUP_IDS } from "../nav/tree";

// PRINCIPLES C1 lint bans hex string literals; test colours are built here.
const hex = (digits: string): string => `#${digits}`;

const BAD_HEX: unknown[] = [
  "",
  "#",
  hex("fff"),
  hex("12345"),
  hex("1234567"),
  hex("1a2b3c80"),
  "1a2b3c",
  " #1a2b3c",
  "#1a2b3c ",
  "#1a2b3c\n",
  "#gggggg",
  "red",
  "var(--color-bg)",
  "#1a2b3c;background:url(x)",
  "＃1a2b3c",
  null,
  undefined,
  0x1a2b3c,
  [hex("1a2b3c")],
];

describe("26-0 isHexColor / isGroupColors (used by isSettingsSnapshot)", () => {
  it("isHexColor is the strict Rust rule", () => {
    expect(HEX_COLOR_RE.source).toBe("^#[0-9a-fA-F]{6}$");
    for (const ok of [hex("1a2b3c"), hex("1A2B3C"), hex("000000"), hex("ffffff")]) expect(isHexColor(ok), ok).toBe(true);
    for (const bad of BAD_HEX) expect(isHexColor(bad), JSON.stringify(bad)).toBe(false);
  });

  it("isGroupColors accepts subsets of the 7 ids with hex values only", () => {
    expect(isGroupColors({})).toBe(true);
    expect(isGroupColors({ workloads: hex("aabbcc") })).toBe(true);
    expect(isGroupColors(Object.fromEntries(NAV_GROUP_IDS.map((id) => [id, hex("010203")])))).toBe(true);
    const bad: unknown[] = [
      null,
      hex("000000"),
      [hex("000000")],
      { pods: hex("000000") },
      { Cluster: hex("000000") },
      { cluster: hex("fff") },
      { cluster: null },
      { cluster: hex("000000"), extra: hex("000000") },
      { constructor: hex("000000") },
      JSON.parse('{"__proto__": "#000000"}'),
      ...BAD_HEX.map((v) => ({ network: v })),
    ];
    for (const b of bad) expect(isGroupColors(b), JSON.stringify(b)).toBe(false);
  });
});

describe("26-3 applyGroupColors", () => {
  const root = document.documentElement;
  const prop = (id: string) => root.style.getPropertyValue(`--color-group-${id}`);
  afterEach(() => {
    root.removeAttribute("style");
  });

  it("sets the valid overrides, removes the absent ones, touches nothing else", () => {
    root.style.setProperty("--color-bg", hex("101010"));
    root.style.setProperty("--color-group-network", hex("999999"));
    applyGroupColors({ workloads: hex("AABBCC"), custom: hex("010203") });
    expect(prop("workloads")).toBe(hex("aabbcc"));
    expect(prop("custom")).toBe(hex("010203"));
    expect(prop("network")).toBe("");
    expect(root.style.getPropertyValue("--color-bg")).toBe(hex("101010"));
    applyGroupColors({});
    for (const id of NAV_GROUP_IDS) expect(prop(id), id).toBe("");
  });

  it("an invalid input never reaches style and clears every override (fail closed)", () => {
    applyGroupColors({ workloads: hex("aabbcc") });
    for (const bad of [
      { workloads: "red;background:url(x)" },
      { pods: hex("000000") },
      { workloads: hex("aabbcc"), network: hex("fff") },
      hex("000000"),
      null,
    ]) {
      applyGroupColors(bad);
      const style = root.getAttribute("style") ?? "";
      expect(style, JSON.stringify(bad)).not.toContain("url(");
      expect(style, JSON.stringify(bad)).not.toContain("red");
      for (const id of NAV_GROUP_IDS) expect(prop(id), `${id} ${JSON.stringify(bad)}`).toBe("");
    }
  });

  it("writes to the given root", () => {
    const el = document.createElement("div");
    applyGroupColors({ access: hex("123456") }, el);
    expect(el.style.getPropertyValue("--color-group-access")).toBe(hex("123456"));
    expect(prop("access")).toBe("");
  });
});

describe("26-3 withGroupColor", () => {
  it("sets (lowercased) or removes one group, never mutates the input", () => {
    const base = Object.freeze({ workloads: hex("112233") });
    expect(withGroupColor(base, "network", hex("AABBCC"))).toEqual({ workloads: hex("112233"), network: hex("aabbcc") });
    expect(withGroupColor(base, "workloads", null)).toEqual({});
    expect(withGroupColor(base, "workloads", hex("445566"))).toEqual({ workloads: hex("445566") });
    expect(base).toEqual({ workloads: hex("112233") });
  });

  it("an invalid colour leaves the object unchanged", () => {
    const base = { workloads: hex("112233") };
    expect(withGroupColor(base, "network", "red")).toEqual(base);
    expect(withGroupColor(base, "network", hex("fff"))).toEqual(base);
    expect(withGroupColor(base, "network", hex("fff"))).not.toBe(base);
  });
});
