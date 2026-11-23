/**
 * Editor seam of the manifest editor (CS-13, slice 13-5, Zone B).
 * openspec/changes/cs-13-monaco-schema/design.md §4 (props frozen + the two
 * optional fee7656 amendment props), ui-ux.md §1/§6, U3.
 *
 * - No `Worker` (jsdom, mock mode, hostile WebView): the plain `<textarea>`
 *   fallback — same contract as the CS-09 editor — plus the "Basic editor"
 *   note. Monaco is never imported on this path.
 * - `Worker` present: `./MonacoYamlEditor` is loaded on demand through
 *   `import()` (own lazy chunk, core stays <= 400 KB gz). While the chunk
 *   loads, a content-shaped skeleton is shown — never a textarea flash
 *   (design §7). If the chunk fails to load, fall back to the same editable
 *   textarea + note (ui-ux §6).
 * - `describedBy` is forwarded as `aria-describedby` on both surfaces;
 *   `onProblemCount` is Monaco-only — the textarea never calls it.
 */
import { useEffect, useState } from "react";
import type { ComponentType, ReactElement } from "react";
import type { SchemaEntry } from "../../lib/schema/schemaEntry";

export type CodeEditorProps = {
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
  ariaLabel: string;
  /** `null` ⇒ the editor runs schema-less. */
  schema: SchemaEntry | null;
  /** Unique per mounted editor; the model URI is `modelUri(editorId)`. */
  editorId: number;
  /** Amendment fee7656: forwarded as `aria-describedby` (textarea and Monaco). */
  describedBy?: string;
  /** Amendment fee7656: Monaco marker count for U1; the textarea never calls it. */
  onProblemCount?: (n: number) => void;
};

/** Skeleton bar widths (%), content-shaped like the textarea (CS-09 §4.1). */
const SKELETON_WIDTHS = [92, 78, 85, 60, 88, 45, 70];

/**
 * The plain-textarea fallback (ui-ux §6), shared with `MonacoYamlEditor` for
 * runtime init failures. Fully editable (readOnly still honoured); never
 * calls `onProblemCount` (fee7656: Monaco-only).
 */
export function BasicEditorFallback(props: CodeEditorProps): ReactElement {
  return (
    <div className="flex min-h-64 flex-1 flex-col gap-1">
      <textarea
        data-testid="manifest-text"
        ref={(node) => {
          // jsdom does not reflect the spellcheck IDL property; enforce the
          // property as well as the attribute so spellcheck is off everywhere.
          if (node !== null) node.spellcheck = false;
        }}
        aria-label={props.ariaLabel}
        aria-readonly={props.readOnly || undefined}
        aria-describedby={props.describedBy}
        readOnly={props.readOnly}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        className="mono min-h-64 flex-1 resize-none rounded border border-border bg-panel2 p-3 text-xs text-fg"
      />
      <p data-testid="code-editor-fallback-note" className="text-xs text-muted">
        Basic editor
      </p>
    </div>
  );
}

export function CodeEditor(props: CodeEditorProps): ReactElement {
  const hasWorker = typeof Worker !== "undefined";
  const [MonacoSurface, setMonacoSurface] = useState<ComponentType<CodeEditorProps> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!hasWorker) return;
    let cancelled = false;
    import("./MonacoYamlEditor")
      .then((mod) => {
        if (!cancelled) setMonacoSurface(() => mod.MonacoYamlEditor);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [hasWorker]);

  if (MonacoSurface !== null) return <MonacoSurface {...props} />;

  if (hasWorker && !loadFailed) {
    return (
      <div data-testid="code-editor-loading" aria-hidden="true" className="flex flex-col gap-2 p-1">
        {SKELETON_WIDTHS.map((w, i) => (
          <div key={i} className="h-3.5 animate-pulse rounded bg-panel2" style={{ width: `${w}%` }} />
        ))}
      </div>
    );
  }

  // Fallback: no Worker, or the Monaco chunk failed to load. Fully editable
  // (readOnly still honoured) — the schema is advisory, never a blocker.
  return <BasicEditorFallback {...props} />;
}
