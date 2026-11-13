/**
 * WCAG 2.x contrast helpers (cs-ui-q1; ui-quality.md §1, checklist #12).
 * Pure, no DOM. Used by the token contrast acceptance test; hex only
 * (`#rgb` / `#rrggbb`) — OKLCH tokens arrive with the CS-07 theme engine.
 *
 * Signatures frozen — openspec/changes/cs-ui-q1-quality-gaps/design.md §Contrast.
 */

/** sRGB channels 0–255. */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** WCAG 2.2 AA: normal text. */
export const AA_TEXT = 4.5;
/** WCAG 2.2 AA: UI components / graphical objects / focus indicator. */
export const AA_NON_TEXT = 3;

/**
 * `#rgb` or `#rrggbb` (case-insensitive, surrounding whitespace ignored) →
 * channels; anything else (names, `rgb()`, `#rrggbbaa`, `var()`) → `null`.
 * STUB (cs-ui-q1 [red]).
 */
export function parseHexColor(text: string): Rgb | null {
  void text;
  return null;
}

/** WCAG relative luminance (0 black … 1 white). STUB (cs-ui-q1 [red]). */
export function relativeLuminance(color: Rgb): number {
  void color;
  return Number.NaN;
}

/**
 * WCAG contrast ratio (1–21, symmetric); `null` when either colour does not
 * parse. STUB (cs-ui-q1 [red]).
 */
export function contrastRatio(a: string, b: string): number | null {
  void a;
  void b;
  return null;
}

/**
 * `top` at opacity `alpha` (clamped to 0–1) composited over the opaque
 * `bottom`, per channel in sRGB, rounded → lower-case `#rrggbb`; `null` when
 * either colour does not parse. Approximates Tailwind `bg-x/NN` tints.
 * STUB (cs-ui-q1 [red]).
 */
export function blendOver(top: string, alpha: number, bottom: string): string | null {
  void top;
  void alpha;
  void bottom;
  return null;
}
