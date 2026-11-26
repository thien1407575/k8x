/**
 * CS-47 — shared health chip (design.md §2): icon + text + colour, never colour alone (P1).
 * Used by the inspector badge / banner / tables and (47-3) the list Health column.
 * `neutral` (list tone) and `muted` (badge tone) both map to the neutral view.
 */
import type { ReactElement } from "react";
import Icon from "../../icons/Icon";
import type { BadgeTone } from "../../../lib/inspect/inspectorModel";
import type { Tone } from "../../../lib/table/statusTone";

export type ChipTone = BadgeTone | Tone;

const VIEW: Record<BadgeTone, { cls: string; icon: "check" | "warning" | "error" | "info" | "status-dot" }> = {
  ok: { cls: "text-ok", icon: "check" },
  warn: { cls: "text-warn", icon: "warning" },
  err: { cls: "text-err", icon: "error" },
  info: { cls: "text-info", icon: "info" },
  muted: { cls: "text-muted", icon: "status-dot" },
};

export type HealthChipProps = {
  tone: ChipTone;
  /** Visible text (already safe: fixed label or `displayText` output). */
  label: string;
  title?: string;
  "data-testid"?: string;
  className?: string;
};

export default function HealthChip({ tone, label, title, className, ...rest }: HealthChipProps): ReactElement {
  const t: BadgeTone = tone === "neutral" ? "muted" : tone;
  const view = VIEW[t];
  return (
    <span
      data-testid={rest["data-testid"]}
      data-tone={t}
      title={title}
      className={`inline-flex items-center gap-1.5 font-medium ${view.cls} ${className ?? ""}`.trim()}
    >
      <Icon name={view.icon} className="shrink-0" />
      <span>{label}</span>
    </span>
  );
}
