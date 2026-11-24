/**
 * CS-33 slice 33-3a — release revision history (ui-ux.md §3/§4). Newest first;
 * "Rollback to N…" for every revision except the current one. Descriptions are
 * hostile text from helm: rendered as text only.
 */
import type { ReactElement } from "react";
import type { RevisionRow } from "../../lib/bindings";
import { HISTORY_CAP, statusTone } from "../../lib/helm/helm";
import type { Slot } from "../../lib/helm/useReleaseDetail";
import { SAFE_DISABLED_CLASS } from "../mutation/ResourceActions";
import { ErrorBox, LoadingBlock, UnavailableBox } from "./ReleasesTable";

export type HistoryTableProps = {
  slot: Slot<RevisionRow[]>;
  /** The release's current revision. */
  current: number;
  /** "Rollback to N…" opens the dialog. */
  onRollback: (revision: number) => void;
  onRetry: () => void;
  /**
   * CS-37 (37-3b): present ⇒ safe cluster: Rollback stays visible but
   * `aria-disabled`, described by the inspector's reason line (`reasonId`);
   * a click only calls `onBlocked` (live-region announce).
   */
  safe?: { reasonId: string; onBlocked: () => void };
};

export default function HistoryTable({ slot, current, onRollback, onRetry, safe }: HistoryTableProps): ReactElement | null {
  switch (slot.state) {
    case "idle":
      return null;
    case "loading":
      return <LoadingBlock />;
    case "unavailable":
      return <UnavailableBox reason={slot.reason} hint={slot.hint} onRetry={onRetry} />;
    case "error":
      return <ErrorBox message={slot.message} onRetry={onRetry} />;
    case "available": {
      if (slot.data.length === 0) {
        return (
          <p data-testid="helm-empty" className="p-3 text-sm text-muted">
            This release has no revision history.
          </p>
        );
      }
      const rows = [...slot.data].sort((a, b) => b.revision - a.revision);
      return (
        <div className="p-2">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-faint">
                <th className="px-2 py-1 font-medium">Rev</th>
                <th className="px-2 py-1 font-medium">Status</th>
                <th className="px-2 py-1 font-medium">Chart</th>
                <th className="px-2 py-1 font-medium">Updated</th>
                <th className="px-2 py-1 font-medium">Description</th>
                <th className="px-2 py-1" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.revision} data-testid={`helm-history-row-${r.revision}`}>
                  <td className="px-2 py-1 text-fg">{r.revision}</td>
                  <td className="px-2 py-1" data-tone={statusTone(r.status)}>
                    {r.status}
                  </td>
                  <td className="px-2 py-1 text-muted">{r.chart}</td>
                  <td className="px-2 py-1 text-faint">{r.updated}</td>
                  <td className="max-w-64 truncate px-2 py-1 text-muted" title={r.description}>
                    {r.description}
                  </td>
                  <td className="px-2 py-1">
                    {r.revision !== current && (
                      <button
                        type="button"
                        data-testid={`helm-rollback-${r.revision}`}
                        aria-disabled={safe !== undefined ? true : undefined}
                        aria-describedby={safe?.reasonId}
                        onClick={() => (safe !== undefined ? safe.onBlocked() : onRollback(r.revision))}
                        className={`rounded border border-border bg-panel px-2 py-0.5 text-muted ${
                          safe !== undefined ? SAFE_DISABLED_CLASS : "hover:text-fg"
                        }`}
                      >
                        {`Rollback to ${r.revision}…`}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {slot.data.length >= HISTORY_CAP && (
            <p data-testid="helm-history-more" className="p-2 text-xs text-muted">
              {`Showing the newest ${HISTORY_CAP} revisions; older ones exist.`}
            </p>
          )}
        </div>
      );
    }
  }
}
