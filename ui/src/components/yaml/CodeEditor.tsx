/**
 * Editor seam of the manifest editor (CS-13, slice 13-5). Frozen props:
 * openspec/changes/cs-13-monaco-schema/design.md §4. STUB — the body lands in
 * 13-5: lazy `MonacoYamlEditor` when `Worker` exists, else the `<textarea>`
 * fallback (`data-testid="manifest-text"`, note "Basic editor").
 */
import type { ReactElement } from "react";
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

export function CodeEditor(props: CodeEditorProps): ReactElement {
  return <div data-testid="code-editor-stub" aria-label={props.ariaLabel} />;
}
