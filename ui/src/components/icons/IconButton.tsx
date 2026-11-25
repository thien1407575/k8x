/**
 * cs-38 [red stub] — shared icon action button (DECISIONS #57; design.md
 * section 3 of openspec/changes/cs-38-icon-actions). The signature and the
 * class-token constants are frozen; the component body is the slice 38-1
 * implementer's job (it renders nothing here, so the acceptance tests fail).
 */
import { forwardRef, type ButtonHTMLAttributes, type ReactElement } from "react";
import type { IconName } from "./Icon";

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
  /** Layout tokens only (margin, order). Never colour or size. */
  className?: string;
}

export const ICON_BUTTON_BASE =
  "inline-flex shrink-0 items-center justify-center gap-1 rounded border border-border bg-panel text-muted outline-none hover:border-border2 hover:text-fg focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";
export const ICON_BUTTON_ICON_ONLY = "h-6 w-6 text-sm";
export const ICON_BUTTON_WITH_TEXT = "h-6 px-2 text-xs";
/** Must equal `SAFE_DISABLED_CLASS` (mutation/ResourceActions.tsx); a test pins the parity. */
export const ICON_BUTTON_SAFE = "cursor-not-allowed border-dashed opacity-60";

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  props,
  ref,
): ReactElement | null {
  void props;
  void ref;
  return null; // slice 38-1
});

export default IconButton;
