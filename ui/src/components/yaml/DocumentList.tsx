/**
 * CS-33 slice 33-3c - per-document dry-run list (ui-ux.md section 4). Text
 * only; at most MAX_DOCS_SHOWN rows. Chips are icon + text, tone via tokens.
 */
import type { ReactElement } from "react";
import { Icon } from "../icons/Icon";
import type { DocDryRunItem } from "../../lib/bindings";
import { MAX_DOCS_SHOWN, chipOf, docLabel, type ChipTone } from "../../lib/multidoc/docs";

export const TONE_CLASS: Record<ChipTone, string> = {
  ok: "text-ok",
  warn: "text-warn",
  bad: "text-err",
  muted: "text-muted",
};

export default function DocumentList({ documents }: { documents: DocDryRunItem[] }): ReactElement {
  const shown = documents.slice(0, MAX_DOCS_SHOWN);
  const more = documents.length - shown.length;
  return (
    <>
      <ul data-testid="doc-list" className="m-0 list-none p-0 text-xs">
        {shown.map((d) => {
          const chip = chipOf(d.outcome);
          return (
            <li key={d.index} data-testid={`doc-row-${d.index}`} className="flex items-center justify-between gap-2 border-b border-border px-2 py-1">
              <span className="mono min-w-0 truncate">{docLabel(d)}</span>
              <span data-testid={`doc-chip-${d.index}`} data-tone={chip.tone} className={`shrink-0 ${TONE_CLASS[chip.tone]}`}>
                <Icon name={chip.icon} className="inline" /> {chip.text}
              </span>
            </li>
          );
        })}
      </ul>
      {more > 0 && (
        <p data-testid="doc-list-more" className="px-2 py-1 text-xs text-muted">
          {`${more} more ${more === 1 ? "document" : "documents"} not shown`}
        </p>
      )}
    </>
  );
}
