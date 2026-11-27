/**
 * CS-33 slice 33-3a — Helm releases table (ui-ux.md §3–§6). Presentational:
 * data comes from `useReleases`. Every string from helm is rendered as TEXT
 * only (no HTML injection) and status is never colour-only (glyph + label +
 * `data-tone`).
 *
 * Also exports the small state blocks shared by the other helm components
 * (`LoadingBlock`, `UnavailableBox`, `ErrorBox`) so the test ids and copy stay
 * identical everywhere.
 */
import { useState, type KeyboardEvent, type ReactElement } from "react";
import type { HelmUnavailableReason, ReleaseRef } from "../../lib/api";
import type { ReleaseSummary } from "../../lib/bindings";
import { RELEASES_CAP, reasonTitle, sortReleases, statusTone, type SortKey, type StatusTone } from "../../lib/helm/helm";
import type { ReleasesState } from "../../lib/helm/useReleases";
import Icon, { type IconName } from "../icons/Icon";
import IconButton from "../icons/IconButton";

const BUTTON =
  "min-h-hit rounded border border-border bg-panel px-2 py-0.5 text-muted outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50";

export function LoadingBlock(): ReactElement {
  return (
    <div data-testid="helm-loading" role="status" aria-busy="true" className="space-y-1 p-2">
      <span className="sr-only">Loading…</span>
      <div className="h-4 w-full animate-pulse rounded bg-panel2" />
      <div className="h-4 w-5/6 animate-pulse rounded bg-panel2" />
      <div className="h-4 w-2/3 animate-pulse rounded bg-panel2" />
    </div>
  );
}

/** An `unavailable{reason,hint}` result: fixed title + the backend's static hint (+ Retry). */
export function UnavailableBox({
  reason,
  hint,
  onRetry,
}: {
  reason: HelmUnavailableReason;
  hint: string;
  onRetry?: () => void;
}): ReactElement {
  return (
    <div
      data-testid="helm-unavailable"
      data-reason={reason}
      role={reason === "busy" ? "status" : "alert"}
      className="m-2 space-y-1 rounded border border-border bg-panel p-3 text-sm"
    >
      <p className="font-medium text-fg">{reasonTitle(reason)}</p>
      <p data-testid="helm-unavailable-hint" className="text-muted">
        {hint}
      </p>
      {onRetry !== undefined && (
        <button type="button" data-testid="helm-retry" onClick={onRetry} className={BUTTON}>
          Retry
        </button>
      )}
    </div>
  );
}

/** IPC boundary failure (rejected promise). */
export function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }): ReactElement {
  return (
    <div role="alert" className="m-2 space-y-1 rounded border border-err/40 bg-err/10 p-3 text-sm">
      <p className="text-err">{message}</p>
      <button type="button" data-testid="helm-retry" onClick={onRetry} className={BUTTON}>
        Retry
      </button>
    </div>
  );
}

/** Status shape = icon (never colour-only); DECISIONS #36: SVG `Icon`, no glyph icons. */
const TONE_ICON: Record<StatusTone, IconName> = { ok: "status-dot", warn: "warning", bad: "error", unknown: "info" };
const TONE_CLASS: Record<StatusTone, string> = { ok: "text-ok", warn: "text-warn", bad: "text-err", unknown: "text-muted" };

const COLUMNS: readonly { key: SortKey; label: string }[] = [
  { key: "name", label: "Name" },
  { key: "namespace", label: "Namespace" },
  { key: "chart", label: "Chart" },
  { key: "appVersion", label: "App version" },
  { key: "status", label: "Status" },
  { key: "revision", label: "Rev" },
  { key: "updated", label: "Updated" },
];

export type ReleasesTableProps = {
  result: ReleasesState;
  /** Shown in the empty copy; `null` = all. */
  namespace: string | null;
  allNamespaces: boolean;
  onAllNamespaces: (all: boolean) => void;
  selected: ReleaseRef | null;
  onSelect: (release: ReleaseSummary) => void;
  /** Also wired to Retry. */
  onRefresh: () => void;
};

const rowId = (r: { namespace: string; name: string }): string => `${r.namespace}/${r.name}`;

