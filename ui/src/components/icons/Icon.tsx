/**
 * Inline SVG icons (cs-ui-q1; DECISIONS #36; ui-quality.md §4).
 *
 * Contract (frozen — openspec/changes/cs-ui-q1-quality-gaps/design.md §Icon):
 * - one `<svg>` per icon, authored as JSX in this file: no SVG from strings,
 *   no raw-HTML props, no `<use>`/`<image>`/`href`, no remote `src`,
 *   no icon dependency;
 * - `aria-hidden="true"` + `focusable="false"`: an icon is never the only
 *   carrier of meaning — the caller keeps the text label (or an `aria-label`
 *   on the parent control when icon-only);
 * - `data-icon={name}`, `viewBox="0 0 16 16"`, `width`/`height` = `1em`
 *   (scales with the text, holds at 200% zoom);
 * - colour only through `currentColor` (the caller's `text-*` token class);
 *   `fill`/`stroke` attributes are `currentColor` or `none`, never a literal.
 *
 * Replaces the unicode glyph icons listed in design.md §Glyph inventory.
 */
import type { ReactElement } from "react";

export const ICON_NAMES = [
  "warning", // ⚠ warning / error headline
  "error", // ✕ status failure (ns-failures, disconnected, copy failed)
  "close", // × close button (tab, cheat sheet)
  "check", // ✓ success
  "info", // ⓘ note
  "status-dot", // ● ⬤ status dot (statusbar, banner, pods status chip)
  "pending", // ◌ connecting / waiting / reconnecting
  "context", // ◆ pinned context
  "refresh", // ⟳ refresh
  "chevron-right", // ▸ breadcrumb separator
  "more", // ⋯ overflow menu
  "arrow-up", // ↑ previous match
  "arrow-down", // ↓ next match
] as const;

export type IconName = (typeof ICON_NAMES)[number];

export interface IconProps {
  name: IconName;
  /** Token classes only (size/colour), e.g. `"shrink-0 text-warn"`. */
  className?: string;
}

/** STUB (cs-ui-q1 [red]) — implementer replaces the body; signature frozen. */
export function Icon(props: IconProps): ReactElement | null {
  void props;
  return null;
}

export default Icon;
