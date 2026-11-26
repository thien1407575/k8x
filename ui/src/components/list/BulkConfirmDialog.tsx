/**
 * CS-35 S8 (35-8): modal confirm for a bulk action (ui-ux section 7.3). Tests: BulkBar.test.tsx.
 * - `role="dialog"` `aria-modal="true"`; title names verb, count and kind ("Delete 5 pods?");
 * - lists at most 5 names, then "and N more" which expands in place; text only;
 * - `phrase` non-null (bulk delete over the threshold / production): the user types it
 *   (the decimal count) and Confirm stays `aria-disabled` until it matches;
 * - focus lands on Cancel; Enter never confirms by default; Esc cancels.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import type { BulkItem, BulkKind } from "../../lib/mutation/bulk";

const VERB: Record<BulkKind, string> = { delete: "Delete", restart: "Restart", cordon: "Cordon" };
const SHOWN_NAMES = 5;

export type BulkConfirmDialogProps = {
  kind: BulkKind;
  items: readonly BulkItem[];
  phrase: string | null;
  onCancel: () => void;
  onConfirm: () => void;
};

export function bulkLabel(item: BulkItem): string {
  const t = item.target;
  return t.namespace ? `${t.namespace}/${t.name}` : t.name;
}

function kindNoun(items: readonly BulkItem[]): string {
  const resources = new Set(items.map((i) => i.target.resource));
  if (resources.size !== 1) return "objects";
  const only = [...resources][0];
  return items.length === 1 && only.endsWith("s") ? only.slice(0, -1) : only;
}

export default function BulkConfirmDialog({ kind, items, phrase, onCancel, onConfirm }: BulkConfirmDialogProps): ReactElement {
  const [typed, setTyped] = useState("");
  const [expanded, setExpanded] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  const namespaces = [...new Set(items.flatMap((i) => (i.target.namespace ? [i.target.namespace] : [])))];
  const shown = expanded ? items : items.slice(0, SHOWN_NAMES);
  const hidden = items.length - shown.length;
  const ready = phrase === null || typed === phrase;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/50">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-dialog-title"
        onKeyDown={onKeyDown}
        className="w-[28rem] max-w-full rounded border border-border bg-panel p-4 text-xs text-fg"
      >
        <h2 id="bulk-dialog-title" className="text-sm font-semibold">
          {`${VERB[kind]} ${items.length} ${kindNoun(items)}?`}
        </h2>
        {namespaces.length > 0 && <p className="mt-2 text-muted">{`Namespaces: ${namespaces.join(", ")}`}</p>}
        <ul data-testid="bulk-names" className={`mono mt-2 ${expanded ? "max-h-52 overflow-auto" : ""}`}>
          {shown.map((i) => (
            <li key={i.key}>{bulkLabel(i)}</li>
          ))}
        </ul>
        {hidden > 0 && (
          <button
            type="button"
            data-testid="bulk-more"
            onClick={() => setExpanded(true)}
            className="mt-1 text-muted hover:text-accent"
          >
            {`and ${hidden} more`}
          </button>
        )}
        {phrase !== null && (
          <label className="mt-3 block">
            <span className="text-muted">{`Type ${phrase} to confirm`}</span>
            <input
              data-testid="bulk-phrase"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              className="mono mt-1 block w-full rounded border border-border bg-bg2 px-2 py-1"
            />
          </label>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            data-testid="bulk-cancel"
            onClick={onCancel}
            className="rounded border border-border px-3 py-1 hover:text-accent"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="bulk-confirm"
            aria-disabled={ready ? "false" : "true"}
            onClick={() => {
              if (ready) onConfirm();
            }}
            className={`rounded border border-border px-3 py-1 ${kind === "delete" ? "text-err" : "text-fg"} ${ready ? "" : "opacity-50"}`}
          >
            {`${VERB[kind]} ${items.length}`}
          </button>
        </div>
      </div>
    </div>
  );
}
