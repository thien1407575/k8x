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
  "port-forward", // arrow into a bracket — forward a port (CS-39)
] as const;

export type IconName = (typeof ICON_NAMES)[number];

export interface IconProps {
  name: IconName;
  /** Token classes only (size/colour), e.g. `"shrink-0 text-warn"`. */
  className?: string;
}

/** One static JSX drawing per icon (16×16 grid, currentColor only). */
const DRAWINGS: Record<IconName, ReactElement> = {
  warning: (
    <>
      <path d="M8 1.5 15 14H1Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <line x1="8" y1="6" x2="8" y2="9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="11.75" r="0.75" fill="currentColor" />
    </>
  ),
  error: (
    <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  ),
  close: (
    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  ),
  check: (
    <path
      d="M2.5 8.5l3.5 3.5 7.5-8"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <line x1="8" y1="7.25" x2="8" y2="11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="4.75" r="0.75" fill="currentColor" />
    </>
  ),
  "status-dot": <circle cx="8" cy="8" r="4" fill="currentColor" />,
  pending: (
    <circle
      cx="8"
      cy="8"
      r="5.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeDasharray="2 2.4"
      strokeLinecap="round"
    />
  ),
  context: <path d="M8 1.5 14.5 8 8 14.5 1.5 8Z" fill="currentColor" />,
  refresh: (
    <>
      <path
        d="M13.5 8a5.5 5.5 0 1 1-2-4.24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M11.5 0.9l0.2 3-3 0.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  "chevron-right": (
    <polyline
      points="6 3.5 10.5 8 6 12.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  more: (
    <>
      <circle cx="3" cy="8" r="1.25" fill="currentColor" />
      <circle cx="8" cy="8" r="1.25" fill="currentColor" />
      <circle cx="13" cy="8" r="1.25" fill="currentColor" />
    </>
  ),
  "arrow-up": (
    <path
      d="M8 13V3M3.5 7.5 8 3l4.5 4.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  "arrow-down": (
    <path
      d="M8 3v10M3.5 8.5 8 13l4.5-4.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  "port-forward": (
    <path
      d="M2 8h7M6 4.5 9.5 8 6 11.5M12.5 3v10"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
};

/** Decorative inline SVG; the caller keeps the text label (or aria-label). */
export function Icon(props: IconProps): ReactElement | null {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-icon={props.name}
      viewBox="0 0 16 16"
      width="1em"
      height="1em"
      className={props.className}
    >
      {DRAWINGS[props.name]}
    </svg>
  );
}

export default Icon;
