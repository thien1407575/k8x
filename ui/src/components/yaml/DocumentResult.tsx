/**
 * CS-33 slice 33-3c - apply result. Partial failure states plainly that there
 * is no rollback (no cross-document transaction). Static reason copy only.
 */
import type { ReactElement } from "react";
import { Icon } from "../icons/Icon";
import type { BatchApply } from "../../lib/bindings";
import { MAX_DOCS_SHOWN, chipOf, docLabel } from "../../lib/multidoc/docs";
import { TONE_CLASS } from "./DocumentList";

export default function DocumentResult({ result }: { result: BatchApply }): ReactElement {
  const shown = result.documents.slice(0, MAX_DOCS_SHOWN);
  const more = result.documents.length - shown.length;
  const summary = result.failed === 0 ? `${result.applied} applied` : `${result.applied} applied, ${result.failed} failed`;
  return (
    <div data-testid="doc-result" role="status" className="text-xs">
      <p data-testid="doc-result-summary" className="px-2 py-1 font-medium">
        {summary}
      </p>
      {result.applied > 0 && result.failed > 0 && (
        <p data-testid="doc-result-partial" className="px-2 py-1 text-warn">
          No rollback: applied documents stay applied.
        </p>
      )}
      <ul className="m-0 list-none p-0">
        {shown.map((d) => {
          const chip = chipOf(d.outcome);
          return (
            <li key={d.index} data-testid={`doc-result-row-${d.index}`} className="flex items-center justify-between gap-2 border-b border-border px-2 py-1">
              <span className="mono min-w-0 truncate">{docLabel(d)}</span>
              <span data-testid={`doc-result-chip-${d.index}`} data-tone={chip.tone} className={`shrink-0 ${TONE_CLASS[chip.tone]}`}>
                <Icon name={chip.icon} className="inline" /> {chip.text}
              </span>
            </li>
          );
        })}
      </ul>
      {more > 0 && (
        <p className="px-2 py-1 text-muted">{`${more} more ${more === 1 ? "document" : "documents"} not shown`}</p>
      )}
    </div>
  );
}