export default function ReleasesTable({
  result,
  namespace,
  allNamespaces,
  onAllNamespaces,
  selected,
  onSelect,
  onRefresh,
}: ReleasesTableProps): ReactElement {
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" } | null>(null);

  const toggleSort = (key: SortKey): void =>
    setSort((s) => (s !== null && s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));

  const onRowKeyDown = (e: KeyboardEvent<HTMLTableRowElement>, release: ReleaseSummary): void => {
    if (e.key === "Enter") {
      e.preventDefault();
      onSelect(release);
      return;
    }
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const rows = Array.from(
      e.currentTarget.parentElement?.querySelectorAll<HTMLTableRowElement>("tr[data-release-row]") ?? [],
    );
    rows[rows.indexOf(e.currentTarget) + step]?.focus();
  };

  const body = (): ReactElement => {
    switch (result.state) {
      case "loading":
        return <LoadingBlock />;
      case "unavailable":
        return <UnavailableBox reason={result.reason} hint={result.hint} onRetry={onRefresh} />;
      case "error":
        return <ErrorBox message={result.message} onRetry={onRefresh} />;
      case "available": {
        if (result.releases.length === 0) {
          const where = allNamespaces || namespace === null ? "all namespaces" : namespace;
          return (
            <div data-testid="helm-empty" className="flex flex-col items-center gap-1 p-4 text-center text-sm">
              <Icon name="info" className="text-muted" />
              <p className="font-medium text-fg">{`No Helm releases in ${where}`}</p>
              <p className="text-muted">Only releases stored as Secrets (Helm&apos;s default driver) are listed.</p>
              {where !== "all namespaces" && (
                <button type="button" onClick={() => onAllNamespaces(true)} className={BUTTON}>
                  Show all namespaces
                </button>
              )}
            </div>
          );
        }
        const rows = sort === null ? result.releases : sortReleases(result.releases, sort.key, sort.dir);
        const tabbable = rows.find((r) => selected !== null && rowId(r) === rowId(selected)) ?? rows[0];
        return (
          <>
            <table data-testid="helm-releases-table" role="grid" aria-label="Helm releases" className="w-full text-left text-sm">
              <thead>
                <tr role="row" className="text-xs uppercase tracking-wider text-faint">
                  {COLUMNS.map((c) => (
                    <th
                      key={c.key}
                      role="columnheader"
                      scope="col"
                      aria-sort={sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
                      className="px-2 py-1 font-medium"
                    >
                      <button type="button" data-testid={`helm-sort-${c.key}`} onClick={() => toggleSort(c.key)}>
                        {c.label}
                        {sort?.key === c.key && (
                          <Icon name={sort.dir === "asc" ? "arrow-up" : "arrow-down"} className="ml-1 inline" />
                        )}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const id = rowId(r);
                  const isSelected = selected !== null && rowId(selected) === id;
                  const tone = statusTone(r.status);
                  return (
                    <tr
                      key={id}
                      role="row"
                      data-release-row=""
                      data-testid={`helm-release-row-${id}`}
                      aria-selected={isSelected}
                      tabIndex={r === tabbable ? 0 : -1}
                      onClick={() => onSelect(r)}
                      onKeyDown={(e) => onRowKeyDown(e, r)}
                      className={`cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-accent ${
                        isSelected ? "bg-panel2" : "hover:bg-panel"
                      }`}
                    >
                      <td role="gridcell" title={r.name} className="max-w-48 truncate px-2 py-1 font-medium text-fg">
                        {r.name}
                      </td>
                      <td role="gridcell" title={r.namespace} className="px-2 py-1 text-muted">
                        {r.namespace}
                      </td>
                      <td role="gridcell" title={r.chart} className="max-w-48 truncate px-2 py-1 text-muted">
                        {r.chart}
                      </td>
                      <td role="gridcell" className="px-2 py-1 text-muted">
                        {r.appVersion}
                      </td>
                      <td role="gridcell" className="px-2 py-1">
                        <span data-testid={`helm-status-${id}`} data-tone={tone} className={TONE_CLASS[tone]}>
                          <Icon name={TONE_ICON[tone]} className="mr-1 inline" />
                          {r.status}
                        </span>
                      </td>
                      <td role="gridcell" className="px-2 py-1 text-muted">
                        {r.revision}
                      </td>
                      <td role="gridcell" title={r.updated} className="max-w-40 truncate px-2 py-1 text-faint">
                        {r.updated}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {result.releases.length >= RELEASES_CAP && (
              <p data-testid="helm-more-note" className="p-2 text-xs text-muted">
                {`Showing the first ${RELEASES_CAP} releases — more exist, narrow the namespace.`}
              </p>
            )}
          </>
        );
      }
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b border-border px-2 py-1 text-sm">
        <label className="flex items-center gap-1 text-muted">
          <input
            type="checkbox"
            data-testid="helm-all-ns"
            checked={allNamespaces}
            onChange={(e) => onAllNamespaces(e.target.checked)}
          />
          All namespaces
        </label>
        <IconButton icon="refresh" label="Refresh" data-testid="helm-refresh" onClick={onRefresh} />
      </div>
      <div className="min-h-0 flex-1 overflow-auto">{body()}</div>
    </div>
  );
}
