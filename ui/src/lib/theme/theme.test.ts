/**
 * cs-ui-q1 acceptance — theme selection (`data-theme` on <html>, default
 * `auto` = prefers-color-scheme; ui-shell §8, §13 #7;
 * openspec/changes/cs-ui-q1-quality-gaps/design.md §Theme).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyTheme,
  type ColorSchemeQuery,
  DEFAULT_THEME_PREFERENCE,
  isThemePreference,
  resolveTheme,
  SYSTEM_LIGHT_QUERY,
  systemColorSchemeQuery,
  THEME_ATTRIBUTE,
  THEME_NAMES,
} from "./theme";

function fakeQuery(matches: boolean) {
  const listeners = new Set<() => void>();
  const q = {
    matches,
    addEventListener: vi.fn((_t: "change", l: () => void) => void listeners.add(l)),
    removeEventListener: vi.fn((_t: "change", l: () => void) => void listeners.delete(l)),
    flip(next: boolean) {
      q.matches = next;
      for (const l of Array.from(listeners)) l();
    },
    listeners,
  };
  return q satisfies ColorSchemeQuery & { flip: (n: boolean) => void };
}

afterEach(() => {
  document.documentElement.removeAttribute(THEME_ATTRIBUTE);
  vi.unstubAllGlobals();
});

describe("theme constants", () => {
  it("are the frozen names", () => {
    expect(THEME_NAMES).toEqual(["k8x-dark", "k8x-light"]);
    expect(THEME_ATTRIBUTE).toBe("data-theme");
    expect(DEFAULT_THEME_PREFERENCE).toBe("auto");
    expect(SYSTEM_LIGHT_QUERY).toBe("(prefers-color-scheme: light)");
  });
});

describe("isThemePreference", () => {
  it("accepts exactly auto | k8x-dark | k8x-light", () => {
    for (const ok of ["auto", "k8x-dark", "k8x-light"]) expect(isThemePreference(ok), ok).toBe(true);
    for (const bad of ["", "dark", "light", "K8X-LIGHT", " auto", "k8x-light ", null, undefined, 1, {}, ["auto"]]) {
      expect(isThemePreference(bad), String(bad)).toBe(false);
    }
  });
});

describe("resolveTheme", () => {
  it("auto follows the system preference; unknown ⇒ dark", () => {
    expect(resolveTheme("auto", true)).toBe("k8x-light");
    expect(resolveTheme("auto", false)).toBe("k8x-dark");
    expect(resolveTheme("auto", null)).toBe("k8x-dark");
  });

  it("an explicit theme wins over the system", () => {
    expect(resolveTheme("k8x-light", false)).toBe("k8x-light");
    expect(resolveTheme("k8x-light", null)).toBe("k8x-light");
    expect(resolveTheme("k8x-dark", true)).toBe("k8x-dark");
  });
});

describe("systemColorSchemeQuery", () => {
  it("is null without matchMedia (jsdom)", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(systemColorSchemeQuery()).toBeNull();
  });

  it("asks matchMedia for the light query", () => {
    const q = fakeQuery(true);
    const mm = vi.fn(() => q);
    vi.stubGlobal("matchMedia", mm);
    expect(systemColorSchemeQuery()).toBe(q);
    expect(mm).toHaveBeenCalledWith("(prefers-color-scheme: light)");
  });
});

describe("applyTheme", () => {
  it("auto writes the resolved theme and follows system changes until cleanup", () => {
    const root = document.createElement("div");
    const q = fakeQuery(true);
    const stop = applyTheme("auto", root, q);
    expect(root.getAttribute("data-theme")).toBe("k8x-light");
    q.flip(false);
    expect(root.getAttribute("data-theme")).toBe("k8x-dark");
    q.flip(true);
    expect(root.getAttribute("data-theme")).toBe("k8x-light");
    stop();
    expect(q.listeners.size).toBe(0);
    q.flip(false);
    expect(root.getAttribute("data-theme")).toBe("k8x-light"); // cleanup keeps the attribute
  });

  it("an explicit theme ignores the system and subscribes to nothing", () => {
    const root = document.createElement("div");
    const q = fakeQuery(true);
    const stop = applyTheme("k8x-dark", root, q);
    expect(root.getAttribute("data-theme")).toBe("k8x-dark");
    expect(q.addEventListener).not.toHaveBeenCalled();
    q.flip(false);
    expect(root.getAttribute("data-theme")).toBe("k8x-dark");
    expect(() => stop()).not.toThrow();
  });

  it("auto without a system query falls back to dark", () => {
    const root = document.createElement("div");
    applyTheme("auto", root, null)();
    expect(root.getAttribute("data-theme")).toBe("k8x-dark");
  });

  it("defaults to <html> and the system query", () => {
    vi.stubGlobal("matchMedia", vi.fn(() => fakeQuery(true)));
    const stop = applyTheme("auto");
    expect(document.documentElement.getAttribute("data-theme")).toBe("k8x-light");
    stop();
  });

  it("re-applying replaces the theme (the caller runs the previous cleanup)", () => {
    const root = document.createElement("div");
    const q = fakeQuery(false);
    const stopAuto = applyTheme("auto", root, q);
    stopAuto();
    applyTheme("k8x-light", root, q);
    q.flip(false);
    expect(root.getAttribute("data-theme")).toBe("k8x-light");
  });
});
