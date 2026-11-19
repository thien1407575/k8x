/**
 * Monaco + monaco-yaml surface (CS-13, slice 13-5, Zone B).
 * openspec/changes/cs-13-monaco-schema/design.md §4, ui-ux.md §1-§3/§5.
 * Loaded ONLY through `import()` from `CodeEditor` (own lazy chunk); this
 * module is never part of the core bundle and never imported in jsdom.
 *
 * Security (design T4/T7): monaco-yaml runs with `enableSchemaRequest:false`
 * (no remote schema fetch — schemas arrive only as bounded, allowlisted
 * `SchemaEntry`s from the Rust converter + `toSchemaEntry`), and each open
 * editor contributes exactly ONE `schemas[]` entry whose `fileMatch` is its
 * own opaque model URI. monaco-yaml allows only one configured instance, so
 * a module-level service is shared by all mounted editors and `update()`d
 * as editors open/close; the marker count reported through `onProblemCount`
 * is filtered to this editor's model only.
 */
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
// Core editor API only (no basic-languages bundle): monaco-editor's exports
// map "./*" -> "./esm/vs/*.js", so the esm/vs prefix is not part of the
// public specifier. monaco-yaml registers the yaml language itself.
import * as monaco from "monaco-editor/editor/editor.api";
import { configureMonacoYaml } from "monaco-yaml";
import type { JSONSchema, MonacoYaml, MonacoYamlOptions } from "monaco-yaml";
import { setupMonacoEnvironment } from "../../lib/schema/monacoEnv";
import { modelUri } from "../../lib/schema/schemaEntry";
import type { SchemaEntry } from "../../lib/schema/schemaEntry";
import { BasicEditorFallback } from "./CodeEditor";
import type { CodeEditorProps } from "./CodeEditor";

const THEME_NAME = "k8x";

/** The single monaco-yaml service (only one configured instance is allowed).
 * `dispose` is intersected explicitly: monaco-types re-exports IDisposable
 * through a specifier monaco-editor's exports map does not resolve, so the
 * published MonacoYaml type loses it under moduleResolution "bundler". */
let yamlService: (MonacoYaml & monaco.IDisposable) | null = null;
/** Mounted editors and their current schema entry (one per open editor). */
const openEditors = new Set<number>();
const openSchemas = new Map<number, SchemaEntry>();

function yamlOptions(): MonacoYamlOptions {
  return {
    // T4: never fetch a schema from the network; entries below are the only
    // schema source, and `toSchemaEntry` already rejected remote refs.
    enableSchemaRequest: false,
    validate: true,
    completion: true,
    hover: true,
    format: { enable: false },
    schemas: [...openSchemas.values()].map((entry) => ({
      uri: entry.uri,
      fileMatch: entry.fileMatch,
      // Validated upstream (Rust allowlist + toSchemaEntry): a self-contained
      // local draft-07 object; monaco-yaml's JSONSchema type is structural.
      schema: entry.schema as unknown as JSONSchema,
    })),
  };
}

function syncSchemaRegistry(): void {
  if (yamlService === null) {
    yamlService = configureMonacoYaml(monaco, yamlOptions()) as MonacoYaml & monaco.IDisposable;
  } else {
    // Advisory only: a worker revalidation failure must never break editing.
    void yamlService.update(yamlOptions()).catch(() => undefined);
  }
}

/** Editor theme from k8x design tokens only (C1) — no hard-coded colors. */
function applyTheme(): void {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string): string => css.getPropertyValue(name).trim();
  const colors: Record<string, string> = {};
  const put = (key: string, value: string): void => {
    if (value !== "") colors[key] = value;
  };
  put("editor.background", token("--color-panel2"));
  put("editor.foreground", token("--color-fg"));
  put("editorLineNumber.foreground", token("--color-faint"));
  put("editorCursor.foreground", token("--color-accent"));
  put("editor.selectionBackground", token("--color-border2"));
  put("editorError.foreground", token("--color-err"));
  put("editorWarning.foreground", token("--color-warn"));
  put("editorWidget.background", token("--color-panel"));
  put("editorWidget.border", token("--color-border"));
  const light = document.documentElement.dataset.theme === "k8x-light";
  monaco.editor.defineTheme(THEME_NAME, {
    base: light ? "vs" : "vs-dark",
    inherit: true,
    rules: [],
    colors,
  });
  monaco.editor.setTheme(THEME_NAME);
}

/** Forward `describedBy` to Monaco's own input textarea (fee7656). */
function applyDescribedBy(container: HTMLElement, describedBy: string | undefined): void {
  for (const ta of container.querySelectorAll("textarea")) {
    if (describedBy === undefined) ta.removeAttribute("aria-describedby");
    else ta.setAttribute("aria-describedby", describedBy);
  }
}

