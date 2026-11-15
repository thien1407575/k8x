/**
 * CS-09-2 (Zone C): one informational/warning note of the YAML editor —
 * `manifest-readonly`, `manifest-no-changes`, `manifest-too-large`, the
 * forced notice (ui-ux §3/§4). Text only; the icon never carries meaning
 * alone (§6). Implementer component — ids/copy per approved ui-ux.md.
 */
import type { ReactNode } from "react";
import Icon, { type IconName } from "../icons/Icon";

export type ManifestNoteProps = {
  testId: string;
  icon: IconName;
  /** Token classes for the tone (e.g. `text-warn`); defaults to muted info. */
  className?: string;
  children: ReactNode;
};

export function ManifestNote({ testId, icon, className, children }: ManifestNoteProps) {
  return (
    <p
      data-testid={testId}
      id={testId}
      className={`flex items-start gap-1 break-words text-xs ${className ?? "text-muted"}`}
    >
      <Icon name={icon} className="shrink-0" />
      <span>{children}</span>
    </p>
  );
}
