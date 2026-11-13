/**
 * Theme selection (cs-ui-q1; ui-shell §8, §13 #7).
 *
 * Mechanism (frozen — openspec/changes/cs-ui-q1-quality-gaps/design.md §Theme):
 * the resolved theme is written to `data-theme` on `<html>`; `index.css`
 * keeps `k8x-dark` in `@theme` and overrides every `--color-*` token under
 * `:root[data-theme="k8x-light"]` (in `@layer base`). The preference
 * defaults to `auto` = follow `prefers-color-scheme`; persistence and the
 * `workbench.theme` setting are CS-07. No I/O, no logging.
 */

export const THEME_NAMES = ["k8x-dark", "k8x-light"] as const;
export type ThemeName = (typeof THEME_NAMES)[number];
export type ThemePreference = "auto" | ThemeName;

export const THEME_ATTRIBUTE = "data-theme";
export const DEFAULT_THEME_PREFERENCE: ThemePreference = "auto";
/** Media query whose `matches` means "the OS/WebView prefers light". */
export const SYSTEM_LIGHT_QUERY = "(prefers-color-scheme: light)";

/** The subset of `MediaQueryList` the theme helper needs (injectable in tests). */
export interface ColorSchemeQuery {
  readonly matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
}

/**
 * Type guard for an untrusted value (future settings file, CS-07):
 * exactly `"auto" | "k8x-dark" | "k8x-light"`.
 */
export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "auto" || value === "k8x-dark" || value === "k8x-light";
}

/**
 * Pure: `auto` → `k8x-light` iff `systemPrefersLight === true`, else
 * `k8x-dark` (unknown system preference ⇒ dark, matching the window theme);
 * an explicit theme is returned unchanged.
 */
export function resolveTheme(pref: ThemePreference, systemPrefersLight: boolean | null): ThemeName {
  if (pref !== "auto") return pref;
  return systemPrefersLight === true ? "k8x-light" : "k8x-dark";
}

/**
 * `window.matchMedia(SYSTEM_LIGHT_QUERY)`, or `null` when `matchMedia` is
 * unavailable (jsdom). Called as a method on `globalThis` — a detached
 * `matchMedia` throws "Illegal invocation" in real browsers.
 */
export function systemColorSchemeQuery(): ColorSchemeQuery | null {
  return globalThis.matchMedia?.(SYSTEM_LIGHT_QUERY) ?? null;
}

/**
 * Writes the resolved theme to `root`'s `data-theme`. With `auto` and a
 * non-null `query` it also follows `query` `change` events until the
 * returned cleanup runs (cleanup removes the listener, keeps the attribute).
 * An explicit theme subscribes to nothing. Never throws.
 */
export function applyTheme(
  pref: ThemePreference,
  root: HTMLElement = document.documentElement,
  query: ColorSchemeQuery | null = systemColorSchemeQuery(),
): () => void {
  const write = (): void => {
    root.setAttribute(THEME_ATTRIBUTE, resolveTheme(pref, query?.matches ?? null));
  };
  write();
  if (pref !== "auto" || query === null) return () => {};
  const onChange = (): void => write();
  query.addEventListener("change", onChange);
  return () => {
    query.removeEventListener("change", onChange);
  };
}
