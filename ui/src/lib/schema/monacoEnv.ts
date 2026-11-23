/**
 * Monaco worker wiring (CS-13, slice 13-5, Zone B).
 * openspec/changes/cs-13-monaco-schema/design.md §4 / threat T4.
 *
 * The `?worker` modules are imported ONLY inside `setupMonacoEnvironment()`,
 * which only the lazily loaded `MonacoYamlEditor` calls — jsdom (no `Worker`)
 * never imports a `?worker` module, and the main bundle never pulls Monaco's
 * workers into the core chunk.
 *
 * `enableSchemaRequest: false` is set on the monaco-yaml service itself
 * (MonacoYamlEditor.tsx); this module only decides WHICH local worker runs:
 * the monaco-yaml language worker for label "yaml", Monaco's base editor
 * worker for everything else. No remote worker URL is ever produced.
 */
import type {} from "monaco-editor/editor/editor.api";

let ready: Promise<void> | null = null;

/** Idempotent; resolves once `self.MonacoEnvironment.getWorker` is installed. */
export function setupMonacoEnvironment(): Promise<void> {
  ready ??= (async () => {
    const [{ default: EditorWorker }, { default: YamlWorker }] = await Promise.all([
      import("monaco-editor/editor/editor.worker?worker"),
      import("monaco-yaml/yaml.worker?worker"),
    ]);
    self.MonacoEnvironment = {
      getWorker(_workerId: string, label: string): Worker {
        return label === "yaml" ? new YamlWorker() : new EditorWorker();
      },
    };
  })();
  return ready;
}
