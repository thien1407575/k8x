/**
 * Test-only glyph detector (cs-ui-q1; DECISIONS #36; ui-quality.md §4).
 * Planner-owned — READ-ONLY for implementers.
 *
 * Banned as icons: Misc Symbols + Dingbats (⚠ ✓ ✕ ✦ …), Geometric Shapes
 * (● ◌ ◆ ▸ …), Misc Symbols and Arrows (⬤ …), Supplemental Arrows-A (⟳ …),
 * Enclosed Alphanumerics (ⓘ …), ⋯, ×, the emoji variation selector and the
 * emoji planes (🔒 …). Typography stays allowed: · — … – § ≤ ≥ Σ and the
 * Arrows block (← → ↑ ↓ ⇄ ⇒ — key names and labels); a JSX line that is only
 * an arrow is caught separately by `STANDALONE_ARROW_LINE`.
 */
export const ICON_GLYPH =
  /[☀-➿■-◿⬀-⯿⟰-⟿①-⓿⋯×]|️|[\u{1F000}-\u{1FAFF}]/u;

/** A source line whose only content is one arrow (an arrow used as an icon in JSX text). */
export const STANDALONE_ARROW_LINE = /^\s*[←-⇿]\s*$/u;
