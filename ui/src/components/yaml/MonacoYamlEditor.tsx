/**
 * Monaco + monaco-yaml surface (CS-13, slice 13-5). STUB — loaded only through
 * `import()` from `CodeEditor`; the real body (monaco-yaml with
 * `enableSchemaRequest: false`, minimap off, one `schemas[]` entry whose
 * `fileMatch` is this editor's model URI) lands in 13-5.
 */
import type { ReactElement } from "react";
import type { CodeEditorProps } from "./CodeEditor";

export function MonacoYamlEditor(props: CodeEditorProps): ReactElement {
  return <div data-testid="monaco-yaml-stub" aria-label={props.ariaLabel} />;
}

export default MonacoYamlEditor;
