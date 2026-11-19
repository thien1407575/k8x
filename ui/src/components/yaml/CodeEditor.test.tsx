/**
 * CS-13 slice 13-5 acceptance — the `CodeEditor` seam
 * (openspec/changes/cs-13-monaco-schema/design.md §4, ui-ux §1/§6, U2/U3).
 * Planner-owned — READ-ONLY for implementers. jsdom has no `Worker`, so the
 * textarea fallback is the testable path; the Monaco surface is mocked
 * (`./MonacoYamlEditor`) and only proves WHEN it is loaded and WITH WHAT.
 * Monaco internals (minimap off, `enableSchemaRequest: false`, `fileMatch`)
 * are NOT pinned here — see tasks.md "Red status" for 13-5.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CodeEditor } from "./CodeEditor";
import { modelUri, type SchemaEntry } from "../../lib/schema/schemaEntry";

const monaco = vi.hoisted(() => ({ loads: 0, renders: [] as Array<Record<string, unknown>> }));

vi.mock("./MonacoYamlEditor", async () => {
  const React = await import("react");
  monaco.loads += 1;
  const MonacoYamlEditor = (props: Record<string, unknown>) => {
    monaco.renders.push(props);
    return React.createElement("div", { "data-testid": "monaco-mock" });
  };
  return { MonacoYamlEditor, default: MonacoYamlEditor };
});

const SCHEMA: SchemaEntry = {
  uri: "inmemory://k8x/schema-7.json",
  fileMatch: [modelUri(7)],
  schema: { type: "object" },
};

const props = (over: Partial<Parameters<typeof CodeEditor>[0]> = {}) => ({
  value: "kind: ConfigMap\n",
  onChange: vi.fn(),
  readOnly: false,
  ariaLabel: "Manifest of configmap/app-config",
  schema: null,
  editorId: 7,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
  monaco.renders.length = 0;
});

describe("CodeEditor — textarea fallback (no Worker)", () => {
  it("renders the frozen textarea contract and never loads Monaco", () => {
    expect(typeof Worker).toBe("undefined");
    const p = props();
    render(<CodeEditor {...p} />);
    const ta = screen.getByTestId("manifest-text") as HTMLTextAreaElement;
    expect(ta.tagName).toBe("TEXTAREA");
    expect(ta.value).toBe("kind: ConfigMap\n");
    expect(ta.getAttribute("aria-label")).toBe("Manifest of configmap/app-config");
    expect(ta.readOnly).toBe(false);
    expect(ta.getAttribute("aria-readonly")).toBeNull();
    expect(ta.spellcheck).toBe(false);
    expect(monaco.loads).toBe(0);
    expect(screen.queryByTestId("monaco-mock")).toBeNull();
  });

  it("reports edits through onChange with the new value", () => {
    const p = props();
    render(<CodeEditor {...p} />);
    fireEvent.change(screen.getByTestId("manifest-text"), { target: { value: "kind: Secret\n" } });
    expect(p.onChange).toHaveBeenCalledTimes(1);
    expect(p.onChange).toHaveBeenCalledWith("kind: Secret\n");
  });

  it("readOnly makes the textarea read-only and says so to assistive tech", () => {
    render(<CodeEditor {...props({ readOnly: true })} />);
    const ta = screen.getByTestId("manifest-text") as HTMLTextAreaElement;
    expect(ta.readOnly).toBe(true);
    expect(ta.getAttribute("aria-readonly")).toBe("true");
  });

  it('shows the plain-text "Basic editor" note (U3)', () => {
    render(<CodeEditor {...props()} />);
    expect(screen.getByTestId("code-editor-fallback-note").textContent).toBe("Basic editor");
  });
});

describe("CodeEditor — lazy Monaco surface (Worker available)", () => {
  it("loads the Monaco chunk on demand and hands it the props unchanged", async () => {
    vi.stubGlobal("Worker", class {});
    const p = props({ schema: SCHEMA, readOnly: true });
    render(<CodeEditor {...p} />);
    expect(await screen.findByTestId("monaco-mock")).toBeTruthy();
    expect(monaco.loads).toBe(1);
    expect(screen.queryByTestId("manifest-text")).toBeNull();
    expect(screen.queryByTestId("code-editor-fallback-note")).toBeNull();
    const last = monaco.renders[monaco.renders.length - 1];
    expect(last).toMatchObject({
      value: p.value,
      readOnly: true,
      ariaLabel: p.ariaLabel,
      editorId: 7,
    });
    expect(last.schema).toBe(SCHEMA);
    expect(last.onChange).toBe(p.onChange);
  });

  it("passes schema: null through (schema-less editor)", async () => {
    vi.stubGlobal("Worker", class {});
    render(<CodeEditor {...props()} />);
    await screen.findByTestId("monaco-mock");
    expect(monaco.renders[monaco.renders.length - 1].schema).toBeNull();
  });
});
