/**
 * Shared icon action button (DECISIONS #57; design.md section 3 of
 * openspec/changes/cs-38-icon-actions). Icon-only by default (accessible name
 * = `label`), or icon + text for confirmation launchers. The `safe` prop keeps
 * the safe-cluster gate byte for byte (#55): aria-disabled, focusable, click
 * nudges. The signature and the class-token constants are frozen.
 */
import { forwardRef, type ButtonHTMLAttributes, type ReactElement } from "react";
import { Icon, type IconName } from "./Icon";

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "children" | "aria-label" | "className"> {
  icon: IconName;
  /** Required accessible name; becomes `aria-label` (and the default `title`). Never empty. */
  label: string;
  /** Display chord, e.g. "Ctrl+Shift+N": default title becomes `${label} (${shortcut})`. */
  shortcut?: string;
  /** Visible text for the icon + text variant; `label` must start with it. */
  text?: string;
  /** Safe-cluster gate (DECISIONS #55): aria-disabled + aria-describedby, click calls `nudge()`. */
  safe?: { reasonId: string; nudge: () => void };
  /** cs-ui-q3 (q3-3): `ghost` = no box at rest (secondary / row actions). Default `boxed` = today's look. */
  variant?: "boxed" | "ghost";
  /** Layout tokens only (margin, order). Never colour or size. */
  className?: string;
}

export const ICON_BUTTON_BASE =
  "inline-flex shrink-0 items-center justify-center gap-1 rounded border border-border bg-panel text-muted outline-none hover:border-border2 hover:text-fg focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";
/** cs-ui-q3 q3-3: ghost token set, no border and no panel fill at rest; the panel shows on hover. */
export const ICON_BUTTON_GHOST =
  "inline-flex shrink-0 items-center justify-center gap-1 rounded text-muted outline-none hover:bg-panel hover:text-fg focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";
export const ICON_BUTTON_ICON_ONLY = "h-6 w-6 min-h-hit min-w-hit text-sm";
export const ICON_BUTTON_WITH_TEXT = "h-6 min-h-hit px-2 text-xs";
/** Must equal `SAFE_DISABLED_CLASS` (mutation/ResourceActions.tsx); a test pins the parity. */
export const ICON_BUTTON_SAFE = "cursor-not-allowed border-dashed opacity-60";

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  props,
  ref,
): ReactElement {
  const { icon, label, shortcut, text, safe, variant, className, title, onClick, ...rest } = props;
  const classes = [
    variant === "ghost" ? ICON_BUTTON_GHOST : ICON_BUTTON_BASE,
    text !== undefined ? ICON_BUTTON_WITH_TEXT : ICON_BUTTON_ICON_ONLY,
    safe !== undefined ? ICON_BUTTON_SAFE : "",
    className ?? "",
  ]
    .filter((c) => c !== "")
    .join(" ");
  const safeAttrs = safe === undefined ? {} : { "aria-disabled": true, "aria-describedby": safe.reasonId };
  return (
    <button
      {...rest}
      {...safeAttrs}
      ref={ref}
      type="button"
      aria-label={label}
      title={title ?? (shortcut !== undefined ? `${label} (${shortcut})` : label)}
      className={classes}
      onClick={safe !== undefined ? () => safe.nudge() : onClick}
    >
      <Icon name={icon} />
      {text !== undefined ? <span>{text}</span> : null}
    </button>
  );
});

export default IconButton;
