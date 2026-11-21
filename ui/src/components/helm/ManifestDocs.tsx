/**
 * CS-33 slice 33-3a — masked Helm manifest as a collapsible document list
 * (ui-ux.md §3/§4/§7). Documents are collapsed by default; past 20 documents
 * only ONE body is open at a time. Every string is text only; the UI never
 * unmasks Secret documents.
 */
import { useMemo, useState, type ReactElement } from "react";
import type { MaskedManifest } from "../../lib/bindings";
import { splitManifestDocs } from "../../lib/helm/mask";
import type { Slot } from "../../lib/helm/useReleaseDetail";
import Icon from "../icons/Icon";
import { ErrorBox, LoadingBlock, UnavailableBox } from "./ReleasesTable";

/** Past this many documents only one body may be open. */
const MANY_DOCS = 20;

export type ManifestDocsProps = {
  slot: Slot<MaskedManifest>;
  onRetry: () => void;
  /** Wired in 33-3c; the button is hidden when absent. */
  onOpenInEditor?: (text: string) => void;
};

function Docs({ manifest, onOpenInEditor }: { manifest: MaskedManifest; onOpenInEditor?: (text: string) => void }): ReactElement {
  const docs = useMemo(() => splitManifestDocs(manifest.text), [manifest.text]);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());

  if (docs.length === 0) {
    return (
      <p data-testid="helm-empty" className="p-3 text-sm text-muted">
        This release has no manifest documents.
      </p>
    );
  }

  const toggle = (index: number): void =>
    setOpen((prev) => {
      if (prev.has(index)) {
        const next = new Set(prev);
        next.delete(index);
        return next;
      }
      return docs.length > MANY_DOCS ? new Set([index]) : new Set(prev).add(index);
    });

  return (
    <div className="space-y-1 p-2">
      <div className="flex items-center justify-between text-xs text-muted">
        <span data-testid="helm-manifest-summary">{`${docs.length} documents`}</span>
        {onOpenInEditor !== undefined && (
          <button
            type="button"
            data-testid="helm-manifest-open-editor"
            onClick={() => onOpenInEditor(manifest.text)}
            className="rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg"
          >
            Open in editor
          </button>
        )}
      </div>
      <ul className="space-y-1">
        {docs.map((d) => {
          const expanded = open.has(d.index);
          const label = `${d.kind}/${d.name}`;
          return (
            <li key={d.index} className="rounded border border-border">
              <div className="flex items-center gap-2 px-2 py-1 text-sm">
                <button
                  type="button"
                  data-testid={`helm-manifest-doc-${d.index}`}
                  aria-expanded={expanded}
                  title={label}
                  onClick={() => toggle(d.index)}
                  className="flex-1 truncate text-left text-fg"
                >
                  <Icon name="chevron-right" className={`mr-1 inline transition-transform ${expanded ? "rotate-90" : ""}`} />
                  {`${d.index} `}
                  {label}
                </button>
                {d.masked && (
                  <span data-testid={`helm-manifest-masked-${d.index}`} className="text-xs text-warn">
                    values masked
                  </span>
                )}
                {d.withheld && (
                  <span data-testid={`helm-manifest-withheld-${d.index}`} className="text-xs text-warn">
                    withheld
                  </span>
                )}
              </div>
              {expanded && (
                <pre
                  data-testid={`helm-manifest-body-${d.index}`}
                  className="overflow-auto border-t border-border bg-bg2 p-2 text-xs text-fg"
                >
                  {d.text}
                </pre>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function ManifestDocs({ slot, onRetry, onOpenInEditor }: ManifestDocsProps): ReactElement | null {
  switch (slot.state) {
    case "idle":
      return null;
    case "loading":
      return <LoadingBlock />;
    case "unavailable":
      return <UnavailableBox reason={slot.reason} hint={slot.hint} onRetry={onRetry} />;
    case "error":
      return <ErrorBox message={slot.message} onRetry={onRetry} />;
    case "available":
      return <Docs manifest={slot.data} onOpenInEditor={onOpenInEditor} />;
  }
}
