/**
 * CS-52 acceptance (52-1) — settings search index. Planner-owned, READ-ONLY.
 * openspec/changes/cs-52-settings-ia/design.md §D2, §D4.
 */
import { describe, expect, it } from "vitest";
import { SETTING_KEYS, SETTING_LABELS } from "./settings";
import { SETTINGS_INDEX, SETTINGS_SECTIONS, matchRows, splitHighlight } from "./settingsIndex";

/** Keys with no Settings row today (window geometry pins) — design D2. */
const NO_ROW = new Set(["workbench.sideBar.pinned", "workbench.panel.pinned", "workbench.auxBar.pinned"]);

describe("SETTINGS_SECTIONS", () => {
  it("lists the sections in nav order", () => {
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual([
      "appearance",
      "safety",
      "inspector",
      "table",
      "terminal",
      "window",
      "clusters",
      "kubeconfig",
    ]);
    expect(SETTINGS_SECTIONS.map((s) => s.label)).toEqual([
      "Appearance",
      "Safety",
      "Inspector",
      "Table",
      "Terminal",
      "Window",
      "Clusters",
      "Kubeconfig sources",
    ]);
  });
});

describe("SETTINGS_INDEX", () => {
  it("covers every setting key that has a row, and no pinned key", () => {
    const covered = new Set<string>(SETTINGS_INDEX.flatMap((r) => r.keys));
    for (const key of SETTING_KEYS) {
      if (NO_ROW.has(key)) expect(covered.has(key), key).toBe(false);
      else expect(covered.has(key), key).toBe(true);
    }
  });

  it("single-key rows are keyed by the setting key and keep the frozen label", () => {
    const single = SETTINGS_INDEX.filter((r) => r.keys.length === 1 && r.id === r.keys[0]);
    expect(single.length).toBeGreaterThan(10);
    for (const row of single) expect(row.label, row.id).toBe(SETTING_LABELS[row.keys[0]]);
  });

  it("every row belongs to a known section and ids are unique", () => {
    const sections = new Set(SETTINGS_SECTIONS.map((s) => s.id));
    const ids = SETTINGS_INDEX.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const row of SETTINGS_INDEX) expect(sections.has(row.section), row.id).toBe(true);
  });

  it("maps the sections per design D2", () => {
    const sectionOf = (id: string) => SETTINGS_INDEX.find((r) => r.id === id)?.section;
    expect(sectionOf("workbench.theme")).toBe("appearance");
    expect(sectionOf("table.density")).toBe("appearance");
    expect(sectionOf("workbench.groupColors")).toBe("appearance");
    expect(sectionOf("confirm.typedDelete")).toBe("safety");
    expect(sectionOf("inspector.width")).toBe("inspector");
    expect(sectionOf("table.sortCycle")).toBe("table");
    expect(sectionOf("table.confirmTypeThreshold")).toBe("table");
    expect(sectionOf("terminal.windowsShell")).toBe("terminal");
    expect(sectionOf("window.onClusterSwitch")).toBe("window");
    expect(sectionOf("clusters")).toBe("clusters");
  });
});

describe("matchRows", () => {
  it("an empty or whitespace query matches every row", () => {
    const all = new Set(SETTINGS_INDEX.map((r) => r.id));
    expect(matchRows("")).toEqual(all);
    expect(matchRows("   ")).toEqual(all);
  });

  it("matches the label case-insensitively", () => {
    const hit = matchRows("DENSITY");
    expect(hit.has("table.density")).toBe(true);
    expect(hit.has("workbench.theme")).toBe(false);
  });

  it("matches the hint text too", () => {
    // the force-delete hint belongs to the typed-delete row
    expect(matchRows("force delete").has("confirm.typedDelete")).toBe(true);
  });

  it("returns an empty set when nothing matches", () => {
    expect(matchRows("zzzz-no-such-setting").size).toBe(0);
  });

  it("treats regex and markup characters as plain text", () => {
    for (const q of ["(", "[", "\\", ".*", "<img onerror=x>"]) {
      expect(() => matchRows(q), q).not.toThrow();
      expect(matchRows(q).size, q).toBe(0);
    }
  });

  it("filters a custom row list", () => {
    const rows = [
      { id: "a", section: "appearance", label: "Alpha", keys: [] },
      { id: "b", section: "table", label: "Beta", hint: "alphabet soup", keys: [] },
    ] as const;
    expect([...matchRows("alpha", rows)].sort()).toEqual(["a", "b"]);
  });
});

describe("splitHighlight", () => {
  it("splits around a case-insensitive match and keeps the original casing", () => {
    expect(splitHighlight("Table density", "DEN")).toEqual([
      { text: "Table ", match: false },
      { text: "den", match: true },
      { text: "sity", match: false },
    ]);
  });

  it("marks every occurrence", () => {
    expect(splitHighlight("abab", "ab")).toEqual([
      { text: "ab", match: true },
      { text: "ab", match: true },
    ]);
  });

  it("no query or no match returns the text unsplit", () => {
    expect(splitHighlight("Theme", "")).toEqual([{ text: "Theme", match: false }]);
    expect(splitHighlight("Theme", "xyz")).toEqual([{ text: "Theme", match: false }]);
  });

  it("never interprets the query as a regex", () => {
    expect(() => splitHighlight("a(b", "(")).not.toThrow();
    expect(splitHighlight("a(b", "(")).toEqual([
      { text: "a", match: false },
      { text: "(", match: true },
      { text: "b", match: false },
    ]);
  });
});
