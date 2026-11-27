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
  // cs-38 action icons (DECISIONS #57)
  "plus",
  "minus",
  "arrow-left",
  "terminal",
  "shell",
  "logs",
  "edit",
  "yaml",
  "delete",
  "scale",
  "restart",
  "copy",
  "stop",
  "port-forward", // arrow into a bracket — forward a port (CS-39 drawing wins, R-38-G1-1)
  "undo",
  "wide",
  "density",
  "history",
  "follow",
  "wrap",
  "clock",
  "regex",
  "unsplit",
  "lock",
  "settings",
  "new-window",
  "pin", // push-pin: context pin chip (CS-51)
  "no-desktop", // monitor with slash: needs the desktop app (CS-51)
  "load-older", // arrow up to a top bar: load earlier log lines (CS-50)
  // cs-48 node / namespace actions
  "cordon", // bar across a node: stop scheduling
  "uncordon", // bar lifted off a node: resume scheduling
  "drain", // node with arrows leaving: evict pods
  "switch", // two opposing arrows: use as namespace scope
] as const;

export type IconName = (typeof ICON_NAMES)[number];

export interface IconProps {
  name: IconName;
  /** Token classes only (size/colour), e.g. `"shrink-0 text-warn"`. */
  className?: string;
}

/** Shared stroke style for the cs-38 drawings (currentColor only). */
const LINE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: "1.5",
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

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
  plus: <path d="M8 3v10M3 8h10" {...LINE} />,
  minus: <path d="M3 8h10" {...LINE} />,
  "arrow-left": <path d="M13 8H3M7 3.5 2.5 8 7 12.5" {...LINE} />,
  terminal: (
    <>
      <rect x="1.5" y="2.5" width="13" height="11" rx="2" {...LINE} />
      <path d="M4.5 6l2.5 2-2.5 2M8.5 10.5h3" {...LINE} />
    </>
  ),
  shell: <path d="M3 4.5 7 8l-4 3.5M8.5 12.5h5" {...LINE} />,
  logs: <path d="M4 2.5h5.5l3 3v8H4zM9.5 2.5v3h3M6.5 8.5h4M6.5 11h4" {...LINE} />,
  edit: <path d="M10.5 2.5l3 3-8 8H2.5v-3zM9 4l3 3" {...LINE} />,
  yaml: (
    <path
      d="M6 2.5C4.5 2.5 4.5 4 4.5 5.5S4 8 2.5 8c1.5 0 2 .5 2 2.5s0 3 1.5 3M10 2.5c1.5 0 1.5 1.5 1.5 3S12 8 13.5 8c-1.5 0-2 .5-2 2.5s0 3-1.5 3"
      {...LINE}
    />
  ),
  delete: <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.75 6.5v4.5M9.25 6.5v4.5" {...LINE} />,
  scale: <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" {...LINE} />,
  restart: (
    <>
      <path d="M2.5 8a5.5 5.5 0 1 0 2-4.24" {...LINE} />
      <path d="M4.5 0.9l-0.2 3 3 0.2" {...LINE} />
      <circle cx="8" cy="8" r="1.5" fill="currentColor" />
    </>
  ),
  copy: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" {...LINE} />
      <path d="M10.5 3.5V3a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5" {...LINE} />
    </>
  ),
  stop: <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="currentColor" />,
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
  undo: <path d="M5.5 3 2.5 6l3 3M2.5 6h6a4 4 0 0 1 0 8H6" {...LINE} />,
  wide: <path d="M8 2.5v11M5 5 2 8l3 3M11 5l3 3-3 3" {...LINE} />,
  density: <path d="M2.5 2.5h11M2.5 13.5h11M5.5 5l2.5 2.5 2.5-2.5M5.5 11l2.5-2.5 2.5 2.5" {...LINE} />,
  history: (
    <>
      <circle cx="8.5" cy="8" r="4.5" {...LINE} />
      <path d="M8.5 5.5V8l1.5 1M1.5 6.5l1.5 2 2-1.5" {...LINE} />
    </>
  ),
  follow: <path d="M4.5 3.5v9l6.5-4.5z M13 3.5v9" {...LINE} />,
  wrap: <path d="M2.5 4h11M2.5 8h9a2 2 0 0 1 0 4H8M9.5 10 8 12l1.5 2M2.5 12H5" {...LINE} />,
  clock: (
    <>
      <circle cx="8" cy="8" r="6" {...LINE} />
      <path d="M8 4.5V8l2.5 1.5" {...LINE} />
    </>
  ),
  regex: (
    <>
      <circle cx="4" cy="12" r="1.25" fill="currentColor" />
      <path d="M10 2.5v7M7 4.2l6 3.6M13 4.2 7 7.8" {...LINE} />
    </>
  ),
  unsplit: (
    <>
      <rect x="1.5" y="2.5" width="13" height="11" rx="2" {...LINE} />
      <path d="M8 2.5v11M5.5 6.5 3.5 8l2 1.5M10.5 6.5 12.5 8l-2 1.5" {...LINE} />
    </>
  ),
  lock: (
    <>
      <rect x="3" y="7" width="10" height="7" rx="1.5" {...LINE} />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" {...LINE} />
    </>
  ),
  settings: (
    <>
      <path d="M2.5 4h6M11.5 4h2M2.5 8h2M7.5 8h6M2.5 12h8M13.5 12" {...LINE} />
      <circle cx="10" cy="4" r="1.5" {...LINE} />
      <circle cx="6" cy="8" r="1.5" {...LINE} />
      <circle cx="12" cy="12" r="1.5" {...LINE} />
    </>
  ),
  "new-window": (
    <>
      <rect x="1.5" y="2.5" width="13" height="11" rx="2" {...LINE} />
      <path d="M8 5.5v5M5.5 8h5" {...LINE} />
    </>
  ),
  pin: (
    <>
      <path d="M10 2 14 6l-1.8.8-2.5 2.5.3 2.8-1 1-3-3L2.5 13.5" {...LINE} />
      <path d="M5.2 5.4 6.4 4.2 11.8 9.6" {...LINE} />
    </>
  ),
  "no-desktop": (
    <>
      <rect x="1.5" y="2.5" width="13" height="8.5" rx="1.5" {...LINE} />
      <path d="M5.5 14h5M8 11v3M2 2l12 12" {...LINE} />
    </>
  ),
  "load-older": <path d="M3 3h10M8 13V6M4.5 9 8 5.5 11.5 9" {...LINE} />,
  cordon: (
    <>
      <rect x="2.5" y="4.5" width="11" height="7" rx="1.5" {...LINE} />
      <path d="M2 14 14 2" {...LINE} />
    </>
  ),
  uncordon: (
    <>
      <rect x="2.5" y="6.5" width="11" height="7" rx="1.5" {...LINE} />
      <path d="M5 4.5 8 2l3 2.5" {...LINE} />
    </>
  ),
  drain: (
    <>
      <rect x="1.5" y="3.5" width="8" height="9" rx="1.5" {...LINE} />
      <path d="M8.5 8h6M12 5.5 14.5 8 12 10.5" {...LINE} />
    </>
  ),
  switch: <path d="M2.5 5.5h10M10 3l2.5 2.5L10 8M13.5 10.5h-10M6 8l-2.5 2.5L6 13" {...LINE} />,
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
