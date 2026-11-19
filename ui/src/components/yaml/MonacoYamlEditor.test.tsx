/**
 * CS-13 slice 13-5 — the Monaco surface itself (implementer-owned tests).
 * The planner's CodeEditor.test.tsx / CodeEditor.loadfail.test.tsx pin WHEN
 * the chunk loads and WITH WHAT; this file pins the three properties the
 * planner could not pin with a jsdom mock (tasks.md 13-5 "NOT pinned"):
 *   U2  minimap off,
 *   T4  monaco-yaml `enableSchemaRequest: false` (no remote schema fetch),
 *   fileMatch = exactly this editor's model URI (one schemas[] entry per
 *   open editor, single shared monaco-yaml service),
 * plus the fee7656 amendment props (`describedBy`, `onProblemCount`) and
 * the controlled-value / readOnly / dispose behaviour.
 * `monaco-editor`, `monaco-yaml` and the worker wiring (`monacoEnv`) are
 * mocked; no `?worker` module is ever imported in jsdom.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MonacoYamlEditor } from "./MonacoYamlEditor";
import MonacoDefault from "./MonacoYamlEditor";
import { modelUri, type SchemaEntry } from "../../lib/schema/schemaEntry";
import type { CodeEditorProps } from "./CodeEditor";

const h = vi.hoisted(() => ({
  createCalls: [] as Array<Record<string, unknown>>,
  updateOptionsCalls: [] as Array<Record<string, unknown>>,
  models: [] as Array<{
    uri: string;
    value: string;
    disposed: boolean;
    contentCb: (() => void) | null;
    setValueCalls: string[];
  }>,
  editors: [] as Array<{ disposed: boolean }>,
  markerCb: null as ((uris: Array<{ toString(): string }>) => void) | null,
  markerQueries: [] as string[],
  markers: [] as unknown[],
  themes: [] as Array<{ name: string; data: Record<string, unknown> }>,
  setThemeCalls: [] as string[],
  yamlConfigureCalls: [] as Array<Record<string, unknown>>,
  yamlUpdateCalls: [] as Array<Record<string, unknown>>,
  yamlDisposeCount: 0,
  envSetupCount: 0,
  envFail: false,
}));

vi.mock("monaco-editor/editor/editor.api", () => ({
  Uri: { parse: (s: string) => ({ toString: () => s }) },
  editor: {
    createModel: (value: string, _language: string, uri: { toString(): string }) => {
      const m = {
        uri: uri.toString(),
        value,
        disposed: false,
        contentCb: null as (() => void) | null,
        setValueCalls: [] as string[],
      };
      h.models.push(m);
      return {
        uri: { toString: () => m.uri },
        getValue: () => m.value,
        setValue: (v: string) => {
          m.setValueCalls.push(v);
          m.value = v;
        },
        onDidChangeContent: (cb: () => void) => {
          m.contentCb = cb;
          return { dispose: () => (m.contentCb = null) };
        },
        dispose: () => {
          m.disposed = true;
        },
      };
    },
    create: (container: HTMLElement, options: Record<string, unknown>) => {
      h.createCalls.push(options);
      const ed = { disposed: false };
      h.editors.push(ed);
      // Real Monaco renders a hidden textarea for input; mirror that so the
      // describedBy forwarding is observable.
      container.appendChild(document.createElement("textarea"));
      return {
        updateOptions: (o: Record<string, unknown>) => h.updateOptionsCalls.push(o),
        dispose: () => {
          ed.disposed = true;
        },
        getDomNode: () => container,
      };
    },
    onDidChangeMarkers: (cb: (uris: Array<{ toString(): string }>) => void) => {
      h.markerCb = cb;
      return { dispose: () => (h.markerCb = null) };
    },
    getModelMarkers: (opts: { resource: { toString(): string } }) => {
      h.markerQueries.push(opts.resource.toString());
      return h.markers;
    },
    defineTheme: (name: string, data: Record<string, unknown>) => h.themes.push({ name, data }),
    setTheme: (name: string) => h.setThemeCalls.push(name),
  },
}));

vi.mock("monaco-yaml", () => ({
  configureMonacoYaml: (_monaco: unknown, options: Record<string, unknown>) => {
    h.yamlConfigureCalls.push(options);
    return {
      update: async (o: Record<string, unknown>) => {
        h.yamlUpdateCalls.push(o);
        return undefined;
      },
      dispose: () => {
        h.yamlDisposeCount += 1;
      },
      getOptions: () => ({}),
    };
  },
}));

vi.mock("../../lib/schema/monacoEnv", () => ({
  setupMonacoEnvironment: async () => {
    h.envSetupCount += 1;
    if (h.envFail) throw new Error("worker setup failed");
  },
}));

const SCHEMA: SchemaEntry = {
  uri: "inmemory://k8x/schema-7.json",
  fileMatch: [modelUri(7)],
  schema: { type: "object", properties: { kind: { type: "string" } } },
};

const SCHEMA_B: SchemaEntry = {
  uri: "inmemory://k8x/schema-8.json",
  fileMatch: [modelUri(8)],
  schema: { type: "object" },
};

const props = (over: Partial<CodeEditorProps> = {}): CodeEditorProps => ({
  value: "kind: ConfigMap\n",
  onChange: vi.fn(),
  readOnly: false,
  ariaLabel: "Manifest of configmap/app-config",
  schema: null,
  editorId: 7,
  ...over,
});

const schemasOf = (o: Record<string, unknown>): Array<Record<string, unknown>> =>
  o.schemas as Array<Record<string, unknown>>;

beforeEach(() => {
  h.createCalls.length = 0;
  h.updateOptionsCalls.length = 0;
  h.models.length = 0;
  h.editors.length = 0;
  h.markerCb = null;
  h.markerQueries.length = 0;
  h.markers.length = 0;
  h.themes.length = 0;
  h.setThemeCalls.length = 0;
  h.yamlConfigureCalls.length = 0;
  h.yamlUpdateCalls.length = 0;
  h.yamlDisposeCount = 0;
  h.envSetupCount = 0;
  h.envFail = false;
});

afterEach(() => {
  cleanup();
});

describe("MonacoYamlEditor — monaco-yaml configuration (T4, fileMatch)", () => {
  it("exports the same component as named and default", () => {
    expect(MonacoDefault).toBe(MonacoYamlEditor);
  });

  it("configures once with remote schema fetching off and only this editor's fileMatch", async () => {
    render(<MonacoYamlEditor {...props({ schema: SCHEMA })} />);
    await waitFor(() => expect(h.yamlConfigureCalls.length).toBe(1));
    const o = h.yamlConfigureCalls[0];
    expect(o.enableSchemaRequest).toBe(false);
    expect(o.validate).toBe(true);
    expect(o.completion).toBe(true);
    expect(o.hover).toBe(true);
    expect(o.format).toMatchObject({ enable: false });
    expect(schemasOf(o)).toEqual([
      { uri: SCHEMA.uri, fileMatch: [modelUri(7)], schema: SCHEMA.schema },
    ]);
    expect(h.envSetupCount).toBeGreaterThan(0);
  });

  it("schema: null configures a schema-less editor (no schemas entries)", async () => {
    render(<MonacoYamlEditor {...props()} />);
    await waitFor(() => expect(h.yamlConfigureCalls.length).toBe(1));
    expect(schemasOf(h.yamlConfigureCalls[0])).toEqual([]);
    expect(h.yamlConfigureCalls[0].enableSchemaRequest).toBe(false);
  });

  it("a schema landing later updates the single service, still own fileMatch only", async () => {
    const { rerender } = render(<MonacoYamlEditor {...props()} />);
    await waitFor(() => expect(h.yamlConfigureCalls.length).toBe(1));
    rerender(<MonacoYamlEditor {...props({ schema: SCHEMA })} />);
    await waitFor(() => expect(h.yamlUpdateCalls.length).toBeGreaterThan(0));
    const last = h.yamlUpdateCalls[h.yamlUpdateCalls.length - 1];
    expect(last.enableSchemaRequest).toBe(false);
    expect(schemasOf(last)).toEqual([
      { uri: SCHEMA.uri, fileMatch: [modelUri(7)], schema: SCHEMA.schema },
    ]);
    expect(h.yamlConfigureCalls.length).toBe(1);
  });

  it("two editors share one service; each fileMatch stays its own model URI; last unmount disposes", async () => {
    const a = render(<MonacoYamlEditor {...props({ schema: SCHEMA })} />);
    await waitFor(() => expect(h.yamlConfigureCalls.length).toBe(1));
    const b = render(<MonacoYamlEditor {...props({ editorId: 8, schema: SCHEMA_B })} />);
    await waitFor(() => {
      const last = h.yamlUpdateCalls[h.yamlUpdateCalls.length - 1];
      expect(last !== undefined && schemasOf(last).length === 2).toBe(true);
    });
    const both = schemasOf(h.yamlUpdateCalls[h.yamlUpdateCalls.length - 1]);
    expect(both).toEqual([
      { uri: SCHEMA.uri, fileMatch: [modelUri(7)], schema: SCHEMA.schema },
      { uri: SCHEMA_B.uri, fileMatch: [modelUri(8)], schema: SCHEMA_B.schema },
    ]);
    expect(h.yamlConfigureCalls.length).toBe(1);
    b.unmount();
    await waitFor(() => {
      const last = h.yamlUpdateCalls[h.yamlUpdateCalls.length - 1];
      expect(last !== undefined && schemasOf(last).length === 1).toBe(true);
    });
    expect(schemasOf(h.yamlUpdateCalls[h.yamlUpdateCalls.length - 1])).toEqual([
      { uri: SCHEMA.uri, fileMatch: [modelUri(7)], schema: SCHEMA.schema },
    ]);
    expect(h.yamlDisposeCount).toBe(0);
    a.unmount();
    expect(h.yamlDisposeCount).toBe(1);
  });
});

describe("MonacoYamlEditor — editor options (U2) and controlled behaviour", () => {
  it("creates the editor with minimap off, word wrap off and the frozen a11y options", async () => {
    render(<MonacoYamlEditor {...props({ readOnly: true })} />);
    await waitFor(() => expect(h.createCalls.length).toBe(1));
    const o = h.createCalls[0];
    expect(o.minimap).toMatchObject({ enabled: false });
    expect(o.wordWrap).toBe("off");
    expect(o.readOnly).toBe(true);
    expect(o.ariaLabel).toBe("Manifest of configmap/app-config");
    expect(o.accessibilitySupport).toBe("on");
    // Theme comes from k8x design tokens, never hard-coded colors (C1).
    expect(h.themes.some((t) => t.name === "k8x")).toBe(true);
    expect(h.setThemeCalls).toContain("k8x");
  });

  it("reports edits through onChange with the model value", async () => {
    const p = props();
    render(<MonacoYamlEditor {...p} />);
    await waitFor(() => expect(h.models.length).toBe(1));
    h.models[0].value = "kind: Secret\n";
    act(() => h.models[0].contentCb?.());
    expect(p.onChange).toHaveBeenCalledWith("kind: Secret\n");
  });

  it("an external value change updates the model without echoing onChange", async () => {
    const p = props();
    const { rerender } = render(<MonacoYamlEditor {...p} />);
    await waitFor(() => expect(h.models.length).toBe(1));
    rerender(<MonacoYamlEditor {...p} value={"kind: Deployment\n"} />);
    expect(h.models[0].setValueCalls).toEqual(["kind: Deployment\n"]);
    expect(p.onChange).not.toHaveBeenCalled();
  });

  it("a readOnly change updates the editor options", async () => {
    const { rerender } = render(<MonacoYamlEditor {...props()} />);
    await waitFor(() => expect(h.createCalls.length).toBe(1));
    rerender(<MonacoYamlEditor {...props({ readOnly: true })} />);
    expect(h.updateOptionsCalls.some((o) => o.readOnly === true)).toBe(true);
  });

  it("unmount disposes the editor and its model", async () => {
    const { unmount } = render(<MonacoYamlEditor {...props()} />);
    await waitFor(() => expect(h.editors.length).toBe(1));
    unmount();
    expect(h.editors[0].disposed).toBe(true);
    expect(h.models[0].disposed).toBe(true);
  });
});

describe("MonacoYamlEditor — fee7656 amendment props", () => {
  it("describedBy reaches the wrapper and Monaco's input textarea", async () => {
    const { rerender } = render(<MonacoYamlEditor {...props({ describedBy: "manifest-stale" })} />);
    const wrapper = screen.getByTestId("monaco-yaml-editor");
    expect(wrapper.getAttribute("aria-describedby")).toBe("manifest-stale");
    await waitFor(() =>
      expect(wrapper.querySelector("textarea")?.getAttribute("aria-describedby")).toBe("manifest-stale"),
    );
    rerender(<MonacoYamlEditor {...props()} />);
    await waitFor(() =>
      expect(wrapper.querySelector("textarea")?.getAttribute("aria-describedby")).toBeNull(),
    );
  });

  it("onProblemCount reports markers of this editor's model only", async () => {
    const onProblemCount = vi.fn();
    render(<MonacoYamlEditor {...props({ onProblemCount })} />);
    await waitFor(() => expect(h.createCalls.length).toBe(1));
    // Initial report (0 markers) so U1 can hide the live region.
    expect(onProblemCount).toHaveBeenCalledWith(0);
    expect(h.markerQueries).toContain(modelUri(7));
    onProblemCount.mockClear();
    h.markerQueries.length = 0;
    h.markers.push({}, {});
    act(() => h.markerCb?.([{ toString: () => modelUri(7) }]));
    expect(onProblemCount).toHaveBeenCalledWith(2);
    expect(h.markerQueries).toEqual([modelUri(7)]);
    onProblemCount.mockClear();
    // Markers of another editor's model must not leak into this count (T7).
    act(() => h.markerCb?.([{ toString: () => modelUri(999) }]));
    expect(onProblemCount).not.toHaveBeenCalled();
  });

  it("a runtime worker-setup failure falls back to the editable textarea + note (ui-ux §6)", async () => {
    h.envFail = true;
    const p = props();
    render(<MonacoYamlEditor {...p} />);
    const ta = (await screen.findByTestId("manifest-text")) as HTMLTextAreaElement;
    expect(ta.value).toBe("kind: ConfigMap\n");
    expect(screen.getByTestId("code-editor-fallback-note").textContent).toBe("Basic editor");
    expect(h.yamlConfigureCalls.length).toBe(0);
    fireEvent.change(ta, { target: { value: "kind: Secret\n" } });
    expect(p.onChange).toHaveBeenCalledWith("kind: Secret\n");
  });
});
