/**
 * CS-47 47-2 — rendered conditions (design.md §3): Condition · State chip · Reason · Since, the message
 * wraps under the row. Never `Type=True`. Cluster text goes through `displayText`.
 */
import type { ReactElement } from "react";
import { conditionRowsOf, type ConditionRow } from "../../../lib/inspect/workload/conditions";
import { displayText } from "../../../lib/inspect/inspect";
import { EMPTY_GLYPH } from "../../../lib/table/emptyGlyph";
import { ageText } from "../../../lib/inspect/events";
import HealthChip from "./HealthChip";

/** "3d ago" for a parseable instant (the instant goes in the cell title); raw text otherwise. */
function sinceText(since: string | null): string {
  if (since === null) return EMPTY_GLYPH;
  const ms = Date.parse(since);
  if (Number.isNaN(ms)) return displayText(since);
  return `${ageText(Math.max(0, Math.floor((Date.now() - ms) / 1000)))} ago`;
}

export default function ConditionsTable({ doc }: { doc: Record<string, unknown> }): ReactElement | null {
  const rows = conditionRowsOf(doc);
  if (rows.length === 0) return null;
  return (
    <div data-testid="workload-conditions" className="border-b border-border px-3 py-2 text-xs">
      <h3 className="mb-1 font-semibold">Conditions</h3>
      <table className="w-full table-fixed border-collapse text-left">
        <thead className="text-muted">
          <tr>
            <th className="w-1/4 py-0.5 pr-2 font-normal">Condition</th>
            <th className="w-1/6 py-0.5 pr-2 font-normal">State</th>
            <th className="py-0.5 pr-2 font-normal">Reason</th>
            <th className="w-1/4 py-0.5 font-normal">Since</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <ConditionLine key={r.type} row={r} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ConditionLine({ row }: { row: ConditionRow }): ReactElement {
  return (
    <>
      <tr>
        <td className="py-0.5 pr-2 [overflow-wrap:anywhere]">{displayText(row.type)}</td>
        <td className="py-0.5 pr-2">
          <HealthChip tone={row.tone} label={row.state} />
        </td>
        <td className="mono py-0.5 pr-2 [overflow-wrap:anywhere]">{row.reason === null ? EMPTY_GLYPH : displayText(row.reason)}</td>
        <td
          className="mono py-0.5 [overflow-wrap:anywhere]"
          title={row.since !== null && !Number.isNaN(Date.parse(row.since)) ? displayText(row.since) : undefined}
        >
          {sinceText(row.since)}
        </td>
      </tr>
      {row.message !== null && (
        <tr>
          <td colSpan={4} className="pb-1 text-muted [overflow-wrap:anywhere]">
            {displayText(row.message)}
          </td>
        </tr>
      )}
    </>
  );
}
