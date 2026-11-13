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
 */
export function parseHexColor(text: string): Rgb | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (match === null) return null;
  const short = match[1];
  const hex = short.length === 3 ? short[0] + short[0] + short[1] + short[1] + short[2] + short[2] : short;
  const n = Number.parseInt(hex, 16);
  return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
}

/** Linearise one sRGB channel (WCAG 2.x: 0.04045 / 12.92 / 2.4). */
function linearChannel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance (0 black … 1 white). */
export function relativeLuminance(color: Rgb): number {
  return 0.2126 * linearChannel(color.r) + 0.7152 * linearChannel(color.g) + 0.0722 * linearChannel(color.b);
}

/**
 * WCAG contrast ratio (1–21, symmetric); `null` when either colour does not
 * parse.
 */
export function contrastRatio(a: string, b: string): number | null {
  const ca = parseHexColor(a);
  const cb = parseHexColor(b);
  if (ca === null || cb === null) return null;
  const la = relativeLuminance(ca);
  const lb = relativeLuminance(cb);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * `top` at opacity `alpha` (clamped to 0–1) composited over the opaque
 * `bottom`, per channel in sRGB, rounded → lower-case `#rrggbb`; `null` when
 * either colour does not parse. Approximates Tailwind `bg-x/NN` tints.
 */
export function blendOver(top: string, alpha: number, bottom: string): string | null {
  const t = parseHexColor(top);
  const b = parseHexColor(bottom);
  if (t === null || b === null) return null;
  const a = Math.min(1, Math.max(0, alpha));
  const mix = (x: number, y: number): string => Math.round(a * x + (1 - a) * y).toString(16).padStart(2, "0");
  return `#${mix(t.r, b.r)}${mix(t.g, b.g)}${mix(t.b, b.b)}`;
}