export function MonacoYamlEditor(props: CodeEditorProps): ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const modelRef = useRef<monaco.editor.ITextModel | null>(null);
  const suppressChange = useRef(false);
  const [initFailed, setInitFailed] = useState(false);
  const propsRef = useRef(props);
  propsRef.current = props;
  const { editorId } = props;

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    let cancelled = false;
    const disposables: monaco.IDisposable[] = [];
    const disposeAll = (): void => {
      for (const d of disposables) d.dispose();
      disposables.length = 0;
      editorRef.current?.dispose();
      editorRef.current = null;
      modelRef.current?.dispose();
      modelRef.current = null;
      openEditors.delete(editorId);
      openSchemas.delete(editorId);
      if (yamlService !== null) {
        if (openEditors.size === 0) {
          yamlService.dispose();
          yamlService = null;
        } else {
          syncSchemaRegistry();
        }
      }
    };
    void (async () => {
      try {
        // Lazy worker wiring (monacoEnv): jsdom never reaches this module.
        await setupMonacoEnvironment();
        if (cancelled) return;
        const p = propsRef.current;
        const uri = monaco.Uri.parse(modelUri(editorId));
        const model = monaco.editor.createModel(p.value, "yaml", uri);
        modelRef.current = model;
        openEditors.add(editorId);
        if (p.schema !== null) openSchemas.set(editorId, p.schema);
        syncSchemaRegistry();
        applyTheme();
        const editor = monaco.editor.create(container, {
          model,
          theme: THEME_NAME,
          readOnly: p.readOnly,
          ariaLabel: p.ariaLabel,
          minimap: { enabled: false }, // U2
          wordWrap: "off",
          folding: true,
          matchBrackets: "always",
          automaticLayout: true,
          scrollBeyondLastLine: false,
          accessibilitySupport: "on",
          // Read-only objects (Secrets, locked): no cursor blink (ui-ux §1).
          cursorBlinking: p.readOnly ? "solid" : "blink",
          // Font = the .mono token stack, read from the container (C1).
          fontFamily: getComputedStyle(container).fontFamily,
        });
        editorRef.current = editor;
        applyDescribedBy(container, p.describedBy);
        disposables.push(
          model.onDidChangeContent(() => {
            if (suppressChange.current) return;
            propsRef.current.onChange(model.getValue());
          }),
          // Marker count for U1 — this editor's model only (T7).
          monaco.editor.onDidChangeMarkers((uris) => {
            if (!uris.some((u) => u.toString() === uri.toString())) return;
            const n = monaco.editor.getModelMarkers({ resource: uri }).length;
            propsRef.current.onProblemCount?.(n);
          }),
        );
        propsRef.current.onProblemCount?.(monaco.editor.getModelMarkers({ resource: uri }).length);
        // Follow light/dark token switches while the editor is open.
        const observer = new MutationObserver(() => applyTheme());
        observer.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["data-theme"],
        });
        disposables.push({ dispose: () => observer.disconnect() });
      } catch {
        // Monaco failed at runtime (e.g. worker blocked): same editable
        // textarea + "Basic editor" note as a chunk load failure (ui-ux §6).
        disposeAll();
        if (!cancelled) setInitFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      disposeAll();
    };
  }, [editorId]);

  // Controlled value: external changes (manifest load) update the model
  // without echoing onChange; user edits flow through onDidChangeContent.
  useEffect(() => {
    const model = modelRef.current;
    if (model === null || model.getValue() === props.value) return;
    suppressChange.current = true;
    model.setValue(props.value);
    suppressChange.current = false;
  }, [props.value]);

  useEffect(() => {
    editorRef.current?.updateOptions({
      readOnly: props.readOnly,
      cursorBlinking: props.readOnly ? "solid" : "blink",
    });
  }, [props.readOnly]);

  // A schema landing after mount (parallel fetch) reconfigures the shared
  // service; fileMatch stays exactly this editor's model URI.
  useEffect(() => {
    if (modelRef.current === null) return; // init reads the latest schema
    if (props.schema === null) openSchemas.delete(editorId);
    else openSchemas.set(editorId, props.schema);
    syncSchemaRegistry();
  }, [props.schema, editorId]);

  useEffect(() => {
    editorRef.current?.updateOptions({ ariaLabel: props.ariaLabel });
    const container = containerRef.current;
    if (container !== null) applyDescribedBy(container, props.describedBy);
  }, [props.ariaLabel, props.describedBy]);

  if (initFailed) return <BasicEditorFallback {...props} />;

  return (
    <div
      ref={containerRef}
      data-testid="monaco-yaml-editor"
      aria-describedby={props.describedBy}
      className="mono min-h-64 flex-1 overflow-hidden rounded border border-border bg-panel2"
    />
  );
}

export default MonacoYamlEditor;
